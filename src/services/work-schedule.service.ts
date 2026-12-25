import fs from 'node:fs';
import path from 'node:path';
import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import { todayIn } from '../domain/calendar.js';
import type { Employee, LeaveRequest, WorkScheduleTemplate } from '../domain/entities.js';
import type { LeaveSession, LeaveType } from '../domain/leave.js';
import {
  WORK_SCHEDULE_COLORS,
  buildLeaveOverridesMap,
  buildOvertimeByRowDayMap,
  buildWeeklyScheduleCopy,
  getEffectiveBaseShiftsForWeek,
  isNewEmployeePlaceholder,
  mergeEmployeesIntoWorkSchedule,
  normalizeEmployeeCodeKey,
  normalizeEmployeeNameKey,
  parseWorkScheduleTemplate,
  type ApprovedLeaveWithEmployee,
  type ApprovedOvertimeWithEmployee,
  type ParsedWorkScheduleTemplate,
} from '../integrations/work-schedules/work-schedule.excel.js';
import type { BackupService } from '../integrations/backup/backup.service.js';
import {
  isSupabaseStorageRef,
  XLSX_CONTENT_TYPE,
  type FileStorageAdapter,
} from '../integrations/storage/file-storage.adapter.js';
import type { OvertimeRepository } from '../repositories/overtime.repository.js';
import {
  getWorkScheduleWeekRangeForDate,
  listWeekKeysInRange,
  parseIsoWeekKeyToRange,
  type WorkScheduleWeekRange,
} from '../integrations/work-schedules/work-schedule.calendar.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { LeaveRequestRepository } from '../repositories/leave-request.repository.js';
import type { WorkScheduleRepository } from '../repositories/work-schedule.repository.js';
import type { Clock } from '../shared/clock.js';
import { NotFoundError, ValidationError } from '../shared/errors.js';
import { assertValidXlsxBuffer } from '../shared/excel.js';
import { newId } from '../shared/ids.js';
import { createLogger } from '../shared/logger.js';
import { resolveExistingStoragePath } from '../shared/storage-paths.js';
import { stripVietnameseDiacritics } from '../shared/text.js';
import { AUDIT_ACTIONS, SYSTEM_ACTOR, type ActorContext, type AuditService } from './audit.service.js';

const workScheduleLogger = createLogger(process.env.LOG_LEVEL ?? 'info');

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function sanitizePathSegment(value: string): string {
  const cleaned = stripVietnameseDiacritics(value)
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'DEPT';
}

export interface WorkScheduleTemplateSummary {
  id: string;
  department: string;
  name: string;
  originalFileName: string;
  sheetName: string;
  employeeCount: number;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkScheduleDayCellView {
  date: string;
  defaultValue: string;
  defaultBgColor: string | null;
  defaultTextColor: string | null;
  defaultBold: boolean;
  effectiveValue: string;
  isOverridden: boolean;
  isWeeklySwapped?: boolean;
  isWeekendRotated?: boolean;
  swappedBgColor?: string | null;
  overtimeHours: number;
  overtimeEntries: Array<{
    id: string;
    startTime: string | null;
    endTime: string | null;
    hours: number;
    workDescription: string;
  }>;
  leaves: Array<{
    id: string;
    leaveType: LeaveType;
    leaveTypeLabel: string;
    session: LeaveSession;
    sessionLabel: string;
    symbol: string;
    reason: string | null;
  }>;
}

export interface WorkScheduleRowView {
  rowNumber: number;
  stt: string;
  fullName: string;
  employeeCode: string;
  position: string;
  note: string;
  totalNb: number;
  totalNp: number;
  isDynamicEmployee?: boolean;
  cells: WorkScheduleDayCellView[];
}

export interface WorkScheduleWeekViewResponse {
  hasTemplate: boolean;
  department: string;
  weekRange: WorkScheduleWeekRange;
  template: WorkScheduleTemplateSummary | null;
  header: {
    companyName: string;
    scheduleTitle: string;
    hasTotalNb: boolean;
    hasTotalNp: boolean;
    hasNote: boolean;
  } | null;
  rows: WorkScheduleRowView[];
  positions: string[];
  legend: ParsedWorkScheduleTemplate['legend'] | null;
  lastSyncedAt: string | null;
}

function extractDistinctPositions(rows: ParsedWorkScheduleTemplate['rows']): string[] {
  const seen = new Set<string>();
  const positions: string[] = [];
  for (const row of rows) {
    const clean = row.position.trim().replace(/\s+/g, ' ');
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      positions.push(clean);
    }
  }
  return positions;
}

