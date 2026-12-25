import fs from 'node:fs';
import path from 'node:path';
import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import { todayIn } from '../domain/calendar.js';
import type { BackupService } from '../integrations/backup/backup.service.js';
import {
  isSupabaseStorageRef,
  XLSX_CONTENT_TYPE,
  type FileStorageAdapter,
} from '../integrations/storage/file-storage.adapter.js';
import {
  aggregateWeeklyMaintenanceRuleBased,
  aggregateWeeklyMaintenanceWithAi,
  type AiAggregatorConfig,
  type DailyEntryForWeeklyAggregation,
} from '../integrations/work-reports/weekly-maintenance.aggregator.js';
import {
  buildWeeklyMaintenanceExcelCopy,
  createDefaultWeeklyMaintenanceCatalog,
  parseWeeklyMaintenanceTemplate,
  resolveMaintenanceWeekRange,
  type MaintenanceWeekRange,
  type ParsedWeeklyMaintenanceTemplate,
  type WeeklyMaintenanceState,
} from '../integrations/work-reports/weekly-maintenance.excel.js';
import type {
  WeeklyMaintenanceRepository,
  WeeklyMaintenanceTemplateRecord,
} from '../repositories/weekly-maintenance.repository.js';
import type { Clock } from '../shared/clock.js';
import { ConflictError, ValidationError } from '../shared/errors.js';
import { assertValidXlsxBuffer, DEFAULT_MAX_XLSX_UPLOAD_BYTES } from '../shared/excel.js';
import { newId } from '../shared/ids.js';
import { resolveExistingStoragePath } from '../shared/storage-paths.js';
import { AUDIT_ACTIONS, SYSTEM_ACTOR, type ActorContext, type AuditService } from './audit.service.js';

const MAX_UPLOAD_BYTES = DEFAULT_MAX_XLSX_UPLOAD_BYTES;

export interface WeeklyMaintenanceTemplateSummary {
  id: string;
  department: string;
  name: string;
  originalFileName: string;
  sheetName: string;
  routineCount: number;
  fiveSCount: number;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WeeklyMaintenanceViewResponse {
  department: string;
  weekRange: MaintenanceWeekRange;
  hasTemplate: boolean;
  template: WeeklyMaintenanceTemplateSummary | null;
  catalog: ParsedWeeklyMaintenanceTemplate;
  state: WeeklyMaintenanceState;
  dailyEntries: DailyEntryForWeeklyAggregation[];
  generatedByMode: 'MANUAL' | 'RULE_BASED' | 'AI_OPENROUTER';
  generatedModel: string | null;
  generatedAt: string | null;
  aiConfig: {
    enabled: boolean;
    model: string;
    fallbackModels: string[];
  };
}

function buildEmptyState(catalog: ParsedWeeklyMaintenanceTemplate): WeeklyMaintenanceState {
  const routineMarks: WeeklyMaintenanceState['routineMarks'] = {};
  const fiveSMarks: WeeklyMaintenanceState['fiveSMarks'] = {};
  for (const item of catalog.routineItems) {
    routineMarks[item.rowId] = { days: [0, 0, 0, 0, 0, 0, 0], note: '' };
  }
  for (const item of catalog.fiveSItems) {
    fiveSMarks[item.rowId] = {
      days: [0, 0, 0, 0, 0, 0, 0],
      note: '',
      assignee: item.defaultAssignee,
    };
  }
  return {
    extraTasks: [],
    routineMarks,
    fiveSMarks,
    machineIssues: [],
    trainings: [],
    unmappedEntries: [],
  };
}

export class WeeklyMaintenanceService {
  private readonly activeGenerations = new Set<string>();

  constructor(
    private readonly db: AsyncDb,
    private readonly repo: WeeklyMaintenanceRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: {
      storageDir: string;
      businessTimezone: string;
      ai: AiAggregatorConfig;
    },
    private readonly backupService?: BackupService,
    private readonly templateStorage?: FileStorageAdapter,
  ) {}

