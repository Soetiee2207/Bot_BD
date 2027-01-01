import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import { addDaysIso, todayIn } from '../domain/calendar.js';
import {
  DEADLINE_TIME_RE,
  DEFAULT_WORK_REPORT_DEADLINE_TIME,
  computeLateSeconds,
} from '../domain/work-report-deadline.js';
import { resolveEmployeeName } from '../domain/employee-name-resolver.js';
import {
  WORK_REPORT_TEAM_KEYS,
  WORK_REPORT_TEAM_LABELS,
  type DailyWorkPlanItem,
  type DailyWorkReport,
  type DailyWorkReportEntry,
  type Employee,
  type WorkReportTeamKey,
  type WorkReportTemplate,
  type WorkReportTemplateKind,
} from '../domain/entities.js';
import { LEAVE_TYPE_LABELS, formatCompHoursNumber } from '../domain/leave.js';
import type { BackupService } from '../integrations/backup/backup.service.js';
import {
  isSupabaseStorageRef,
  XLSX_CONTENT_TYPE,
  type FileStorageAdapter,
} from '../integrations/storage/file-storage.adapter.js';
import { isValidXlsxBuffer } from '../integrations/work-schedules/work-schedule.excel.js';
import {
  buildDailyReportExcelCopy,
  slimDailyReportTemplateBuffer,
  type TeamHeadcountSummary,
} from '../integrations/work-reports/daily-report.excel.js';
import { resolveExistingStoragePath } from '../shared/storage-paths.js';
import { normalizeSearchKey } from '../shared/text.js';
import { isIgnoredEmployeeCode } from '../integrations/hrm-sync/hrm-sync.types.js';
import {
  buildDailyPlanExcelCopy,
  extractDailyPlanLayout,
  isScheduleDefaultWeeklyLeave,
  planItemHasActualWork,
  type ApprovedLeaveForPlan,
} from '../integrations/work-reports/daily-plan.excel.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { LeaveRequestRepository } from '../repositories/leave-request.repository.js';
import type { WorkReportRepository } from '../repositories/work-report.repository.js';
import type { Clock } from '../shared/clock.js';
import { ConflictError, NotFoundError, ValidationError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { isoDateSchema, parseOrThrow } from '../validators/common.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { WorkScheduleService } from './work-schedule.service.js';

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

const teamKeySchema = z.enum(WORK_REPORT_TEAM_KEYS);
const templateKindSchema = z.enum(['DAILY_REPORT', 'DAILY_PLAN']);
const entryTypeSchema = z.enum(['DONE', 'NEXT_PLAN']);

const uploadTemplateSchema = z.object({
  templateKind: templateKindSchema,
  name: z.string().trim().min(1).max(150).optional(),
  fileName: z.string().trim().min(1, 'Tên file là bắt buộc.').max(255),
  contentBase64: z.string().min(1, 'Nội dung file là bắt buộc.'),
});

const entryCreateSchema = z.object({
  reportDate: isoDateSchema,
  teamKey: teamKeySchema,
  entryType: entryTypeSchema,
  content: z.string().trim().min(1, 'Nội dung công việc là bắt buộc.').max(500),
  adjustmentNote: z.string().trim().max(500).nullish(),
  completionPct: z.string().trim().max(30).nullish(),
});

const entryUpdateSchema = z.object({
  teamKey: teamKeySchema.optional(),
  entryType: entryTypeSchema.optional(),
  content: z.string().trim().min(1).max(500).optional(),
  adjustmentNote: z.string().trim().max(500).nullable().optional(),
  completionPct: z.string().trim().max(30).nullable().optional(),
});

const planItemCreateSchema = z.object({
  planDate: isoDateSchema,
  teamKey: teamKeySchema,
  employeeCode: z.string().trim().max(32).nullish(),
  employeeDisplayName: z.string().trim().min(1, 'Tên nhân viên là bắt buộc.').max(150),
  shiftTime: z.string().trim().max(100).nullish(),
  task1: z.string().trim().max(500).nullish(),
  task1Pct: z.string().trim().max(30).nullish(),
  task2: z.string().trim().max(500).nullish(),
  task2Pct: z.string().trim().max(30).nullish(),
  task3: z.string().trim().max(500).nullish(),
  task3Pct: z.string().trim().max(30).nullish(),
  note: z.string().trim().max(500).nullish(),
});

const planItemUpdateSchema = z.object({
  teamKey: teamKeySchema.optional(),
  employeeDisplayName: z.string().trim().min(1).max(150).optional(),
  shiftTime: z.string().trim().max(100).nullable().optional(),
  task1: z.string().trim().max(500).nullable().optional(),
  task1Pct: z.string().trim().max(30).nullable().optional(),
  task2: z.string().trim().max(500).nullable().optional(),
  task2Pct: z.string().trim().max(30).nullable().optional(),
  task3: z.string().trim().max(500).nullable().optional(),
  task3Pct: z.string().trim().max(30).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

const deadlineSettingsUpdateSchema = z.object({
  enabled: z.boolean().optional(),
  deadlineTime: z
    .string({ error: 'Giờ cảnh báo là bắt buộc.' })
    .trim()
    .regex(DEADLINE_TIME_RE, 'Giờ cảnh báo phải theo định dạng HH:mm (ví dụ: 16:00).'),
});

export interface WorkReportDeadlineSettingsDto {
  enabled: boolean;
  deadlineTime: string;
}

export interface TeamSubmissionStatusDto {
  teamKey: WorkReportTeamKey;
  teamLabel: string;
  hasReport: boolean;
  reportSubmittedAt: string | null;
  reportLateSeconds: number;
  hasPlan: boolean;
  planSubmittedAt: string | null;
  planLateSeconds: number;
  isComplete: boolean;
}

function shortGivenName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return fullName.trim();
  const last = parts[parts.length - 1]!;
  if (parts.length >= 2 && /^[A-Za-z0-9]$/.test(last)) {
    return `${parts[parts.length - 2]} ${last}`;
  }
  return last;
}

function disambiguatedShortName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return fullName.trim();
  if (parts.length >= 3 && /^[A-Za-z0-9]$/.test(parts[parts.length - 1]!)) {
    return parts.slice(-3).join(' ');
  }
  return parts.slice(-2).join(' ');
}

function resolveEmployeeReportTeamKey(
  emp: Pick<Employee, 'id' | 'teamName' | 'position'>,
  planTeamByEmpId?: Map<string, WorkReportTeamKey>,
): WorkReportTeamKey | null {
  const fromPlan = planTeamByEmpId?.get(emp.id);
  if (fromPlan) return fromPlan;
  const posNorm = normalizeSearchKey(emp.position ?? '');
  if (posNorm === 'bvtv' || (posNorm.includes('bvtv') && !posNorm.includes('phun') && !posNorm.includes('tuoi'))) {
    return 'TO_BVTV';
  }
  return inferTeamKeyFromText(emp.teamName) ?? inferTeamKeyFromText(emp.position);
}

export function inferTeamKeyFromText(rawTeamName: string | null | undefined): WorkReportTeamKey | null {
  if (!rawTeamName) return null;
  const norm = normalizeSearchKey(rawTeamName);

  if (norm.includes('may') || norm === 'lm') return 'TO_MAY';
  if (norm.includes('canh quan') || norm === 'cq') return 'TO_CANH_QUAN';
  const hasBvtv = norm.includes('bvtv') || norm.includes('bao ve thuc vat');
  const hasTuoi = norm.includes('tuoi') || norm.includes('phun');
  if (hasBvtv && (!hasTuoi || norm.includes('bao ve thuc vat') || norm.includes('nhom'))) {
    return 'TO_BVTV';
  }
  if (hasTuoi || norm === 'pt') {
    return 'TO_PHUN_TUOI';
  }
  if (hasBvtv) return 'TO_BVTV';
  return null;
}

export class WorkReportService {
  private readonly pendingSyncs = new Set<Promise<void>>();
  private readonly layoutCache = new Map<
    string,
    Awaited<ReturnType<typeof extractDailyPlanLayout>>
  >();
  private readonly pendingReportSyncTimers = new Map<string, NodeJS.Timeout>();
  private readonly pendingPlanSyncTimers = new Map<string, NodeJS.Timeout>();

  invalidateLayoutCache(): void {
    this.layoutCache.clear();
  }

  private async getCachedDailyPlanLayout(
    tplPath: string | null,
    allEmployees: Employee[],
  ): Promise<Awaited<ReturnType<typeof extractDailyPlanLayout>>> {
    let statKey = 'none';
    if (tplPath) {
      try {
        const st = fs.statSync(tplPath);
        statKey = `${tplPath}|${st.mtimeMs}|${st.size}`;
      } catch {
        statKey = `${tplPath}|missing`;
      }
    }
    let maxEmpUpdated = '';
    let activeCount = 0;
    for (const e of allEmployees) {
      if (e.isActive) activeCount += 1;
      if (e.updatedAt > maxEmpUpdated) maxEmpUpdated = e.updatedAt;
    }
    const cacheKey = `${statKey}|${allEmployees.length}|${activeCount}|${maxEmpUpdated}`;
    const cached = this.layoutCache.get(cacheKey);
    if (cached) return cached;
    const layout = await extractDailyPlanLayout(tplPath, allEmployees);
    if (this.layoutCache.size > 10) this.layoutCache.clear();
    this.layoutCache.set(cacheKey, layout);
    return layout;
  }

  private scheduleDailyReportExcelSync(reportDate: string): void {
    const existing = this.pendingReportSyncTimers.get(reportDate);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.pendingReportSyncTimers.delete(reportDate);
      const p = this.syncDailyReportExcel(reportDate)
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => {
          this.pendingSyncs.delete(p);
        });
      this.pendingSyncs.add(p);
    }, 300);
    timer.unref?.();
    this.pendingReportSyncTimers.set(reportDate, timer);
  }

  private scheduleDailyPlanExcelSync(planDate: string): void {
    const existing = this.pendingPlanSyncTimers.get(planDate);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.pendingPlanSyncTimers.delete(planDate);
      const p = this.syncDailyPlanExcel(planDate)
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => {
          this.pendingSyncs.delete(p);
        });
      this.pendingSyncs.add(p);
    }, 300);
    timer.unref?.();
    this.pendingPlanSyncTimers.set(planDate, timer);
  }

  constructor(
    private readonly db: AsyncDb,
    private readonly repo: WorkReportRepository,
    private readonly employees: EmployeeRepository,
    private readonly leaveRequests: LeaveRequestRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: {
      storageDir: string;
      businessTimezone: string;
    },
    private readonly workSchedules?: WorkScheduleService,
    private readonly backupService?: BackupService,
    private readonly templateStorage?: FileStorageAdapter,
  ) {}

  private async ensureReportRow(reportDate: string): Promise<DailyWorkReport> {
    const existing = await this.repo.findReportByDate(reportDate);
    if (existing) return existing;
    const now = this.clock.now().toISOString();
    const report: DailyWorkReport = {
      id: newId(),
      reportDate,
      reportTemplateId: null,
      reportCopyPath: null,
      planTemplateId: null,
      planCopyPath: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.insertReport(report);
    return report;
  }

  private async getApprovedLeavesForDate(
    dateIso: string,
    preloaded?: { allEmployees?: Employee[] },
  ): Promise<ApprovedLeaveForPlan[]> {
    const [allApprovedRes, allEmployees, manualOverridesByEmpId] = await Promise.all([
      this.leaveRequests.list({
        status: 'APPROVED',
        from: dateIso,
        to: dateIso,
        limit: 1000,
        offset: 0,
      }),
      preloaded?.allEmployees
        ? Promise.resolve(preloaded.allEmployees)
        : this.employees.search({ limit: 5000, offset: 0 }).then((r) => r.items),
      this.workSchedules?.getManualOverridesForDate
        ? this.workSchedules.getManualOverridesForDate(dateIso)
        : Promise.resolve(new Map<string, { shiftCode: string; updatedAt: string }>()),
    ]);
    const allApproved = allApprovedRes.items;
    const empMap = new Map(allEmployees.map((e) => [e.id, e]));

    const results: ApprovedLeaveForPlan[] = [];
    for (const request of allApproved) {
      const emp = empMap.get(request.employeeId);
      const employeeCode = emp?.employeeCode ?? request.employeeId;
      if (isIgnoredEmployeeCode(employeeCode)) continue;

      // If a newer manual edit on the Work Schedule grid explicitly changed this date away
      // from NT/OFF/NGHI TUAN (e.g. G5-9, L, HC), respect the actual schedule grid.
      if (request.leaveType === 'WEEKLY') {
        const manual = manualOverridesByEmpId.get(request.employeeId);
        const decisionTs = request.decidedAt ?? request.updatedAt;
        if (manual && (!decisionTs || manual.updatedAt >= decisionTs)) {
          const normManual = normalizeSearchKey(manual.shiftCode).toUpperCase();
          if (normManual !== 'NT' && normManual !== 'OFF' && normManual !== 'NGHI TUAN') {
            continue;
          }
        }
      }

      results.push({
        request,
        employeeCode,
        fullName: emp?.fullName ?? request.employeeId,
        teamName: emp?.teamName ?? null,
      });
    }

    if (this.workSchedules) {
      const seenEmpIds = new Set(results.map((r) => r.request.employeeId));
      const weeklyOffs = await this.workSchedules.getWeeklyOffEmployeesForDate(dateIso, allEmployees);
      const nowIso = this.clock.now().toISOString();
      for (const wo of weeklyOffs) {
        if (isIgnoredEmployeeCode(wo.employeeCode)) continue;
        if (seenEmpIds.has(wo.employeeId)) continue;
        seenEmpIds.add(wo.employeeId);
        results.push({
          employeeCode: wo.employeeCode,
          fullName: wo.fullName,
          teamName: wo.teamName,
          request: {
            id: `schedule-nt-${dateIso}-${wo.employeeId}`,
            employeeId: wo.employeeId,
            zaloGroupId: null,
            zaloBotId: null,
            source: 'ADMIN',
            sourceMessageId: null,
            rawMessage: null,
            leaveType: 'WEEKLY',
            session: 'FULL_DAY',
            startDate: dateIso,
            endDate: dateIso,
            dayCount: 1,
            durationUnits: 2,
            compHours: null,
            weekKey: null,
            reason: 'Nghỉ tuần theo lịch',
            status: 'APPROVED',
            decidedBy: null,
            decidedAt: null,
            rejectionReason: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        });
      }
    }

    return results;
  }

  private async getPlanTeamMap(employees?: Employee[]): Promise<Map<string, WorkReportTeamKey>> {
    const activePlanTpl = await this.repo.findActiveTemplate('DAILY_PLAN');
    const tplPath = await this.resolveTemplateFilePath(activePlanTpl?.filePath);
    if (!tplPath) return new Map();
    const allEmps = employees ?? (await this.employees.search({ limit: 5000, offset: 0 })).items;
    const layout = await this.getCachedDailyPlanLayout(tplPath, allEmps);
    return this.buildPlanTeamMapFromLayout(layout);
  }

  private buildPlanTeamMapFromLayout(layout: Awaited<ReturnType<typeof extractDailyPlanLayout>>): Map<string, WorkReportTeamKey> {
    const map = new Map<string, WorkReportTeamKey>();
    for (const block of layout.blocks) {
      for (const row of block.rows) {
        if (row.employeeId && !map.has(row.employeeId)) {
          map.set(row.employeeId, block.teamKey);
        }
      }
    }
    return map;
  }

  async computeTeamHeadcounts(
    dateIso: string,
    planTeamByEmpId?: Map<string, WorkReportTeamKey>,
    preloaded?: {
      allEmployees?: Employee[];
      approvedLeaves?: ApprovedLeaveForPlan[];
    },
  ): Promise<TeamHeadcountSummary[]> {
    const activeEmployees = preloaded?.allEmployees
      ? preloaded.allEmployees.filter((e) => e.isActive)
      : (await this.employees.search({ isActive: true, limit: 5000, offset: 0 })).items;
    const approvedLeaves =
      preloaded?.approvedLeaves ??
      (await this.getApprovedLeavesForDate(dateIso, { allEmployees: preloaded?.allEmployees }));
    const leavesByEmp = new Map<string, ApprovedLeaveForPlan[]>();
    for (const l of approvedLeaves) {
      const list = leavesByEmp.get(l.request.employeeId) ?? [];
      list.push(l);
      leavesByEmp.set(l.request.employeeId, list);
    }

    return WORK_REPORT_TEAM_KEYS.map((teamKey) => {
      const members = activeEmployees.filter(
        (e) => resolveEmployeeReportTeamKey(e, planTeamByEmpId) === teamKey,
      );
      let morningAbsent = 0;
      let afternoonAbsent = 0;

      const absentMembers: Array<{ member: Employee; leaves: ApprovedLeaveForPlan[] }> = [];
      for (const m of members) {
        const empLeaves = leavesByEmp.get(m.id);
        if (!empLeaves || empLeaves.length === 0) continue;
        let isMorningOff = false;
        let isAfternoonOff = false;
        for (const lv of empLeaves) {
          if (lv.request.session === 'FULL_DAY') {
            isMorningOff = true;
            isAfternoonOff = true;
          } else if (lv.request.session === 'MORNING') {
            isMorningOff = true;
          } else {
            isAfternoonOff = true;
          }
        }
        if (isMorningOff) morningAbsent += 1;
        if (isAfternoonOff) afternoonAbsent += 1;
        absentMembers.push({ member: m, leaves: empLeaves });
      }

      const shortNameCounts = new Map<string, number>();
      for (const { member } of absentMembers) {
        const sn = shortGivenName(member.fullName).toLowerCase();
        shortNameCounts.set(sn, (shortNameCounts.get(sn) ?? 0) + 1);
      }

      const leaveNames: string[] = [];
      for (const { member, leaves } of absentMembers) {
        const baseShort = shortGivenName(member.fullName);
        const displayShort =
          (shortNameCounts.get(baseShort.toLowerCase()) ?? 0) > 1
            ? disambiguatedShortName(member.fullName)
            : baseShort;

        const sessionOrder = { FULL_DAY: 0, MORNING: 1, AFTERNOON: 2 } as const;
        const orderedLeaves = [...leaves].sort(
          (a, b) => sessionOrder[a.request.session] - sessionOrder[b.request.session],
        );
        const parts = orderedLeaves.map((leave) => {
          const typeLabel =
            leave.request.leaveType === 'COMPENSATORY' && leave.request.compHours
              ? `Nghỉ bù (NB-${formatCompHoursNumber(leave.request.compHours)})`
              : LEAVE_TYPE_LABELS[leave.request.leaveType] ?? leave.request.leaveType;
          if (leave.request.session === 'FULL_DAY') return typeLabel;
          if (leave.request.session === 'MORNING') return `Sáng - ${typeLabel}`;
          return `Chiều - ${typeLabel}`;
        });
        leaveNames.push(`${displayShort} (${[...new Set(parts)].join(', ')})`);
      }

      return {
        teamKey,
        teamLabel: WORK_REPORT_TEAM_LABELS[teamKey],
        totalEmployees: members.length,
        morningPresent: Math.max(0, members.length - morningAbsent),
        afternoonPresent: Math.max(0, members.length - afternoonAbsent),
        leaveNamesText: leaveNames.join(', '),
      };
    });
  }

  async listTemplates(): Promise<WorkReportTemplate[]> {
    return this.repo.listTemplates();
  }

  async uploadTemplate(rawInput: unknown, ctx: ActorContext): Promise<WorkReportTemplate> {
    const input = parseOrThrow(uploadTemplateSchema, rawInput);
    const base64Clean = input.contentBase64.includes(',')
      ? input.contentBase64.split(',').pop()!.trim()
      : input.contentBase64.trim();
    const buffer = Buffer.from(base64Clean, 'base64');
    if (buffer.length === 0) {
      throw new ValidationError('File Excel rỗng.');
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      throw new ValidationError('Kích thước file vượt quá 15MB.');
    }
    if (!isValidXlsxBuffer(buffer)) {
      throw new ValidationError('File tải lên không phải định dạng Excel (.xlsx) hợp lệ.');
    }

    const storedBuffer =
      input.templateKind === 'DAILY_REPORT'
        ? await slimDailyReportTemplateBuffer(buffer).catch(() => buffer)
        : buffer;

    const id = newId();
    const storageKey = `work-reports/templates/${input.templateKind.toLowerCase()}_${id}.xlsx`;
    let filePath: string;
    if (this.templateStorage) {
      filePath = await this.templateStorage.put(storageKey, storedBuffer, XLSX_CONTENT_TYPE);
    } else {
      const templatesDir = path.resolve(this.options.storageDir, 'templates');
      fs.mkdirSync(templatesDir, { recursive: true });
      filePath = path.join(templatesDir, `${input.templateKind.toLowerCase()}_${id}.xlsx`);
      fs.writeFileSync(filePath, storedBuffer);
    }

    const now = this.clock.now().toISOString();
    const displayName =
      input.name?.trim() ||
      path.basename(input.fileName, path.extname(input.fileName)) ||
      (input.templateKind === 'DAILY_REPORT' ? 'Mẫu Báo cáo ngày' : 'Mẫu Kế hoạch ngày');

    const tpl: WorkReportTemplate = {
      id,
      templateKind: input.templateKind,
      name: displayName,
      originalFileName: path.basename(input.fileName),
      filePath,
      isActive: true,
      uploadedBy: ctx.adminId,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await inAsyncTransaction(this.db, async () => {
        await this.repo.deactivateTemplatesByKind(input.templateKind, now);
        await this.repo.insertTemplate(tpl);
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.WORK_REPORT_TEMPLATE_UPLOADED,
          { type: 'work_report_template', id: tpl.id },
          { templateKind: tpl.templateKind, name: tpl.name },
        );
      });
      if (!isSupabaseStorageRef(filePath)) {
        this.backupService?.scheduleMirrorExportedFile('TEMPLATE', filePath, {
          subFolders: ['work-reports'],
        });
      }
      return tpl;
    } catch (err) {
      if (this.templateStorage && isSupabaseStorageRef(filePath)) {
        await this.templateStorage.delete(filePath).catch(() => undefined);
      } else if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      throw err;
    }
  }

  private async resolveTemplateFilePath(storedPath: string | null | undefined): Promise<string | null> {
    if (!storedPath) return null;
    const localRoots = [path.resolve(this.options.storageDir, 'templates')];
    if (this.templateStorage) {
      return this.templateStorage.resolveLocalCachePath(storedPath, localRoots);
    }
    return resolveExistingStoragePath(storedPath, localRoots);
  }

  async deleteTemplate(id: string): Promise<void> {
    const existing = await this.repo.findTemplateById(id);
    if (!existing) {
      throw new NotFoundError('Không tìm thấy file mẫu.', 'WORK_REPORT_TEMPLATE_NOT_FOUND');
    }
    if (existing.isActive) {
      throw new ConflictError(
        'Không thể xóa file Excel mẫu gốc đang được sử dụng. Hãy tải file mẫu mới để thay thế nếu cần.',
        'CANNOT_DELETE_ACTIVE_BASE_TEMPLATE',
      );
    }
    await this.repo.deleteTemplate(id);
    if (this.templateStorage && isSupabaseStorageRef(existing.filePath)) {
      void this.templateStorage.delete(existing.filePath).catch(() => undefined);
    } else {
      const diskPath = resolveExistingStoragePath(existing.filePath, [
        path.resolve(this.options.storageDir, 'templates'),
      ]);
      if (diskPath && fs.existsSync(diskPath)) {
        fs.unlinkSync(diskPath);
      }
    }
  }

  async syncDailyReportExcel(reportDate: string): Promise<string> {
    const report = await inAsyncTransaction(this.db, async () => this.ensureReportRow(reportDate));
    const entries = await this.repo.listEntries(report.id);
    const nextDate = addDaysIso(reportDate, 1);
    const planTeamMap = await this.getPlanTeamMap();
    const headcounts = await this.computeTeamHeadcounts(reportDate, planTeamMap);
    const nextHeadcounts = await this.computeTeamHeadcounts(nextDate, planTeamMap);
    const activeTpl = await this.repo.findActiveTemplate('DAILY_REPORT');

    const buffer = await buildDailyReportExcelCopy({
      templateFilePath: await this.resolveTemplateFilePath(activeTpl?.filePath),
      reportDate,
      nextDate,
      entries,
      headcounts,
      nextHeadcounts,
    });

    const outDir = path.resolve(this.options.storageDir, 'daily');
    fs.mkdirSync(outDir, { recursive: true });
    const copyPath = path.join(outDir, `BC_BD_${reportDate}.xlsx`);
    fs.writeFileSync(copyPath, buffer);

    await this.repo.updateReportCopyPaths({
      id: report.id,
      reportTemplateId: activeTpl?.id ?? null,
      reportCopyPath: copyPath,
      updatedAt: this.clock.now().toISOString(),
    });

    this.backupService?.scheduleMirrorExportedFile('DAILY_REPORT', copyPath);

    return copyPath;
  }

  async syncDailyPlanExcel(planDate: string): Promise<string> {
    const report = await inAsyncTransaction(this.db, async () => this.ensureReportRow(planDate));
    const items = await this.repo.listPlanItems(report.id);
    const approvedLeaves = await this.getApprovedLeavesForDate(planDate);
    const activeTpl = await this.repo.findActiveTemplate('DAILY_PLAN');
    const employees = (await this.employees.search({ limit: 5000, offset: 0 })).items;

    const buffer = await buildDailyPlanExcelCopy({
      templateFilePath: await this.resolveTemplateFilePath(activeTpl?.filePath),
      planDate,
      items,
      approvedLeaves,
      employees,
    });

    const outDir = path.resolve(this.options.storageDir, 'plans');
    fs.mkdirSync(outDir, { recursive: true });
    const copyPath = path.join(outDir, `KH_BD_${planDate}.xlsx`);
    fs.writeFileSync(copyPath, buffer);

    await this.repo.updateReportCopyPaths({
      id: report.id,
      planTemplateId: activeTpl?.id ?? null,
      planCopyPath: copyPath,
      updatedAt: this.clock.now().toISOString(),
    });

    this.backupService?.scheduleMirrorExportedFile('DAILY_PLAN', copyPath);

    return copyPath;
  }

  scheduleSyncForDateRange(startDate: string, endDate: string): void {
    const datesToCheck = new Set<string>();
    let cur = startDate <= endDate ? startDate : endDate;
    const end = startDate <= endDate ? endDate : startDate;
    let guard = 0;
    while (cur <= end && guard < 31) {
      datesToCheck.add(cur);
      datesToCheck.add(addDaysIso(cur, -1));
      cur = addDaysIso(cur, 1);
      guard += 1;
    }

    const p = (async () => {
      for (const dateIso of datesToCheck) {
        const existing = await this.repo.findReportByDate(dateIso);
        if (!existing) continue;
        if (existing.reportCopyPath) {
          await this.syncDailyReportExcel(dateIso).catch(() => undefined);
        }
        if (existing.planCopyPath) {
          await this.syncDailyPlanExcel(dateIso).catch(() => undefined);
        }
      }
    })()
      .catch(() => undefined)
      .finally(() => {
        this.pendingSyncs.delete(p);
      });
    this.pendingSyncs.add(p);
  }

  async flushPendingSyncs(): Promise<void> {
    // Fire any debounced report/plan sync timers immediately so callers/tests don't wait
    if (this.pendingReportSyncTimers.size > 0) {
      const dates = [...this.pendingReportSyncTimers.keys()];
      for (const d of dates) {
        const t = this.pendingReportSyncTimers.get(d);
        if (t) clearTimeout(t);
        this.pendingReportSyncTimers.delete(d);
        const p = this.syncDailyReportExcel(d)
          .then(() => undefined)
          .catch(() => undefined)
          .finally(() => {
            this.pendingSyncs.delete(p);
          });
        this.pendingSyncs.add(p);
      }
    }
    if (this.pendingPlanSyncTimers.size > 0) {
      const dates = [...this.pendingPlanSyncTimers.keys()];
      for (const d of dates) {
        const t = this.pendingPlanSyncTimers.get(d);
        if (t) clearTimeout(t);
        this.pendingPlanSyncTimers.delete(d);
        const p = this.syncDailyPlanExcel(d)
          .then(() => undefined)
          .catch(() => undefined)
          .finally(() => {
            this.pendingSyncs.delete(p);
          });
        this.pendingSyncs.add(p);
      }
    }
    while (this.pendingSyncs.size > 0) {
      await Promise.allSettled([...this.pendingSyncs]);
    }
  }

  async submitReportFromZalo(
    params: {
      reportDate: string;
      teamKey: WorkReportTeamKey;
      isSupplement?: boolean;
      doneItems: Array<{ content: string; completionPct: string | null; adjustmentNote: string | null }>;
      nextPlanItems: Array<{ content: string }>;
      submittedByEmployeeId: string;
      sourceMessageId: string;
    },
    ctx: ActorContext,
  ): Promise<{
    reportDate: string;
    teamKey: WorkReportTeamKey;
    doneCount: number;
    nextCount: number;
    deadlineTime: string;
    lateSeconds: number;
  }> {
    const nowDate = this.clock.now();
    const now = nowDate.toISOString();
    const settings = await this.getDeadlineSettings();
    let earliestDoneIso = now;

    await inAsyncTransaction(this.db, async () => {
      const report = await this.ensureReportRow(params.reportDate);
      // Idempotency: replace only rows belonging to the exact same Zalo message_id.
      // Supplemental reports (`baocaongaybs`) always have a distinct message_id so they append cleanly.
      await this.repo.deleteEntriesByReportTeamAndSource(
        report.id,
        params.teamKey,
        params.sourceMessageId,
      );

      const existing = (await this.repo.listEntries(report.id)).filter(
        (e) => e.teamKey === params.teamKey,
      );
      const existingDone = existing.filter((e) => e.entryType === 'DONE');
      if (existingDone.length > 0) {
        const sortedTimestamps = existingDone.map((e) => e.createdAt).sort();
        if (sortedTimestamps[0] && sortedTimestamps[0] < earliestDoneIso) {
          earliestDoneIso = sortedTimestamps[0];
        }
      }
      let nextDoneOrder = existingDone.length;
      let nextPlanOrder = existing.filter((e) => e.entryType === 'NEXT_PLAN').length;

      for (const item of params.doneItems) {
        nextDoneOrder += 1;
        const note = params.isSupplement
          ? item.adjustmentNote
            ? `Bổ sung • ${item.adjustmentNote}`
            : 'Bổ sung'
          : item.adjustmentNote;
        await this.repo.insertEntry({
          id: newId(),
          reportId: report.id,
          teamKey: params.teamKey,
          entryType: 'DONE',
          sortOrder: nextDoneOrder,
          content: item.content,
          adjustmentNote: note,
          completionPct: item.completionPct,
          submittedByEmployeeId: params.submittedByEmployeeId,
          sourceMessageId: params.sourceMessageId,
          createdAt: now,
          updatedAt: now,
        });
      }

      for (const item of params.nextPlanItems) {
        nextPlanOrder += 1;
        await this.repo.insertEntry({
          id: newId(),
          reportId: report.id,
          teamKey: params.teamKey,
          entryType: 'NEXT_PLAN',
          sortOrder: nextPlanOrder,
          content: item.content,
          adjustmentNote: null,
          completionPct: null,
          submittedByEmployeeId: params.submittedByEmployeeId,
          sourceMessageId: params.sourceMessageId,
          createdAt: now,
          updatedAt: now,
        });
      }

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_REPORT_UPDATED,
        { type: 'daily_work_report', id: report.id },
        {
          reportDate: params.reportDate,
          teamKey: params.teamKey,
          isSupplement: Boolean(params.isSupplement),
          doneCount: params.doneItems.length,
          nextCount: params.nextPlanItems.length,
        },
      );
    });

    this.scheduleDailyReportExcelSync(params.reportDate);

    const lateSeconds =
      settings.enabled && params.doneItems.length > 0
        ? computeLateSeconds(
            new Date(earliestDoneIso),
            params.reportDate,
            settings.deadlineTime,
            this.options.businessTimezone,
          )
        : 0;

    return {
      reportDate: params.reportDate,
      teamKey: params.teamKey,
      doneCount: params.doneItems.length,
      nextCount: params.nextPlanItems.length,
      deadlineTime: settings.deadlineTime,
      lateSeconds,
    };
  }

  async submitDailyPlanFromZalo(
    params: {
      planDate: string;
      defaultTeamKey: WorkReportTeamKey;
      isSupplement?: boolean;
      rows: Array<{
        employeeRef: string;
        task1: string | null;
        task2: string | null;
        task3: string | null;
        note: string | null;
      }>;
      submittedByEmployeeId: string;
      sourceMessageId: string;
    },
    ctx: ActorContext,
  ): Promise<{
    planDate: string;
    teamKey: WorkReportTeamKey;
    savedCount: number;
    recordedLines: string[];
    approvedLeaveSummary: string[];
    weeklyScheduleMismatchSummary?: string[];
    deadlineTime: string;
    lateSeconds: number;
  }> {
    const nowDate = this.clock.now();
    const baseMs = nowDate.getTime();
    const settings = await this.getDeadlineSettings();
    let earliestPlanIso = nowDate.toISOString();
    const recordedLines: string[] = [];
    const activeEmployees = await this.employees.listAll(true);
    const submitter = await this.employees.findById(params.submittedByEmployeeId);
    const empById = new Map(activeEmployees.map((e) => [e.id, e]));
    const isSupplement = Boolean(params.isSupplement);

    const mergeTaskSlots = (
      base: { task1: string | null; task2: string | null; task3: string | null; note: string | null },
      inc: { task1: string | null; task2: string | null; task3: string | null; note: string | null },
    ) => {
      const next = { ...base };
      const place = (preferred: 1 | 2 | 3, val: string | null) => {
        if (!val) return;
        const keys = (preferred === 1
          ? ['task1', 'task2', 'task3']
          : preferred === 2
            ? ['task2', 'task3']
            : ['task3']) as Array<'task1' | 'task2' | 'task3'>;
        for (const k of keys) {
          if (!next[k]) {
            next[k] = val;
            return;
          }
        }
        const fallbackKey = (`task${preferred}`) as 'task1' | 'task2' | 'task3';
        if (next[fallbackKey] !== val) {
          next[fallbackKey] = `${next[fallbackKey]} • ${val}`;
        }
      };
      place(1, inc.task1);
      place(2, inc.task2);
      place(3, inc.task3);
      if (inc.note) {
        next.note = next.note && next.note !== inc.note ? `${next.note} • ${inc.note}` : inc.note;
      }
      return next;
    };

    const touchedTeamKeys = new Set<WorkReportTeamKey>([params.defaultTeamKey]);
    let reportIdForSync = '';
    const earliestPlanByTeam = new Map<WorkReportTeamKey, string>();

    await inAsyncTransaction(this.db, async () => {
      const report = await this.ensureReportRow(params.planDate);
      reportIdForSync = report.id;
      const existingPlanItems = await this.repo.listPlanItems(report.id);
      for (const p of existingPlanItems) {
        const cur = earliestPlanByTeam.get(p.teamKey);
        if (!cur || p.createdAt < cur) {
          earliestPlanByTeam.set(p.teamKey, p.createdAt);
        }
      }
      const priorTeamItems = existingPlanItems.filter(
        (p) => p.teamKey === params.defaultTeamKey && p.sourceMessageId !== params.sourceMessageId,
      );
      if (priorTeamItems.length > 0) {
        const sortedTs = priorTeamItems.map((p) => p.createdAt).sort();
        if (sortedTs[0] && sortedTs[0] < earliestPlanIso) {
          earliestPlanIso = sortedTs[0];
        }
      }

      const hasGeneralItems = params.rows.some((r) => !r.employeeRef.trim());
      if (hasGeneralItems && !isSupplement) {
        await this.repo.deleteGeneralPlanItemsByReportAndTeam(report.id, params.defaultTeamKey);
      }

      let generalIdx = isSupplement
        ? existingPlanItems.filter((p) => p.teamKey === params.defaultTeamKey && !p.employeeId).length
        : 0;

      // Coalesce multiple rows for the same employee within this message so morning + afternoon tasks merge cleanly.
      type CoalescedEmpRow = {
        emp: Employee | null | undefined;
        displayName: string;
        teamKey: WorkReportTeamKey;
        task1: string | null;
        task2: string | null;
        task3: string | null;
        note: string | null;
        orderIdx: number;
      };
      const coalescedEmployees = new Map<string, CoalescedEmpRow>();
      const orderedEntries: Array<
        | { kind: 'GENERAL'; row: (typeof params.rows)[number]; orderIdx: number }
        | { kind: 'EMPLOYEE'; key: string }
      > = [];

      for (let idx = 0; idx < params.rows.length; idx += 1) {
        const row = params.rows[idx]!;
        const ref = row.employeeRef.trim();
        if (!ref) {
          orderedEntries.push({ kind: 'GENERAL', row, orderIdx: idx });
          continue;
        }

        let emp = await this.employees.findByCode(ref);
        if (!emp) {
          const resolved = resolveEmployeeName(ref, activeEmployees, {
            senderTeamName: WORK_REPORT_TEAM_LABELS[params.defaultTeamKey] ?? submitter?.teamName ?? null,
          });
          if (resolved.status === 'MATCHED') {
            emp = resolved.employee;
          }
        }
        const displayName = emp ? `${emp.employeeCode} - ${emp.fullName}` : ref;
        const inferredEmpTeam =
          inferTeamKeyFromText(emp?.teamName) ?? inferTeamKeyFromText(emp?.position);
        const bothInTeam3 =
          (params.defaultTeamKey === 'TO_BVTV' || params.defaultTeamKey === 'TO_PHUN_TUOI') &&
          (inferredEmpTeam === 'TO_BVTV' || inferredEmpTeam === 'TO_PHUN_TUOI');
        const teamKey = bothInTeam3
          ? params.defaultTeamKey
          : inferredEmpTeam ?? params.defaultTeamKey;
        touchedTeamKeys.add(teamKey);

        const dedupeKey = emp ? `id:${emp.id}` : `ref:${displayName.toLocaleLowerCase('vi-VN')}`;
        const existingGroup = coalescedEmployees.get(dedupeKey);
        if (existingGroup) {
          const merged = mergeTaskSlots(existingGroup, row);
          existingGroup.task1 = merged.task1;
          existingGroup.task2 = merged.task2;
          existingGroup.task3 = merged.task3;
          existingGroup.note = merged.note;
        } else {
          coalescedEmployees.set(dedupeKey, {
            emp,
            displayName,
            teamKey,
            task1: row.task1,
            task2: row.task2,
            task3: row.task3,
            note: row.note,
            orderIdx: idx,
          });
          orderedEntries.push({ kind: 'EMPLOYEE', key: dedupeKey });
        }
      }

      for (const entry of orderedEntries) {
        if (entry.kind === 'GENERAL') {
          const row = entry.row;
          const ts = new Date(baseMs + entry.orderIdx).toISOString();
          generalIdx += 1;
          const displayName = `Đầu việc #${generalIdx}`;
          await this.repo.insertPlanItem({
            id: newId(),
            reportId: report.id,
            planDate: params.planDate,
            teamKey: params.defaultTeamKey,
            employeeId: null,
            employeeDisplayName: displayName,
            shiftTime: 'Kế hoạch ngày',
            task1: row.task1,
            task1Pct: null,
            task2: row.task2,
            task2Pct: null,
            task3: row.task3,
            task3Pct: null,
            note: row.note,
            submittedByEmployeeId: params.submittedByEmployeeId,
            sourceMessageId: params.sourceMessageId,
            createdAt: ts,
            updatedAt: ts,
          });
          const summary = [row.task1, row.task2, row.task3].filter(Boolean).join(' | ');
          if (summary) {
            recordedLines.push(`${recordedLines.length + 1}. ${summary}`);
          }
          continue;
        }

        const item = coalescedEmployees.get(entry.key)!;
        const ts = new Date(baseMs + item.orderIdx).toISOString();

        if (isSupplement) {
          const existingItem = existingPlanItems.find((p) => {
            if (item.emp && p.employeeId === item.emp.id) return true;
            if (p.employeeDisplayName.trim().toLowerCase() === item.displayName.trim().toLowerCase()) {
              return true;
            }
            if (
              item.emp &&
              p.employeeDisplayName.trim().toLowerCase() === item.emp.fullName.trim().toLowerCase()
            ) {
              return true;
            }
            return false;
          });
          if (existingItem) {
            const merged = mergeTaskSlots(
              {
                task1: existingItem.task1,
                task2: existingItem.task2,
                task3: existingItem.task3,
                note: existingItem.note,
              },
              item,
            );
            await this.repo.updatePlanItem({
              id: existingItem.id,
              teamKey: item.teamKey,
              employeeDisplayName: item.displayName,
              shiftTime: existingItem.shiftTime,
              task1: merged.task1,
              task1Pct: existingItem.task1Pct,
              task2: merged.task2,
              task2Pct: existingItem.task2Pct,
              task3: merged.task3,
              task3Pct: existingItem.task3Pct,
              note: merged.note,
              updatedAt: ts,
            });
            const taskSummary = [merged.task1, merged.task2, merged.task3].filter(Boolean).join(' | ');
            recordedLines.push(`${recordedLines.length + 1}. ${item.displayName}: ${taskSummary}`);
            continue;
          }
        } else {
          await this.repo.deletePlanItemsByReportAndEmployeeName(report.id, item.displayName);
          if (item.emp) {
            await this.repo.deletePlanItemsByReportAndEmployeeName(report.id, item.emp.fullName);
          }
        }

        const preservedCreatedAt =
          !isSupplement && earliestPlanByTeam.has(item.teamKey) && earliestPlanByTeam.get(item.teamKey)! < ts
            ? earliestPlanByTeam.get(item.teamKey)!
            : ts;

        await this.repo.insertPlanItem({
          id: newId(),
          reportId: report.id,
          planDate: params.planDate,
          teamKey: item.teamKey,
          employeeId: item.emp?.id ?? null,
          employeeDisplayName: item.displayName,
          shiftTime: '4h30–9h30 và 14h30–17h30',
          task1: item.task1,
          task1Pct: null,
          task2: item.task2,
          task2Pct: null,
          task3: item.task3,
          task3Pct: null,
          note: item.note,
          submittedByEmployeeId: params.submittedByEmployeeId,
          sourceMessageId: params.sourceMessageId,
          createdAt: preservedCreatedAt,
          updatedAt: ts,
        });

        const taskSummary = [item.task1, item.task2, item.task3].filter(Boolean).join(' | ');
        recordedLines.push(`${recordedLines.length + 1}. ${item.displayName}: ${taskSummary}`);
      }

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_PLAN_UPDATED,
        { type: 'daily_work_report', id: report.id },
        {
          planDate: params.planDate,
          teamKey: params.defaultTeamKey,
          isSupplement,
          savedCount: orderedEntries.length,
        },
      );
    });

    this.scheduleDailyPlanExcelSync(params.planDate);

    // Sync unique task lines into `prevDate`'s right column (`NEXT_PLAN`) so Báo cáo ngày D
    // shows clean team-level tasks (without repeating employee names or duplicating 3 identical slots),
    // while the Daily Plan sheet keeps the full per-employee breakdown.
    const prevDate = addDaysIso(params.planDate, -1);
    const savedPlanItems = await this.repo.listPlanItems(reportIdForSync);
    await inAsyncTransaction(this.db, async () => {
      const prevReport = await this.ensureReportRow(prevDate);
      for (const tKey of touchedTeamKeys) {
        const syncSourceId = `plan-sync:${tKey}`;
        const prevTeamNextEntries = (await this.repo.listEntries(prevReport.id)).filter(
          (e) => e.teamKey === tKey && e.entryType === 'NEXT_PLAN',
        );
        const earliestPrevNextIso = prevTeamNextEntries
          .map((e) => e.createdAt)
          .sort()[0];
        await this.repo.deleteEntriesByReportTeamAndSource(prevReport.id, tKey, syncSourceId);
        const existingNextCount = (await this.repo.listEntries(prevReport.id)).filter(
          (e) => e.teamKey === tKey && e.entryType === 'NEXT_PLAN',
        ).length;
        const nowIso = this.clock.now().toISOString();
        const preservedSyncCreatedAt =
          [earliestPrevNextIso, earliestPlanByTeam.get(tKey), nowIso]
            .filter((v): v is string => Boolean(v))
            .sort()[0] ?? nowIso;
        const teamPlanItems = savedPlanItems.filter((p) => p.teamKey === tKey);

        const uniqueTasks: string[] = [];
        const seenTaskKeys = new Set<string>();
        for (const pItem of teamPlanItems) {
          for (const rawTask of [pItem.task1, pItem.task2, pItem.task3]) {
            const trimmedTask = (rawTask ?? '').trim();
            if (!trimmedTask) continue;
            const normKey = normalizeSearchKey(trimmedTask);
            if (!normKey || seenTaskKeys.has(normKey)) continue;
            seenTaskKeys.add(normKey);
            uniqueTasks.push(trimmedTask);
          }
        }

        for (let idx = 0; idx < uniqueTasks.length; idx += 1) {
          const taskLine = uniqueTasks[idx]!;
          await this.repo.insertEntry({
            id: newId(),
            reportId: prevReport.id,
            teamKey: tKey,
            entryType: 'NEXT_PLAN',
            sortOrder: existingNextCount + idx + 1,
            content: taskLine,
            adjustmentNote: null,
            completionPct: null,
            submittedByEmployeeId: params.submittedByEmployeeId,
            sourceMessageId: syncSourceId,
            createdAt: preservedSyncCreatedAt,
            updatedAt: nowIso,
          });
        }
      }
    });
    this.scheduleDailyReportExcelSync(prevDate);

    const planTeamMap = await this.getPlanTeamMap(activeEmployees);
    const assignedWorkingEmpIds = new Set<string>();
    for (const pItem of savedPlanItems) {
      if (pItem.employeeId && planItemHasActualWork(pItem)) {
        assignedWorkingEmpIds.add(pItem.employeeId);
      }
    }

    const approvedLeaveSummary: string[] = [];
    const weeklyScheduleMismatchSummary: string[] = [];
    for (const l of await this.getApprovedLeavesForDate(params.planDate)) {
      if (isIgnoredEmployeeCode(l.employeeCode)) continue;
      const emp = empById.get(l.request.employeeId);
      const lTeam = emp
        ? resolveEmployeeReportTeamKey(emp, planTeamMap)
        : inferTeamKeyFromText(l.teamName);
      if (lTeam !== params.defaultTeamKey) continue;

      const label = `${l.employeeCode} - ${l.fullName}`;
      if (isScheduleDefaultWeeklyLeave(l) && assignedWorkingEmpIds.has(l.request.employeeId)) {
        weeklyScheduleMismatchSummary.push(label);
        continue;
      }
      approvedLeaveSummary.push(label);
    }

    const dueDateIso = addDaysIso(params.planDate, -1);
    const lateSeconds = settings.enabled
      ? computeLateSeconds(
          new Date(earliestPlanIso),
          dueDateIso,
          settings.deadlineTime,
          this.options.businessTimezone,
        )
      : 0;

    return {
      planDate: params.planDate,
      teamKey: params.defaultTeamKey,
      savedCount: recordedLines.length,
      recordedLines,
      approvedLeaveSummary,
      weeklyScheduleMismatchSummary,
      deadlineTime: settings.deadlineTime,
      lateSeconds,
    };
  }

  async getDeadlineSettings(): Promise<WorkReportDeadlineSettingsDto> {
    const enabledRaw = await this.repo.getSetting('work_report_deadline_enabled');
    const timeRaw = await this.repo.getSetting('work_report_deadline_time');
    const enabled = enabledRaw === null ? true : enabledRaw !== 'false';
    const deadlineTime =
      timeRaw && DEADLINE_TIME_RE.test(timeRaw.trim())
        ? timeRaw.trim()
        : DEFAULT_WORK_REPORT_DEADLINE_TIME;
    return { enabled, deadlineTime };
  }

  async updateDeadlineSettings(
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<WorkReportDeadlineSettingsDto> {
    const input = parseOrThrow(deadlineSettingsUpdateSchema, rawInput);
    const current = await this.getDeadlineSettings();
    const nextEnabled = input.enabled ?? current.enabled;
    const nextTime = input.deadlineTime;
    const now = this.clock.now().toISOString();

    await inAsyncTransaction(this.db, async () => {
      await this.repo.setSetting(
        'work_report_deadline_enabled',
        nextEnabled ? 'true' : 'false',
        ctx.adminId,
        now,
      );
      await this.repo.setSetting('work_report_deadline_time', nextTime, ctx.adminId, now);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_REPORT_DEADLINE_SETTINGS_UPDATED,
        { type: 'app_setting', id: 'work_report_deadline' },
        { enabled: nextEnabled, deadlineTime: nextTime },
      );
    });

    return { enabled: nextEnabled, deadlineTime: nextTime };
  }

  async getTeamSubmissionStatuses(
    dateIso: string,
    preloaded?: {
      settings?: WorkReportDeadlineSettingsDto;
      entries?: DailyWorkReportEntry[];
      nextPlanItems?: DailyWorkPlanItem[];
    },
  ): Promise<TeamSubmissionStatusDto[]> {
    const settings = preloaded?.settings ?? (await this.getDeadlineSettings());
    let entries = preloaded?.entries;
    if (!entries) {
      const report = await this.repo.findReportByDate(dateIso);
      entries = report ? await this.repo.listEntries(report.id) : [];
    }

    let nextPlanItems = preloaded?.nextPlanItems;
    if (!nextPlanItems) {
      const nextDate = addDaysIso(dateIso, 1);
      const nextReport = await this.repo.findReportByDate(nextDate);
      nextPlanItems = nextReport ? await this.repo.listPlanItems(nextReport.id) : [];
    }

    return WORK_REPORT_TEAM_KEYS.map((teamKey) => {
      const doneTimestamps = entries
        .filter((e) => e.teamKey === teamKey && e.entryType === 'DONE')
        .map((e) => e.createdAt)
        .sort();
      const reportSubmittedAt = doneTimestamps[0] ?? null;
      const reportLateSeconds =
        settings.enabled && reportSubmittedAt
          ? computeLateSeconds(
              new Date(reportSubmittedAt),
              dateIso,
              settings.deadlineTime,
              this.options.businessTimezone,
            )
          : 0;

      const planTimestamps = [
        ...nextPlanItems.filter((p) => p.teamKey === teamKey).map((p) => p.createdAt),
        ...entries
          .filter((e) => e.teamKey === teamKey && e.entryType === 'NEXT_PLAN')
          .map((e) => e.createdAt),
      ].sort();
      const planSubmittedAt = planTimestamps[0] ?? null;
      const planLateSeconds =
        settings.enabled && planSubmittedAt
          ? computeLateSeconds(
              new Date(planSubmittedAt),
              dateIso,
              settings.deadlineTime,
              this.options.businessTimezone,
            )
          : 0;

      return {
        teamKey,
        teamLabel: WORK_REPORT_TEAM_LABELS[teamKey],
        hasReport: Boolean(reportSubmittedAt),
        reportSubmittedAt,
        reportLateSeconds,
        hasPlan: Boolean(planSubmittedAt),
        planSubmittedAt,
        planLateSeconds,
        isComplete: Boolean(reportSubmittedAt && planSubmittedAt),
      };
    });
  }

  private mapApprovedLeaveForView(l: ApprovedLeaveForPlan) {
    return {
      id: l.request.id,
      isScheduleDefault: l.request.id.startsWith('schedule-nt-'),
      employeeId: l.request.employeeId,
      employeeCode: l.employeeCode,
      fullName: l.fullName,
      teamName: l.teamName,
      leaveType: l.request.leaveType,
      session: l.request.session,
      compHours: l.request.compHours,
    };
  }

  async getDailyView(rawDate?: string) {
    const reportDate = rawDate
      ? parseOrThrow(isoDateSchema, rawDate)
      : todayIn(this.options.businessTimezone, this.clock.now());
    const nextDate = addDaysIso(reportDate, 1);

    const [
      report,
      nextReport,
      allEmployeesRes,
      activePlanTpl,
      deadlineSettings,
      templates,
      alerts,
    ] = await Promise.all([
      this.repo.findReportByDate(reportDate),
      this.repo.findReportByDate(nextDate),
      this.employees.search({ limit: 5000, offset: 0 }),
      this.repo.findActiveTemplate('DAILY_PLAN'),
      this.getDeadlineSettings(),
      this.repo.listTemplates(),
      this.repo.listDeadlineAlertsForDate(reportDate),
    ]);
    const allEmployees = allEmployeesRes.items;

    const [entries, planItems, nextPlanItems, planTplPath, rawApprovedLeaves, rawNextApprovedLeaves] =
      await Promise.all([
        report ? this.repo.listEntries(report.id) : Promise.resolve([]),
        report ? this.repo.listPlanItems(report.id) : Promise.resolve([]),
        nextReport ? this.repo.listPlanItems(nextReport.id) : Promise.resolve([]),
        this.resolveTemplateFilePath(activePlanTpl?.filePath),
        this.getApprovedLeavesForDate(reportDate, { allEmployees }),
        this.getApprovedLeavesForDate(nextDate, { allEmployees }),
      ]);

    const planLayout = await this.getCachedDailyPlanLayout(planTplPath, allEmployees);
    const planTeamMap = this.buildPlanTeamMapFromLayout(planLayout);

    const [headcounts, nextDateHeadcounts, teamStatuses] = await Promise.all([
      this.computeTeamHeadcounts(reportDate, planTeamMap, {
        allEmployees,
        approvedLeaves: rawApprovedLeaves,
      }),
      this.computeTeamHeadcounts(nextDate, planTeamMap, {
        allEmployees,
        approvedLeaves: rawNextApprovedLeaves,
      }),
      this.getTeamSubmissionStatuses(reportDate, {
        settings: deadlineSettings,
        entries,
        nextPlanItems,
      }),
    ]);

    const approvedLeaves = rawApprovedLeaves.map((l) => this.mapApprovedLeaveForView(l));
    const nextApprovedLeaves = rawNextApprovedLeaves.map((l) => this.mapApprovedLeaveForView(l));
    const latestAlert = alerts[0] ?? null;

    return {
      date: reportDate,
      nextDate,
      report,
      entries,
      planItems,
      headcounts,
      nextDateHeadcounts,
      approvedLeaves,
      nextDayPlan: {
        date: nextDate,
        report: nextReport,
        planItems: nextPlanItems,
        approvedLeaves: nextApprovedLeaves,
        layout: planLayout,
      },
      templates,
      deadlineSettings,
      teamStatuses,
      deadlineAlert: latestAlert
        ? {
            alertDate: latestAlert.alert_date,
            deadlineTime: latestAlert.deadline_time,
            sentGroupCount: latestAlert.sent_group_count,
            sentAt: latestAlert.sent_at,
          }
        : null,
    };
  }

  async createEntry(rawInput: unknown, ctx: ActorContext): Promise<DailyWorkReportEntry> {
    const input = parseOrThrow(entryCreateSchema, rawInput);
    const now = this.clock.now().toISOString();

    const created = await inAsyncTransaction(this.db, async () => {
      const report = await this.ensureReportRow(input.reportDate);
      const existingCount = (await this.repo.listEntries(report.id)).filter(
        (e) => e.teamKey === input.teamKey && e.entryType === input.entryType,
      ).length;

      const entry: DailyWorkReportEntry = {
        id: newId(),
        reportId: report.id,
        teamKey: input.teamKey,
        entryType: input.entryType,
        sortOrder: existingCount + 1,
        content: input.content,
        adjustmentNote: input.adjustmentNote ?? null,
        completionPct: input.completionPct ?? null,
        submittedByEmployeeId: null,
        sourceMessageId: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.repo.insertEntry(entry);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_REPORT_UPDATED,
        { type: 'daily_work_report_entry', id: entry.id },
        { reportDate: input.reportDate, teamKey: input.teamKey, action: 'CREATE' },
      );
      return entry;
    });

    this.scheduleDailyReportExcelSync(input.reportDate);
    return created;
  }

  async updateEntry(id: string, rawInput: unknown, ctx: ActorContext): Promise<DailyWorkReportEntry> {
    const input = parseOrThrow(entryUpdateSchema, rawInput);
    const { updated, reportDate } = await inAsyncTransaction(this.db, async () => {
      const current = await this.repo.findEntryById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy dòng báo cáo.', 'WORK_REPORT_ENTRY_NOT_FOUND');
      }
      const report = (await this.repo.findReportById(current.reportId))!;
      const now = this.clock.now().toISOString();
      await this.repo.updateEntry({
        id,
        teamKey: input.teamKey ?? current.teamKey,
        entryType: input.entryType ?? current.entryType,
        content: input.content ?? current.content,
        adjustmentNote:
          input.adjustmentNote === undefined ? current.adjustmentNote : input.adjustmentNote,
        completionPct:
          input.completionPct === undefined ? current.completionPct : input.completionPct,
        updatedAt: now,
      });
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_REPORT_UPDATED,
        { type: 'daily_work_report_entry', id },
        { reportDate: report.reportDate, action: 'UPDATE' },
      );
      return { updated: (await this.repo.findEntryById(id))!, reportDate: report.reportDate };
    });

    this.scheduleDailyReportExcelSync(reportDate);
    return updated;
  }

  async deleteEntry(id: string, ctx: ActorContext): Promise<void> {
    const reportDate = await inAsyncTransaction(this.db, async () => {
      const current = await this.repo.findEntryById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy dòng báo cáo.', 'WORK_REPORT_ENTRY_NOT_FOUND');
      }
      const report = (await this.repo.findReportById(current.reportId))!;
      await this.repo.deleteEntry(id);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_REPORT_UPDATED,
        { type: 'daily_work_report_entry', id },
        { reportDate: report.reportDate, action: 'DELETE' },
      );
      return report.reportDate;
    });

    this.scheduleDailyReportExcelSync(reportDate);
  }

  async createPlanItem(rawInput: unknown, ctx: ActorContext): Promise<DailyWorkPlanItem> {
    const input = parseOrThrow(planItemCreateSchema, rawInput);
    const now = this.clock.now().toISOString();

    const created = await inAsyncTransaction(this.db, async () => {
      const report = await this.ensureReportRow(input.planDate);
      const emp = input.employeeCode ? await this.employees.findByCode(input.employeeCode) : null;
      const item: DailyWorkPlanItem = {
        id: newId(),
        reportId: report.id,
        planDate: input.planDate,
        teamKey: input.teamKey,
        employeeId: emp?.id ?? null,
        employeeDisplayName: input.employeeDisplayName,
        shiftTime: input.shiftTime ?? '4h30–9h30 và 14h30–17h30',
        task1: input.task1 ?? null,
        task1Pct: input.task1Pct ?? null,
        task2: input.task2 ?? null,
        task2Pct: input.task2Pct ?? null,
        task3: input.task3 ?? null,
        task3Pct: input.task3Pct ?? null,
        note: input.note ?? null,
        submittedByEmployeeId: null,
        sourceMessageId: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.repo.insertPlanItem(item);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_PLAN_UPDATED,
        { type: 'daily_work_plan_item', id: item.id },
        { planDate: input.planDate, action: 'CREATE' },
      );
      return item;
    });

    this.scheduleDailyPlanExcelSync(input.planDate);
    return created;
  }

  async updatePlanItem(id: string, rawInput: unknown, ctx: ActorContext): Promise<DailyWorkPlanItem> {
    const input = parseOrThrow(planItemUpdateSchema, rawInput);
    const updated = await inAsyncTransaction(this.db, async () => {
      const current = await this.repo.findPlanItemById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy dòng kế hoạch.', 'WORK_PLAN_ITEM_NOT_FOUND');
      }
      const now = this.clock.now().toISOString();
      await this.repo.updatePlanItem({
        id,
        teamKey: input.teamKey ?? current.teamKey,
        employeeDisplayName: input.employeeDisplayName ?? current.employeeDisplayName,
        shiftTime: input.shiftTime === undefined ? current.shiftTime : input.shiftTime,
        task1: input.task1 === undefined ? current.task1 : input.task1,
        task1Pct: input.task1Pct === undefined ? current.task1Pct : input.task1Pct,
        task2: input.task2 === undefined ? current.task2 : input.task2,
        task2Pct: input.task2Pct === undefined ? current.task2Pct : input.task2Pct,
        task3: input.task3 === undefined ? current.task3 : input.task3,
        task3Pct: input.task3Pct === undefined ? current.task3Pct : input.task3Pct,
        note: input.note === undefined ? current.note : input.note,
        updatedAt: now,
      });
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_PLAN_UPDATED,
        { type: 'daily_work_plan_item', id },
        { planDate: current.planDate, action: 'UPDATE' },
      );
      return (await this.repo.findPlanItemById(id))!;
    });

    this.scheduleDailyPlanExcelSync(updated.planDate);
    return updated;
  }

  async deletePlanItem(id: string, ctx: ActorContext): Promise<void> {
    const planDate = await inAsyncTransaction(this.db, async () => {
      const current = await this.repo.findPlanItemById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy dòng kế hoạch.', 'WORK_PLAN_ITEM_NOT_FOUND');
      }
      await this.repo.deletePlanItem(id);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_PLAN_UPDATED,
        { type: 'daily_work_plan_item', id },
        { planDate: current.planDate, action: 'DELETE' },
      );
      return current.planDate;
    });

    this.scheduleDailyPlanExcelSync(planDate);
  }

  async getDownloadFile(dateRaw: string, kind: WorkReportTemplateKind): Promise<{
    fileName: string;
    buffer: Buffer;
  }> {
    const dateIso = parseOrThrow(isoDateSchema, dateRaw);
    const filePath =
      kind === 'DAILY_REPORT'
        ? await this.syncDailyReportExcel(dateIso)
        : await this.syncDailyPlanExcel(dateIso);
    const buffer = fs.readFileSync(filePath);
    const fileName =
      kind === 'DAILY_REPORT'
        ? `BC_cong_viec_ngay_${dateIso}.xlsx`
        : `KeHoach_cong_viec_ngay_${dateIso}.xlsx`;
    return { fileName, buffer };
  }
}