export class WorkScheduleService {
  private readonly pendingSyncs = new Set<Promise<void>>();
  private readonly parsedTemplateCache = new Map<string, ParsedWorkScheduleTemplate>();
  private onLeaveChangedHook: ((req: LeaveRequest) => void) | null = null;
  private onTemplateUploadedHook: ((department: string) => void) | null = null;

  private getParsedTemplate(tpl: WorkScheduleTemplate): ParsedWorkScheduleTemplate {
    const key = `${tpl.id}:${tpl.updatedAt}`;
    const cached = this.parsedTemplateCache.get(key);
    if (cached) return cached;
    const parsed = JSON.parse(tpl.parsedGridJson) as ParsedWorkScheduleTemplate;
    if (this.parsedTemplateCache.size > 20) {
      this.parsedTemplateCache.clear();
    }
    this.parsedTemplateCache.set(key, parsed);
    return parsed;
  }

  private async getMergedParsedTemplate(
    tpl: WorkScheduleTemplate,
    preloadedDeptEmployees?: Awaited<
      ReturnType<EmployeeRepository['listAllByDepartmentIncludingDeleted']>
    >,
  ): Promise<{
    merged: ParsedWorkScheduleTemplate;
    hiddenTemplateRowNumbers: number[];
  }> {
    const baseParsed = this.getParsedTemplate(tpl);
    const deptEmployees =
      preloadedDeptEmployees ??
      (await this.employees.listAllByDepartmentIncludingDeleted(tpl.department));
    return mergeEmployeesIntoWorkSchedule(baseParsed, deptEmployees);
  }

  constructor(
    private readonly db: AsyncDb,
    private readonly workSchedules: WorkScheduleRepository,
    private readonly employees: EmployeeRepository,
    private readonly leaveRequests: LeaveRequestRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: {
      storageDir: string;
      businessTimezone: string;
    },
    private readonly overtimeRepo?: OvertimeRepository,
    private readonly backupService?: BackupService,
    private readonly templateStorage?: FileStorageAdapter,
  ) {}

  setOnLeaveChangedHook(hook: (req: LeaveRequest) => void): void {
    this.onLeaveChangedHook = hook;
  }

  setOnTemplateUploadedHook(hook: (department: string) => void): void {
    this.onTemplateUploadedHook = hook;
  }

  resolveWeekRange(params?: { weekKey?: string; date?: string }): WorkScheduleWeekRange {
    if (params?.weekKey) {
      return parseIsoWeekKeyToRange(params.weekKey);
    }
    const targetDate = params?.date ?? todayIn(this.options.businessTimezone, this.clock.now());
    return getWorkScheduleWeekRangeForDate(targetDate);
  }

  private summarizeTemplate(tpl: WorkScheduleTemplate): WorkScheduleTemplateSummary {
    const parsed = this.getParsedTemplate(tpl);
    return {
      id: tpl.id,
      department: tpl.department,
      name: tpl.name,
      originalFileName: tpl.originalFileName,
      sheetName: tpl.sheetName,
      employeeCount: parsed.rows.length,
      uploadedBy: tpl.uploadedBy,
      createdAt: tpl.createdAt,
      updatedAt: tpl.updatedAt,
    };
  }

  async listTemplates(department?: string): Promise<WorkScheduleTemplateSummary[]> {
    const templates = await this.workSchedules.listActiveTemplates(department);
    return templates.map((t) => this.summarizeTemplate(t));
  }