  private summarizeTemplate(tpl: WeeklyMaintenanceTemplateRecord): WeeklyMaintenanceTemplateSummary {
    const parsed = JSON.parse(tpl.parsedCatalogJson) as ParsedWeeklyMaintenanceTemplate;
    return {
      id: tpl.id,
      department: tpl.department,
      name: tpl.name,
      originalFileName: tpl.originalFileName,
      sheetName: tpl.sheetName,
      routineCount: parsed.routineItems.length,
      fiveSCount: parsed.fiveSItems.length,
      uploadedBy: tpl.uploadedBy,
      createdAt: tpl.createdAt,
      updatedAt: tpl.updatedAt,
    };
  }

  private async resolveTemplateFilePath(
    tpl: WeeklyMaintenanceTemplateRecord,
  ): Promise<string | null> {
    const templatesRoot = path.resolve(this.options.storageDir, 'templates');
    if (this.templateStorage) {
      return this.templateStorage.resolveLocalCachePath(tpl.filePath, [templatesRoot]);
    }
    return resolveExistingStoragePath(tpl.filePath, [templatesRoot]);
  }

  private async getActiveCatalog(department: string): Promise<{
    template: WeeklyMaintenanceTemplateRecord | null;
    catalog: ParsedWeeklyMaintenanceTemplate;
  }> {
    const tpl = await this.repo.findActiveTemplate(department);
    if (!tpl) {
      return { template: null, catalog: createDefaultWeeklyMaintenanceCatalog() };
    }
    return {
      template: tpl,
      catalog: JSON.parse(tpl.parsedCatalogJson) as ParsedWeeklyMaintenanceTemplate,
    };
  }

  resolveWeek(startDateOrRef?: string): MaintenanceWeekRange {
    const today = todayIn(this.options.businessTimezone, this.clock.now());
    return resolveMaintenanceWeekRange(startDateOrRef || today);
  }

  async uploadTemplate(
    params: { department?: string; name?: string; fileName: string; contentBase64: string },
    ctx: ActorContext,
  ): Promise<WeeklyMaintenanceTemplateSummary> {
    const department = (params.department ?? 'BD').trim() || 'BD';
    const base64Clean = params.contentBase64.includes(',')
      ? params.contentBase64.split(',').pop()!.trim()
      : params.contentBase64.trim();
    const fileBuffer = Buffer.from(base64Clean, 'base64');
    assertValidXlsxBuffer(fileBuffer, { maxBytes: MAX_UPLOAD_BYTES, label: 'Excel' });

    const parsed = await parseWeeklyMaintenanceTemplate(fileBuffer);
    const id = newId();
    const storageKey = `weekly-maintenance/templates/${id}.xlsx`;
    let filePath: string;
    if (this.templateStorage) {
      filePath = await this.templateStorage.put(storageKey, fileBuffer, XLSX_CONTENT_TYPE);
    } else {
      const templatesDir = path.resolve(this.options.storageDir, 'templates');
      fs.mkdirSync(templatesDir, { recursive: true });
      filePath = path.join(templatesDir, `${id}.xlsx`);
      fs.writeFileSync(filePath, fileBuffer);
    }

    const now = this.clock.now().toISOString();
    const displayName =
      params.name?.trim() ||
      path.basename(params.fileName, path.extname(params.fileName)) ||
      'BC Tuần Bảo dưỡng';

    const tpl: WeeklyMaintenanceTemplateRecord = {
      id,
      department,
      name: displayName,
      originalFileName: path.basename(params.fileName),
      sheetName: parsed.sheetName,
      filePath,
      parsedCatalogJson: JSON.stringify(parsed),
      isActive: true,
      uploadedBy: ctx.adminId,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await inAsyncTransaction(this.db, async () => {
        await this.repo.deactivateTemplates(department, now);
        await this.repo.insertTemplate(tpl);
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.WEEKLY_MAINTENANCE_TEMPLATE_UPLOADED,
          { type: 'weekly_maintenance_template', id },
          { department, fileName: tpl.originalFileName, routineCount: parsed.routineItems.length },
        );
      });
    } catch (err) {
      if (this.templateStorage && isSupabaseStorageRef(filePath)) {
        await this.templateStorage.delete(filePath).catch(() => undefined);
      } else {
        fs.rmSync(filePath, { force: true });
      }
      throw err;
    }