  async uploadTemplate(
    params: {
      department: string;
      name?: string;
      fileName: string;
      contentBase64: string;
    },
    ctx: ActorContext,
  ): Promise<WorkScheduleTemplateSummary> {
    const department = params.department.trim();
    if (!department) {
      throw new ValidationError('Phòng ban là bắt buộc khi tải mẫu lịch làm việc.');
    }

    const base64Clean = params.contentBase64.includes(',')
      ? params.contentBase64.split(',').pop()!.trim()
      : params.contentBase64.trim();

    const fileBuffer = Buffer.from(base64Clean, 'base64');
    assertValidXlsxBuffer(fileBuffer, { maxBytes: MAX_UPLOAD_BYTES, label: 'Excel' });

    const parsed = await parseWorkScheduleTemplate(fileBuffer);
    const id = newId();
    const safeDept = sanitizePathSegment(department);
    const storageKey = `schedules/templates/${safeDept}/${id}.xlsx`;
    let filePath: string;
    if (this.templateStorage) {
      filePath = await this.templateStorage.put(storageKey, fileBuffer, XLSX_CONTENT_TYPE);
    } else {
      const templatesDir = path.resolve(this.options.storageDir, 'templates', safeDept);
      fs.mkdirSync(templatesDir, { recursive: true });
      filePath = path.join(templatesDir, `${id}.xlsx`);
      // Store raw uploaded Excel untouched (read-only master template)
      fs.writeFileSync(filePath, fileBuffer);
    }

    const now = this.clock.now().toISOString();
    const displayName =
      params.name?.trim() ||
      path.basename(params.fileName, path.extname(params.fileName)) ||
      `Lịch mẫu ${department}`;

    const template: WorkScheduleTemplate = {
      id,
      department,
      name: displayName,
      originalFileName: path.basename(params.fileName),
      sheetName: parsed.sheetName,
      filePath,
      parsedGridJson: JSON.stringify(parsed),
      isActive: true,
      uploadedBy: ctx.adminId,
      createdAt: now,
      updatedAt: now,
    };

    try {
      const distinctPositions = extractDistinctPositions(parsed.rows);

      await inAsyncTransaction(this.db, async () => {
        await this.workSchedules.deactivateByDepartment(department, now);
        await this.workSchedules.insertTemplate(template);
        await this.workSchedules.deleteWeeksByDepartment(department);
        await this.workSchedules.replaceDepartmentPositions(department, distinctPositions, now);

        // Sync employees.position for matching department employees
        const deptEmployees = (
          await this.employees.search({
            department,
            limit: 5000,
            offset: 0,
          })
        ).items;
        const empByCode = new Map(
          deptEmployees.map((e) => [normalizeEmployeeCodeKey(e.employeeCode), e]),
        );
        const empByName = new Map(
          deptEmployees.map((e) => [normalizeEmployeeNameKey(e.fullName), e]),
        );
        const syncedEmpIds = new Set<string>();

        for (const row of parsed.rows) {
          const cleanPos = row.position.trim().replace(/\s+/g, ' ');
          if (!cleanPos) continue;
          const matchedEmp =
            (!isNewEmployeePlaceholder(row.employeeCode)
              ? empByCode.get(normalizeEmployeeCodeKey(row.employeeCode))
              : undefined) ?? empByName.get(normalizeEmployeeNameKey(row.fullName));
          if (matchedEmp && !syncedEmpIds.has(matchedEmp.id)) {
            syncedEmpIds.add(matchedEmp.id);
            if ((matchedEmp.position ?? '') !== cleanPos) {
              await this.employees.updatePositionById(matchedEmp.id, cleanPos, now);
            }
          }
        }

        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.WORK_SCHEDULE_TEMPLATE_UPLOADED,
          { type: 'work_schedule_template', id },
          {
            department,
            fileName: template.originalFileName,
            employeeCount: parsed.rows.length,
            positionCount: distinctPositions.length,
          },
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
        subFolders: ['schedules', safeDept],
      });
    }

    try {
      this.onTemplateUploadedHook?.(department);
    } catch (err) {
      workScheduleLogger.warn({ err, department }, 'onTemplateUploadedHook failed');
    }

    return this.summarizeTemplate(template);
  }

  private async getOvertimeForDepartmentWeek(
    department: string,
    weekRange: WorkScheduleWeekRange,
    preloadedEmployees?: Employee[],
  ): Promise<ApprovedOvertimeWithEmployee[]> {
    if (!this.overtimeRepo) return [];
    const records = (
      await this.overtimeRepo.listRecords({
        status: 'APPROVED',
        from: weekRange.weekStart,
        to: weekRange.weekEnd,
        limit: 5000,
        offset: 0,
      })
    ).items;
    if (records.length === 0) return [];

    const deptKey = department.trim().toLowerCase();
    const emps =
      preloadedEmployees ?? (await this.employees.search({ limit: 5000, offset: 0 })).items;
    const empById = new Map(emps.map((e) => [e.id, e]));
    const results: ApprovedOvertimeWithEmployee[] = [];
    for (const rec of records) {
      const emp = empById.get(rec.employeeId);
      if (!emp) continue;
      if (emp.department && emp.department.trim().toLowerCase() !== deptKey) continue;
      results.push({
        id: rec.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        workDate: rec.workDate,
        startTime: rec.startTime,
        endTime: rec.endTime,
        hours: rec.hours,
        workDescription: rec.workDescription,
      });
    }
    return results;
  }

  private async getApprovedLeavesForDepartmentWeek(
    department: string,
    weekRange: WorkScheduleWeekRange,
    preloadedEmployees?: Employee[],
  ): Promise<ApprovedLeaveWithEmployee[]> {
    const allApproved = (
      await this.leaveRequests.list({
        status: 'APPROVED',
        department,
        from: weekRange.weekStart,
        to: weekRange.weekEnd,
        limit: 5000,
        offset: 0,
      })
    ).items;
    if (allApproved.length === 0) return [];

    const emps =
      preloadedEmployees ?? (await this.employees.search({ limit: 5000, offset: 0 })).items;
    const empById = new Map(emps.map((e) => [e.id, e]));
    const results: ApprovedLeaveWithEmployee[] = [];

    for (const req of allApproved) {
      const emp = empById.get(req.employeeId);
      if (!emp) continue;
      results.push({
        request: req,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
      });
    }

    return results;
  }

  async getWeekView(params: {
    department: string;
    weekKey?: string;
    date?: string;
  }): Promise<WorkScheduleWeekViewResponse> {
    const weekRange = this.resolveWeekRange({ weekKey: params.weekKey, date: params.date });
    const tpl = await this.workSchedules.findActiveTemplateByDepartment(params.department);

    if (!tpl) {
      return {
        hasTemplate: false,
        department: params.department,
        weekRange,
        template: null,
        header: null,
        rows: [],
        positions: [],
        legend: null,
        lastSyncedAt: null,
      };
    }

    const deptEmployees = await this.employees.listAllByDepartmentIncludingDeleted(tpl.department);
    const activeDeptEmployees = deptEmployees.filter((e) => !e.isDeleted);
    const [{ merged: parsed }, approvedLeaves, overtimeRecords] = await Promise.all([
      this.getMergedParsedTemplate(tpl, deptEmployees),
      this.getApprovedLeavesForDepartmentWeek(tpl.department, weekRange, activeDeptEmployees),
      this.getOvertimeForDepartmentWeek(tpl.department, weekRange, activeDeptEmployees),
    ]);
    const { overridesByRowDay, totalsByRow, weeklySwapsByRowDay } = buildLeaveOverridesMap(
      parsed,
      weekRange,
      approvedLeaves,
    );
    const overtimeByRowDay = buildOvertimeByRowDayMap(parsed, weekRange, overtimeRecords);

    const rows: WorkScheduleRowView[] = parsed.rows.map((r) => {
      const totals = totalsByRow.get(r.rowNumber) ?? { totalNb: 0, totalNp: 0 };
      const { shifts: effectiveBaseShifts, isWeekendRotated } = getEffectiveBaseShiftsForWeek(
        r,
        weekRange,
      );
      const cells: WorkScheduleDayCellView[] = weekRange.dates.map((date, dayIdx) => {
        const base = effectiveBaseShifts[dayIdx] ?? {
          value: '',
          bgColor: null,
          textColor: null,
          bold: false,
        };
        const isCellRotated = isWeekendRotated && (dayIdx === 5 || dayIdx === 6);
        const cellKey = `${r.rowNumber}:${dayIdx}`;
        const override = overridesByRowDay.get(cellKey);
        const weeklySwap = weeklySwapsByRowDay.get(cellKey);
        const ot = overtimeByRowDay.get(cellKey);
        const baseIsNt = base.value.trim().toUpperCase() === 'NT';
        const resolvedBaseBg = baseIsNt ? WORK_SCHEDULE_COLORS.NT.hex : base.bgColor;
        return {
          date,
          defaultValue: base.value,
          defaultBgColor: resolvedBaseBg,
          defaultTextColor: base.textColor,
          defaultBold: base.bold,
          effectiveValue: override
            ? override.symbol
            : weeklySwap
              ? weeklySwap.shift.value
              : base.value,
          isOverridden: Boolean(override),
          ...(isCellRotated ? { isWeekendRotated: true } : {}),
          ...(weeklySwap
            ? {
                isWeeklySwapped: true,
                swappedBgColor: weeklySwap.shift.bgColor,
              }
            : {}),
          overtimeHours: ot?.totalHours ?? 0,
          overtimeEntries: ot?.entries ?? [],
          leaves: override ? override.leaves : [],
        };
      });

      return {
        rowNumber: r.rowNumber,
        stt: r.stt,
        fullName: r.fullName,
        employeeCode: r.employeeCode,
        position: r.position,
        note: r.defaultNote,
        totalNb: totals.totalNb,
        totalNp: totals.totalNp,
        ...(r.isDynamicEmployee ? { isDynamicEmployee: true } : {}),
        cells,
      };
    });

    const weekRecord = await this.workSchedules.findWeek(tpl.department, weekRange.weekKey);

    return {
      hasTemplate: true,
      department: tpl.department,
      weekRange,
      template: {
        id: tpl.id,
        department: tpl.department,
        name: tpl.name,
        originalFileName: tpl.originalFileName,
        sheetName: tpl.sheetName,
        employeeCount: parsed.rows.length,
        uploadedBy: tpl.uploadedBy,
        createdAt: tpl.createdAt,
        updatedAt: tpl.updatedAt,
      },
      header: {
        companyName: parsed.companyName,
        scheduleTitle: parsed.scheduleTitle,
        hasTotalNb: parsed.layout.totalNbCol !== null,
        hasTotalNp: parsed.layout.totalNpCol !== null,
        hasNote: parsed.layout.noteCol !== null,
      },
      rows,
      positions: extractDistinctPositions(parsed.rows),
      legend: parsed.legend,
      lastSyncedAt: weekRecord?.lastSyncedAt ?? null,
    };
  }