    if (!isSupabaseStorageRef(filePath)) {
      this.backupService?.scheduleMirrorExportedFile('TEMPLATE', filePath, {
        subFolders: ['weekly-maintenance'],
      });
    }

    return this.summarizeTemplate(tpl);
  }

  async getWeekView(params?: {
    department?: string;
    startDate?: string;
  }): Promise<WeeklyMaintenanceViewResponse> {
    const department = (params?.department ?? 'BD').trim() || 'BD';
    const weekRange = this.resolveWeek(params?.startDate);
    const { template, catalog } = await this.getActiveCatalog(department);
    const saved = await this.repo.findReportByStartDate(department, weekRange.startDate);
    const dailyEntries = await this.repo.listDailyDoneEntriesInRange(
      weekRange.startDate,
      weekRange.endDate,
    );

    const baseEmpty = buildEmptyState(catalog);
    let state = baseEmpty;
    if (saved) {
      try {
        const parsedState = JSON.parse(saved.stateJson) as Partial<WeeklyMaintenanceState>;
        state = {
          extraTasks: Array.isArray(parsedState.extraTasks) ? parsedState.extraTasks : [],
          routineMarks: { ...baseEmpty.routineMarks, ...(parsedState.routineMarks ?? {}) },
          fiveSMarks: { ...baseEmpty.fiveSMarks, ...(parsedState.fiveSMarks ?? {}) },
          machineIssues: Array.isArray(parsedState.machineIssues) ? parsedState.machineIssues : [],
          trainings: Array.isArray(parsedState.trainings) ? parsedState.trainings : [],
          unmappedEntries: Array.isArray(parsedState.unmappedEntries) ? parsedState.unmappedEntries : [],
        };
      } catch {
        state = baseEmpty;
      }
    }

    return {
      department,
      weekRange,
      hasTemplate: Boolean(template),
      template: template ? this.summarizeTemplate(template) : null,
      catalog,
      state,
      dailyEntries,
      generatedByMode: saved?.generatedByMode ?? 'MANUAL',
      generatedModel: saved?.generatedModel ?? null,
      generatedAt: saved?.generatedAt ?? null,
      aiConfig: {
        enabled: Boolean(this.options.ai.apiKey),
        model: this.options.ai.model,
        fallbackModels: this.options.ai.fallbackModels,
      },
    };
  }