  async syncWeekCopy(
    department: string,
    weekKey: string,
    ctx: ActorContext = SYSTEM_ACTOR,
  ): Promise<{ filePath: string; fileName: string; lastSyncedAt: string }> {
    const tpl = await this.workSchedules.findActiveTemplateByDepartment(department);
    if (!tpl) {
      throw new NotFoundError(
        `Phòng ban "${department}" chưa có mẫu lịch làm việc cố định.`,
        'WORK_SCHEDULE_TEMPLATE_NOT_FOUND',
      );
    }
    const templateFilePath = await this.resolveTemplateFilePath(tpl);
    if (!templateFilePath) {
      throw new NotFoundError(
        'Không tìm thấy file Excel mẫu gốc trên máy chủ.',
        'WORK_SCHEDULE_TEMPLATE_FILE_MISSING',
      );
    }

    const weekRange = this.resolveWeekRange({ weekKey });
    const { merged: parsed, hiddenTemplateRowNumbers } = await this.getMergedParsedTemplate(tpl);
    const approvedLeaves = await this.getApprovedLeavesForDepartmentWeek(tpl.department, weekRange);
    const overtimeRecords = await this.getOvertimeForDepartmentWeek(tpl.department, weekRange);

    const buffer = await buildWeeklyScheduleCopy({
      templateFilePath,
      parsedTemplate: parsed,
      weekRange,
      approvedLeaves,
      overtimeRecords,
      hiddenTemplateRowNumbers,
    });

    const safeDept = sanitizePathSegment(tpl.department);
    const yearFolder = weekRange.weekKey.slice(0, 4);
    const copiesDir = path.resolve(this.options.storageDir, 'copies', yearFolder);
    fs.mkdirSync(copiesDir, { recursive: true });
    const fileName = `Lich_Lam_Viec_${safeDept}_${weekRange.weekKey}.xlsx`;
    const copyFilePath = path.join(copiesDir, `${safeDept}_${weekRange.weekKey}.xlsx`);
    const tmpPath = path.join(copiesDir, `.tmp-${newId()}.xlsx`);

    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, copyFilePath);

    const now = this.clock.now().toISOString();
    await inAsyncTransaction(this.db, async () => {
      await this.workSchedules.upsertWeek({
        id: newId(),
        templateId: tpl.id,
        department: tpl.department,
        weekKey: weekRange.weekKey,
        weekStart: weekRange.weekStart,
        weekEnd: weekRange.weekEnd,
        copyFilePath,
        lastSyncedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_SCHEDULE_WEEK_SYNCED,
        { type: 'work_schedule_week', id: `${safeDept}:${weekRange.weekKey}` },
        {
          department: tpl.department,
          weekKey: weekRange.weekKey,
          approvedLeaveCount: approvedLeaves.length,
          overtimeCount: overtimeRecords.length,
        },
      );
    });

    this.backupService?.scheduleMirrorExportedFile('WORK_SCHEDULE', copyFilePath, {
      subFolders: [yearFolder],
    });

    return { filePath: copyFilePath, fileName, lastSyncedAt: now };
  }

  /**
   * Resolve the template file on disk. The stored absolute path may come from a
   * different runtime (e.g. uploaded under WSL as `/mnt/d/...` but the server now
   * runs on Windows, or vice versa), so fall back to the storage directory layout.
   */
  private async resolveTemplateFilePath(tpl: WorkScheduleTemplate): Promise<string | null> {
    const templatesRoot = path.resolve(this.options.storageDir, 'templates');
    const localRoots = [
      path.join(templatesRoot, sanitizePathSegment(tpl.department)),
      path.join(templatesRoot, tpl.department),
    ];
    if (this.templateStorage) {
      return this.templateStorage.resolveLocalCachePath(tpl.filePath, localRoots);
    }
    return resolveExistingStoragePath(tpl.filePath, localRoots);
  }

  async exportWeekExcel(params: {
    department: string;
    weekKey?: string;
    date?: string;
  }): Promise<{ buffer: Buffer; fileName: string }> {
    await this.flushPendingSyncs();
    const weekRange = this.resolveWeekRange({ weekKey: params.weekKey, date: params.date });
    const synced = await this.syncWeekCopy(params.department, weekRange.weekKey);
    const buffer = fs.readFileSync(synced.filePath);
    return { buffer, fileName: synced.fileName };
  }

  async syncAffectedWeeksForLeave(leaveRequest: LeaveRequest): Promise<void> {
    const emp = await this.employees.findById(leaveRequest.employeeId);
    if (!emp || !emp.department) return;
    const tpl = await this.workSchedules.findActiveTemplateByDepartment(emp.department);
    if (!tpl) return;

    const weekKeys = listWeekKeysInRange(leaveRequest.startDate, leaveRequest.endDate);
    for (const wk of weekKeys) {
      await this.syncWeekCopy(tpl.department, wk, SYSTEM_ACTOR);
    }
  }

  scheduleLeaveSync(leaveRequest: LeaveRequest): void {
    const p = this.syncAffectedWeeksForLeave(leaveRequest)
      .catch((err) => {
        workScheduleLogger.warn({ err, leaveRequestId: leaveRequest.id }, 'Failed to auto-sync work schedule copy');
      })
      .finally(() => {
        this.pendingSyncs.delete(p);
      });
    this.pendingSyncs.add(p);

    try {
      this.onLeaveChangedHook?.(leaveRequest);
    } catch (err) {
      workScheduleLogger.warn({ err, leaveRequestId: leaveRequest.id }, 'onLeaveChangedHook failed');
    }
  }

  scheduleSyncForEmployeeDate(employeeId: string, workDate: string): void {
    const p = (async () => {
      const emp = await this.employees.findById(employeeId);
      if (!emp?.department) return;
      const tpl = await this.workSchedules.findActiveTemplateByDepartment(emp.department);
      if (!tpl) return;
      const weekRange = getWorkScheduleWeekRangeForDate(workDate);
      await this.syncWeekCopy(tpl.department, weekRange.weekKey, SYSTEM_ACTOR);
    })()
      .catch((err) => {
        workScheduleLogger.warn(
          { err, employeeId, workDate },
          'Failed to auto-sync work schedule for overtime change',
        );
      })
      .finally(() => {
        this.pendingSyncs.delete(p);
      });
    this.pendingSyncs.add(p);
  }

  scheduleSyncCurrentWeekForDepartment(department: string, position?: string | null): void {
    const cleanDept = department.trim();
    if (!cleanDept) return;
    const p = (async () => {
      if (position && position.trim()) {
        try {
          await this.workSchedules.ensureDepartmentPosition(
            cleanDept,
            position.trim(),
            this.clock.now().toISOString(),
          );
        } catch {
          // ignore best-effort position catalog update
        }
      }
      const tpl = await this.workSchedules.findActiveTemplateByDepartment(cleanDept);
      if (!tpl) return;
      const todayIso = todayIn(this.options.businessTimezone, this.clock.now());
      const currentWeek = getWorkScheduleWeekRangeForDate(todayIso);
      await this.syncWeekCopy(tpl.department, currentWeek.weekKey, SYSTEM_ACTOR);
    })()
      .catch((err) => {
        workScheduleLogger.warn(
          { err, department: cleanDept },
          'Failed to auto-sync work schedule for employee change',
        );
      })
      .finally(() => {
        this.pendingSyncs.delete(p);
      });
    this.pendingSyncs.add(p);
  }