  async generateWeek(
    params: {
      department?: string;
      startDate?: string;
      mode?: 'AUTO' | 'AI' | 'RULE';
    },
    ctx: ActorContext = SYSTEM_ACTOR,
    fetchImpl?: typeof fetch,
  ): Promise<{
    view: WeeklyMaintenanceViewResponse;
    mode: 'RULE_BASED' | 'AI_OPENROUTER';
    modelUsed: string | null;
    fallbackReason: string | null;
  }> {
    const department = (params.department ?? 'BD').trim() || 'BD';
    const weekRange = this.resolveWeek(params.startDate);
    const lockKey = `${department}:${weekRange.startDate}`;
    if (this.activeGenerations.has(lockKey)) {
      throw new ConflictError(
        `Tuần ${weekRange.startDate} đang được tổng hợp, vui lòng đợi hoàn tất rồi thử lại.`,
        'WEEKLY_MAINTENANCE_GENERATION_IN_PROGRESS',
      );
    }

    this.activeGenerations.add(lockKey);
    try {
      const { catalog } = await this.getActiveCatalog(department);
      const entries = await this.repo.listDailyDoneEntriesInRange(
        weekRange.startDate,
        weekRange.endDate,
      );

      const requestedMode = params.mode ?? 'AUTO';
      const aggResult =
        requestedMode === 'RULE'
          ? aggregateWeeklyMaintenanceRuleBased(entries, catalog, weekRange)
          : await aggregateWeeklyMaintenanceWithAi(
              entries,
              catalog,
              weekRange,
              this.options.ai,
              fetchImpl,
            );

      const now = this.clock.now().toISOString();
      await inAsyncTransaction(this.db, async () => {
        await this.repo.upsertReport({
          id: newId(),
          department,
          weekNumber: weekRange.weekNumber,
          startDate: weekRange.startDate,
          endDate: weekRange.endDate,
          stateJson: JSON.stringify(aggResult.state),
          generatedByMode: aggResult.mode,
          generatedModel: aggResult.modelUsed,
          generatedAt: now,
          copyFilePath: null,
          updatedBy: ctx.adminId,
          createdAt: now,
          updatedAt: now,
        });
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.WEEKLY_MAINTENANCE_GENERATED,
          { type: 'weekly_maintenance_report', id: lockKey },
          {
            startDate: weekRange.startDate,
            endDate: weekRange.endDate,
            mode: aggResult.mode,
            modelUsed: aggResult.modelUsed,
            dailyEntryCount: entries.length,
          },
        );
      });

      return {
        view: await this.getWeekView({ department, startDate: weekRange.startDate }),
        mode: aggResult.mode,
        modelUsed: aggResult.modelUsed,
        fallbackReason: aggResult.fallbackReason,
      };
    } finally {
      this.activeGenerations.delete(lockKey);
    }
  }

  async saveState(
    params: {
      department?: string;
      startDate?: string;
      state: WeeklyMaintenanceState;
    },
    ctx: ActorContext,
  ): Promise<WeeklyMaintenanceViewResponse> {
    const department = (params.department ?? 'BD').trim() || 'BD';
    const weekRange = this.resolveWeek(params.startDate);
    const existing = await this.repo.findReportByStartDate(department, weekRange.startDate);
    const now = this.clock.now().toISOString();

    await inAsyncTransaction(this.db, async () => {
      await this.repo.upsertReport({
        id: existing?.id ?? newId(),
        department,
        weekNumber: weekRange.weekNumber,
        startDate: weekRange.startDate,
        endDate: weekRange.endDate,
        stateJson: JSON.stringify(params.state),
        generatedByMode: existing?.generatedByMode ?? 'MANUAL',
        generatedModel: existing?.generatedModel ?? null,
        generatedAt: existing?.generatedAt ?? now,
        copyFilePath: existing?.copyFilePath ?? null,
        updatedBy: ctx.adminId,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      });
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WEEKLY_MAINTENANCE_UPDATED,
        { type: 'weekly_maintenance_report', id: `${department}:${weekRange.startDate}` },
        { startDate: weekRange.startDate, endDate: weekRange.endDate },
      );
    });

    return this.getWeekView({ department, startDate: weekRange.startDate });
  }

  async exportExcel(params?: {
    department?: string;
    startDate?: string;
  }): Promise<{ buffer: Buffer; fileName: string }> {
    const department = (params?.department ?? 'BD').trim() || 'BD';
    const view = await this.getWeekView({ department, startDate: params?.startDate });
    const tpl = await this.repo.findActiveTemplate(department);
    const templateFilePath = tpl ? await this.resolveTemplateFilePath(tpl) : null;

    const buffer = await buildWeeklyMaintenanceExcelCopy({
      templateFilePath,
      parsedTemplate: tpl ? view.catalog : null,
      weekRange: view.weekRange,
      state: view.state,
    });

    const d0 = view.weekRange.days[0]!;
    const d6 = view.weekRange.days[6]!;
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const fileName = `BC_Tuan_${view.weekRange.weekNumber}_${pad2(d0.day)}.${pad2(d0.month)}-${pad2(d6.day)}.${pad2(d6.month)}.xlsx`;

    const copiesDir = path.resolve(this.options.storageDir, 'copies', String(view.weekRange.year));
    fs.mkdirSync(copiesDir, { recursive: true });
    const copyPath = path.join(copiesDir, fileName);
    fs.writeFileSync(copyPath, buffer);

    this.backupService?.scheduleMirrorExportedFile('WEEKLY_MAINTENANCE', copyPath, {
      subFolders: [String(view.weekRange.year)],
    });

    return { buffer, fileName };
  }
}