  async ensureCurrentWeekSynced(department?: string): Promise<void> {
    const templates = await this.workSchedules.listActiveTemplates(department);
    const todayIso = todayIn(this.options.businessTimezone, this.clock.now());
    const currentWeek = getWorkScheduleWeekRangeForDate(todayIso);
    for (const tpl of templates) {
      try {
        await this.syncWeekCopy(tpl.department, currentWeek.weekKey, SYSTEM_ACTOR);
      } catch (err) {
        workScheduleLogger.warn(
          { err, department: tpl.department, weekKey: currentWeek.weekKey },
          'Failed to ensure current week schedule copy',
        );
      }
    }
  }

  async flushPendingSyncs(): Promise<void> {
    while (this.pendingSyncs.size > 0) {
      await Promise.allSettled([...this.pendingSyncs]);
    }
  }

  /**
   * Return active employees whose fixed schedule cell for `dateIso` is `NT` (nghỉ tuần)
   * and has not been overridden by a leave request or swapped to another day in the week.
   */
  async getWeeklyOffEmployeesForDate(
    dateIso: string,
    preloadedEmployees?: Employee[],
  ): Promise<
    Array<{
      employeeId: string;
      employeeCode: string;
      fullName: string;
      teamName: string | null;
    }>
  > {
    const templates = await this.workSchedules.listActiveTemplates();
    if (templates.length === 0) return [];

    const weekRange = this.resolveWeekRange({ date: dateIso });
    const dayIdx = weekRange.dates.indexOf(dateIso);
    if (dayIdx === -1) return [];

    const allEmployees = preloadedEmployees
      ? preloadedEmployees.filter((e) => e.isActive)
      : (await this.employees.search({ isActive: true, limit: 5000, offset: 0 })).items;
    const empByCode = new Map(
      allEmployees.map((e) => [normalizeEmployeeCodeKey(e.employeeCode), e]),
    );
    const empByName = new Map(
      allEmployees.map((e) => [normalizeEmployeeNameKey(e.fullName), e]),
    );

    const result: Array<{
      employeeId: string;
      employeeCode: string;
      fullName: string;
      teamName: string | null;
    }> = [];
    const seenEmpIds = new Set<string>();

    for (const tpl of templates) {
      const [deptEmployees, approvedLeaves] = await Promise.all([
        this.employees.listAllByDepartmentIncludingDeleted(tpl.department),
        this.getApprovedLeavesForDepartmentWeek(
          tpl.department,
          weekRange,
          preloadedEmployees ?? allEmployees,
        ),
      ]);
      const { merged: parsed } = await this.getMergedParsedTemplate(tpl, deptEmployees);
      const { overridesByRowDay, weeklySwapsByRowDay } = buildLeaveOverridesMap(
        parsed,
        weekRange,
        approvedLeaves,
      );

      for (const r of parsed.rows) {
        const { shifts: effectiveBaseShifts } = getEffectiveBaseShiftsForWeek(r, weekRange);
        const base = effectiveBaseShifts[dayIdx];
        const normShift = base
          ? stripVietnameseDiacritics(base.value).replace(/\s+/g, ' ').trim().toUpperCase()
          : '';
        if (normShift !== 'NT' && normShift !== 'OFF' && normShift !== 'NGHI TUAN') continue;

        const cellKey = `${r.rowNumber}:${dayIdx}`;
        if (overridesByRowDay.has(cellKey) || weeklySwapsByRowDay.has(cellKey)) {
          continue;
        }

        const emp =
          (!isNewEmployeePlaceholder(r.employeeCode)
            ? empByCode.get(normalizeEmployeeCodeKey(r.employeeCode))
            : undefined) ?? empByName.get(normalizeEmployeeNameKey(r.fullName));
        if (!emp || seenEmpIds.has(emp.id)) continue;

        seenEmpIds.add(emp.id);
        result.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          teamName: emp.teamName,
        });
      }
    }

    return result;
  }
}
