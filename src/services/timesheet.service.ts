import fs from 'node:fs';
import path from 'node:path';
import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import { todayIn } from '../domain/calendar.js';
import type { TimesheetTemplate } from '../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_TYPE_LABELS,
  formatLeaveExcelSymbol,
  type LeaveSession,
  type LeaveType,
} from '../domain/leave.js';
import {
  deriveTimesheetCellFromEvaluation,
  evaluateShift,
} from '../domain/shift-formula.js';
import type { ShiftRuleService } from './shift-rule.service.js';
import type { HrmLockService } from './hrm-lock.service.js';
import type {
  LockEventPayload,
  TimesheetCellEventPayload,
} from '../integrations/hrm-sync/hrm-sync.types.js';
import {
  computeEmployeeTimesheetTotals,
  computeTimesheetCell,
  evaluateManualTimesheetSymbol,
  type TimesheetRowSummary,
} from '../domain/timesheet.js';
import type { BackupService } from '../integrations/backup/backup.service.js';
import {
  isSupabaseStorageRef,
  XLSX_CONTENT_TYPE,
  type FileStorageAdapter,
} from '../integrations/storage/file-storage.adapter.js';
import {
  listTimesheetPeriodKeysForRange,
  resolveTimesheetPeriod,
  type TimesheetPeriodRange,
} from '../integrations/timesheets/timesheet.calendar.js';
import {
  buildTimesheetExcelCopy,
  isNewEmployeePlaceholder,
  normalizeEmployeeCodeKey,
  normalizeEmployeeNameKey,
  parseTimesheetTemplate,
  type ParsedTimesheetTemplate,
  type TimesheetExcelRowInput,
} from '../integrations/timesheets/timesheet.excel.js';
import {
  getWorkScheduleWeekRangeForDate,
  listWeekKeysInRange,
  parseIsoWeekKeyToRange,
} from '../integrations/work-schedules/work-schedule.calendar.js';
import {
  buildLeaveOverridesMap,
  getEffectiveBaseShiftsForWeek,
  mergeEmployeesIntoWorkSchedule,
  type ApprovedLeaveWithEmployee,
  type DepartmentEmployeeWithDeleted,
  type ParsedWorkScheduleTemplate,
} from '../integrations/work-schedules/work-schedule.excel.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { LeaveRequestRepository } from '../repositories/leave-request.repository.js';
import type { OvertimeRepository } from '../repositories/overtime.repository.js';
import type { TimesheetRepository } from '../repositories/timesheet.repository.js';
import type { WorkScheduleRepository } from '../repositories/work-schedule.repository.js';
import type { Clock } from '../shared/clock.js';
import { ForbiddenError, LockedError, NotFoundError, ValidationError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { createLogger } from '../shared/logger.js';
import { resolveExistingStoragePath } from '../shared/storage-paths.js';
import { stripVietnameseDiacritics } from '../shared/text.js';
import { AUDIT_ACTIONS, SYSTEM_ACTOR, type ActorContext, type AuditService } from './audit.service.js';

const timesheetLogger = createLogger(process.env.LOG_LEVEL ?? 'info');
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

function sanitizePathSegment(value: string): string {
  const cleaned = stripVietnameseDiacritics(value)
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'DEPT';
}

function isDefaultWeeklyOffCell(raw: string): boolean {
  const norm = stripVietnameseDiacritics(raw).replace(/\s+/g, ' ').trim().toUpperCase();
  return norm === 'NT' || norm === 'OFF' || norm === 'NGHI TUAN';
}

function mapWorkScheduleCodeToTimesheetCell(
  rawShiftCode: string,
  otHours: number,
) {
  const clean = rawShiftCode.trim();
  const up = clean.toUpperCase().replace(/\s+/g, '');
  const otTag = otHours > 0 ? `+${Math.round(otHours * 100) / 100}` : '';
  const withOt = (base: string) => (otTag ? `${base} ${otTag}` : base);

  if (up === 'L' || up === 'NL') {
    return { symbol: withOt('L'), sourceCode: 'NL', workValue: 0, leaveValue: 0, holidayValue: 1 };
  }
  if (up === '1/2L' || up === '1/2NL' || up === '1/2L-C') {
    return { symbol: withOt('1/2L'), sourceCode: up, workValue: 0.5, leaveValue: 0, holidayValue: 0.5 };
  }
  if (up === 'NP' || up === 'P') {
    return { symbol: withOt('P'), sourceCode: 'NP', workValue: 0, leaveValue: 1, holidayValue: 0 };
  }
  if (up === '1/2NP' || up === '1/2P' || up === 'P1/2') {
    return { symbol: withOt('1/2P'), sourceCode: '1/2NP', workValue: 0.5, leaveValue: 0.5, holidayValue: 0 };
  }
  if (up === 'NT' || up === '1/2NT') {
    return { symbol: withOt('O'), sourceCode: up, workValue: 0, leaveValue: 0, holidayValue: 0 };
  }
  if (up === 'OL' || up === 'NKL' || up === 'BH' || up === 'NBH' || up === 'TS' || up === 'NTS' || up === 'NỐ' || up === 'NO' || up === 'NCỐ' || up === 'NCO') {
    return { symbol: withOt('O'), sourceCode: clean.toUpperCase(), workValue: 0, leaveValue: 0, holidayValue: 0 };
  }
  if (up === '1/2OL' || up === '1/2NKL') {
    return { symbol: withOt('1/2'), sourceCode: up, workValue: 0.5, leaveValue: 0, holidayValue: 0 };
  }
  if (up === 'BL' || up === 'NBL') {
    return { symbol: 'BL', sourceCode: 'NBL', workValue: 0, leaveValue: 0, holidayValue: 1 };
  }
  if (up === '1/2BL' || up === '1/2NBL') {
    return { symbol: '1/2BL', sourceCode: '1/2 NBL', workValue: 0.5, leaveValue: 0, holidayValue: 0.5 };
  }
  if (up === 'BT' || up === 'NBT') {
    return { symbol: 'BT', sourceCode: 'NBT', workValue: 0, leaveValue: 0, holidayValue: 0 };
  }
  if (up === 'NB' || up === 'NBG') {
    return { symbol: 'NBG', sourceCode: 'NBG', workValue: 1, leaveValue: 0, holidayValue: 0 };
  }
  if (up === 'NCD' || up === 'CĐ' || up === 'CD') {
    return { symbol: 'NCD', sourceCode: 'NCD', workValue: 0, leaveValue: 1, holidayValue: 0 };
  }
  if (up === '1/2NCD' || up === '1/2CĐ' || up === '1/2CD') {
    return { symbol: '1/2NCD', sourceCode: '1/2 NCD', workValue: 0.5, leaveValue: 0.5, holidayValue: 0 };
  }
  const nbMatch = /^NB[-\s]?(\d+(?:\.\d+)?)$/.exec(up);
  if (nbMatch) {
    const hrs = Number(nbMatch[1]);
    const compTag = `-${Number.isInteger(hrs) ? hrs : hrs}`;
    return { symbol: otTag ? `${compTag} ${otTag}` : compTag, sourceCode: `NB-${hrs}`, workValue: 1, leaveValue: 0, holidayValue: 0 };
  }
  if (up === '1/2A' || up === '1/2HC' || up === '1/2B' || up === '1/2') {
    return { symbol: withOt('1/2'), sourceCode: clean.toUpperCase(), workValue: 0.5, leaveValue: 0, holidayValue: 0 };
  }
  return { symbol: otTag || '+', sourceCode: clean.toUpperCase(), workValue: 1, leaveValue: 0, holidayValue: 0 };
}

export interface TimesheetTemplateSummary {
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

export interface TimesheetDayCellView {
  date: string;
  value: string;
  sourceCode: string | null;
  workValue: number;
  leaveValue: number;
  holidayValue: number;
  isPastOrToday: boolean;
  isManualOverride: boolean;
  overrideNote: string | null;
  scheduleCode?: string | null;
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
    compHours: number | null;
    symbol: string;
    reason: string | null;
  }>;
}

export type { TimesheetRowSummary };

export interface TimesheetCompanySummary {
  totalEmployees: number;
  matchCount: number;
  mismatchCount: number;
  underCount: number;
  overCount: number;
  totalActualWorkDays: number;
  totalPaidLeaveDays: number;
  totalOvertimeHours: number;
  totalCompLeaveHours: number;
}

export interface TimesheetRowView {
  rowNumber: number | null;
  stt: number;
  employeeId: string | null;
  fullName: string;
  position: string;
  teamName: string | null;
  employeeCode: string;
  hasManualOverride: boolean;
  cells: TimesheetDayCellView[];
  summary: TimesheetRowSummary;
}

export interface TimesheetPeriodViewResponse {
  hasTemplate: boolean;
  department: string;
  today: string;
  period: TimesheetPeriodRange;
  template: TimesheetTemplateSummary | null;
  companySummary: TimesheetCompanySummary;
  rows: TimesheetRowView[];
  lastSyncedAt: string | null;
  lock?: {
    isLocked: boolean;
    note: string | null;
    updatedAt: string | null;
    updatedBy: string | null;
  };
}

export class TimesheetService {
  private readonly pendingSyncs = new Set<Promise<void>>();
  private readonly parsedTemplateCache = new Map<string, ParsedTimesheetTemplate>();
  private readonly parsedScheduleCache = new Map<string, ParsedWorkScheduleTemplate>();
  private onTimesheetCellsChangedHook:
    | ((items: TimesheetCellEventPayload[]) => Promise<void> | void)
    | null = null;
  private onPeriodLockChangedHook: ((payload: LockEventPayload) => Promise<void> | void) | null = null;

  setOnTimesheetCellsChangedHook(
    hook: ((items: TimesheetCellEventPayload[]) => Promise<void> | void) | null,
  ): void {
    this.onTimesheetCellsChangedHook = hook;
  }

  setOnPeriodLockChangedHook(
    hook: ((payload: LockEventPayload) => Promise<void> | void) | null,
  ): void {
    this.onPeriodLockChangedHook = hook;
  }

  private getParsedTimesheetTemplate(tpl: TimesheetTemplate): ParsedTimesheetTemplate {
    const key = `${tpl.id}:${tpl.updatedAt}`;
    const cached = this.parsedTemplateCache.get(key);
    if (cached) return cached;
    const parsed = JSON.parse(tpl.parsedLayoutJson) as ParsedTimesheetTemplate;
    if (this.parsedTemplateCache.size > 20) this.parsedTemplateCache.clear();
    this.parsedTemplateCache.set(key, parsed);
    return parsed;
  }

  private getParsedWorkScheduleTemplate(wsTpl: { id: string; updatedAt: string; parsedGridJson: string }): ParsedWorkScheduleTemplate {
    const key = `${wsTpl.id}:${wsTpl.updatedAt}`;
    const cached = this.parsedScheduleCache.get(key);
    if (cached) return cached;
    const parsed = JSON.parse(wsTpl.parsedGridJson) as ParsedWorkScheduleTemplate;
    if (this.parsedScheduleCache.size > 20) this.parsedScheduleCache.clear();
    this.parsedScheduleCache.set(key, parsed);
    return parsed;
  }

  constructor(
    private readonly db: AsyncDb,
    private readonly timesheets: TimesheetRepository,
    private readonly employees: EmployeeRepository,
    private readonly leaveRequests: LeaveRequestRepository,
    private readonly overtimeRepo: OvertimeRepository,
    private readonly workSchedules: WorkScheduleRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: {
      storageDir: string;
      businessTimezone: string;
    },
    private readonly backupService?: BackupService,
    private readonly templateStorage?: FileStorageAdapter,
    private readonly shiftRules?: ShiftRuleService,
    private readonly hrmLocks?: HrmLockService,
  ) {}

  resolvePeriod(params?: { periodKey?: string; year?: number; month?: number }): TimesheetPeriodRange {
    const today = todayIn(this.options.businessTimezone, this.clock.now());
    return resolveTimesheetPeriod({
      periodKey: params?.periodKey,
      year: params?.year,
      month: params?.month,
      referenceDate: today,
    });
  }

  private summarizeTemplate(tpl: TimesheetTemplate): TimesheetTemplateSummary {
    const parsed = JSON.parse(tpl.parsedLayoutJson) as ParsedTimesheetTemplate;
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

  private async resolveTemplateFilePath(tpl: TimesheetTemplate): Promise<string | null> {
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

  async uploadTemplate(
    params: {
      department: string;
      name?: string;
      fileName: string;
      contentBase64: string;
    },
    ctx: ActorContext,
  ): Promise<TimesheetTemplateSummary> {
    const department = params.department.trim();
    if (!department) {
      throw new ValidationError('Phòng ban là bắt buộc khi tải mẫu bảng chấm công.');
    }
    const base64Clean = params.contentBase64.includes(',')
      ? params.contentBase64.split(',').pop()!.trim()
      : params.contentBase64.trim();
    const fileBuffer = Buffer.from(base64Clean, 'base64');
    if (fileBuffer.length === 0) {
      throw new ValidationError('Nội dung file Excel rỗng.');
    }
    if (fileBuffer.length > MAX_UPLOAD_BYTES) {
      throw new ValidationError('Kích thước file Excel vượt quá giới hạn 10MB.');
    }

    const parsed = await parseTimesheetTemplate(fileBuffer);
    const id = newId();
    const safeDept = sanitizePathSegment(department);
    const storageKey = `timesheets/templates/${safeDept}/${id}.xlsx`;
    let filePath: string;
    if (this.templateStorage) {
      filePath = await this.templateStorage.put(storageKey, fileBuffer, XLSX_CONTENT_TYPE);
    } else {
      const templatesDir = path.resolve(this.options.storageDir, 'templates', safeDept);
      fs.mkdirSync(templatesDir, { recursive: true });
      filePath = path.join(templatesDir, `${id}.xlsx`);
      fs.writeFileSync(filePath, fileBuffer);
    }

    const now = this.clock.now().toISOString();
    const displayName =
      params.name?.trim() ||
      path.basename(params.fileName, path.extname(params.fileName)) ||
      `Bảng chấm công ${department}`;

    const tpl: TimesheetTemplate = {
      id,
      department,
      name: displayName,
      originalFileName: path.basename(params.fileName),
      sheetName: parsed.sheetName,
      filePath,
      parsedLayoutJson: JSON.stringify(parsed),
      isActive: true,
      uploadedBy: ctx.adminId,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await inAsyncTransaction(this.db, async () => {
        await this.timesheets.deactivateByDepartment(department, now);
        await this.timesheets.insertTemplate(tpl);
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.TIMESHEET_TEMPLATE_UPLOADED,
          { type: 'timesheet_template', id },
          { department, fileName: tpl.originalFileName, employeeCount: parsed.rows.length },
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
        subFolders: ['timesheets', safeDept],
      });
    }

    return this.summarizeTemplate(tpl);
  }

  /**
   * Computes default weekly-off flags and weekly-swap workday flags from the active
   * WorkSchedule template so Timesheet stays 100% consistent with WorkSchedule's `xnt` swap rules.
   */
  private async buildWorkScheduleWeeklyFlags(
    department: string,
    period: TimesheetPeriodRange,
    approvedLeaves: ApprovedLeaveWithEmployee[],
    deptEmployeesIncludingDeleted: DepartmentEmployeeWithDeleted[],
  ): Promise<{
    defaultWeeklyOffKeys: Set<string>; // `${empMatchKey}:${isoDate}`
    swappedWorkdayKeys: Set<string>; // `${empMatchKey}:${isoDate}`
  }> {
    const defaultWeeklyOffKeys = new Set<string>();
    const swappedWorkdayKeys = new Set<string>();
    const wsTpl = await this.workSchedules.findActiveTemplateByDepartment(department);
    if (!wsTpl) return { defaultWeeklyOffKeys, swappedWorkdayKeys };

    const { merged: parsedWs } = mergeEmployeesIntoWorkSchedule(
      this.getParsedWorkScheduleTemplate(wsTpl),
      deptEmployeesIncludingDeleted,
    );
    const weekKeys = listWeekKeysInRange(period.startDate, period.endDate);

    for (const wk of weekKeys) {
      const weekRange = parseIsoWeekKeyToRange(wk);
      const { weeklySwapsByRowDay } = buildLeaveOverridesMap(parsedWs, weekRange, approvedLeaves);

      for (const wsRow of parsedWs.rows) {
        const keys: string[] = [];
        if (!isNewEmployeePlaceholder(wsRow.employeeCode)) {
          keys.push(`code:${normalizeEmployeeCodeKey(wsRow.employeeCode)}`);
        }
        keys.push(`name:${normalizeEmployeeNameKey(wsRow.fullName)}`);

        const { shifts: effectiveShifts } = getEffectiveBaseShiftsForWeek(wsRow, weekRange);
        for (let dayIdx = 0; dayIdx < 7; dayIdx += 1) {
          const isoDate = weekRange.dates[dayIdx]!;
          if (isoDate < period.startDate || isoDate > period.endDate) continue;
          const baseShift = effectiveShifts[dayIdx];
          if (baseShift && isDefaultWeeklyOffCell(baseShift.value)) {
            for (const k of keys) defaultWeeklyOffKeys.add(`${k}:${isoDate}`);
          }
          if (weeklySwapsByRowDay.has(`${wsRow.rowNumber}:${dayIdx}`)) {
            for (const k of keys) swappedWorkdayKeys.add(`${k}:${isoDate}`);
          }
        }
      }
    }

    return { defaultWeeklyOffKeys, swappedWorkdayKeys };
  }

  private async computePeriodRows(params: {
    department: string;
    period: TimesheetPeriodRange;
    parsedTemplate: ParsedTimesheetTemplate | null;
    fillFutureWorkdays?: boolean;
  }): Promise<{ rows: TimesheetRowView[]; hiddenTemplateRowNumbers: number[] }> {
    const { department, period, parsedTemplate, fillFutureWorkdays = false } = params;
    const today = todayIn(this.options.businessTimezone, this.clock.now());
    const currentWeekEnd = getWorkScheduleWeekRangeForDate(today).weekEnd;

    const deptEmployeesInclDeleted =
      await this.employees.listAllByDepartmentIncludingDeleted(department);
    const activeEmployees = deptEmployeesInclDeleted.filter((e) => !e.isDeleted && e.isActive);

    const empById = new Map(deptEmployeesInclDeleted.map((e) => [e.id, e]));
    const empByCode = new Map<string, DepartmentEmployeeWithDeleted>();
    const empByName = new Map<string, DepartmentEmployeeWithDeleted>();
    for (const e of deptEmployeesInclDeleted) {
      const ck = normalizeEmployeeCodeKey(e.employeeCode);
      if (ck && !empByCode.has(ck)) empByCode.set(ck, e);
      const ock = normalizeEmployeeCodeKey(e.originalEmployeeCode);
      if (ock && !empByCode.has(ock)) empByCode.set(ock, e);
      const nk = normalizeEmployeeNameKey(e.fullName);
      if (nk && !empByName.has(nk)) empByName.set(nk, e);
    }

    // Fetch APPROVED leaves overlapping [startDate, endDate]
    const rawApprovedLeaves = (
      await this.leaveRequests.list({
        status: 'APPROVED',
        department,
        from: period.startDate,
        to: period.endDate,
        limit: 5000,
        offset: 0,
      })
    ).items;

    const approvedLeavesWithEmp: ApprovedLeaveWithEmployee[] = [];
    const leavesByEmpDate = new Map<string, ApprovedLeaveWithEmployee[]>();

    for (const req of rawApprovedLeaves) {
      const emp = empById.get(req.employeeId);
      if (!emp) continue;
      const item: ApprovedLeaveWithEmployee = {
        request: req,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
      };
      approvedLeavesWithEmp.push(item);

      for (const d of period.days) {
        if (d.date >= req.startDate && d.date <= req.endDate) {
          const key = `${emp.id}:${d.date}`;
          const list = leavesByEmpDate.get(key) ?? [];
          list.push(item);
          leavesByEmpDate.set(key, list);
        }
      }
    }

    // Fetch APPROVED Overtime records in [startDate, endDate]
    const otList = (
      await this.overtimeRepo.listRecords({
        status: 'APPROVED',
        from: period.startDate,
        to: period.endDate,
        limit: 5000,
        offset: 0,
      })
    ).items;
    const otByEmpDate = new Map<
      string,
      Array<{
        id: string;
        startTime: string | null;
        endTime: string | null;
        hours: number;
        workDescription: string;
      }>
    >();
    for (const rec of otList) {
      const key = `${rec.employeeId}:${rec.workDate}`;
      const list = otByEmpDate.get(key) ?? [];
      list.push({
        id: rec.id,
        startTime: rec.startTime,
        endTime: rec.endTime,
        hours: rec.hours,
        workDescription: rec.workDescription,
      });
      otByEmpDate.set(key, list);
    }

    // Fetch Manual Cell Overrides (Timesheet) + Direct WorkSchedule Cell Overrides + Shift Rules (SSOT)
    const [overrides, wsManualOverrides, rulesBundle] = await Promise.all([
      this.timesheets.listOverridesForRange(
        department,
        period.startDate,
        period.endDate,
      ),
      this.workSchedules.listCellOverridesForRange(
        department,
        period.startDate,
        period.endDate,
      ),
      this.shiftRules ? this.shiftRules.ensureSeeded(department) : Promise.resolve(null),
    ]);
    const activeShiftRules = rulesBundle?.rules;
    const overrideByEmpDate = new Map(
      overrides.map((o) => [`${o.employeeId}:${o.workDate}`, o]),
    );
    const wsOverrideByEmpDate = new Map(
      wsManualOverrides.map((o) => [`${o.employeeId}:${o.workDate}`, o]),
    );

    // Pull default NT + weeklySwap flags from merged WorkSchedule (includes new employees & weekend rotation)
    const { defaultWeeklyOffKeys, swappedWorkdayKeys } = await this.buildWorkScheduleWeeklyFlags(
      department,
      period,
      approvedLeavesWithEmp,
      deptEmployeesInclDeleted,
    );

    // Assemble ordered row list: template rows first (preserving exact Excel order), then any extra active employees
    interface RowSeed {
      rowNumber: number | null;
      fullName: string;
      position: string;
      teamName: string | null;
      employeeCode: string;
      employeeId: string | null;
    }

    const rowSeeds: RowSeed[] = [];
    const hiddenTemplateRowNumbers: number[] = [];
    const seenEmpIds = new Set<string>();

    if (parsedTemplate && parsedTemplate.rows.length > 0) {
      for (const tRow of parsedTemplate.rows) {
        const matchedEmp =
          (!isNewEmployeePlaceholder(tRow.employeeCode)
            ? empByCode.get(normalizeEmployeeCodeKey(tRow.employeeCode))
            : undefined) ?? empByName.get(normalizeEmployeeNameKey(tRow.fullName));
        if (matchedEmp) {
          seenEmpIds.add(matchedEmp.id);
          if (matchedEmp.isDeleted || !matchedEmp.isActive) {
            hiddenTemplateRowNumbers.push(tRow.rowNumber);
            continue;
          }
          rowSeeds.push({
            rowNumber: tRow.rowNumber,
            fullName: matchedEmp.fullName,
            position: matchedEmp.position || tRow.position,
            teamName: matchedEmp.teamName ?? null,
            employeeCode: matchedEmp.employeeCode,
            employeeId: matchedEmp.id,
          });
        } else {
          rowSeeds.push({
            rowNumber: tRow.rowNumber,
            fullName: tRow.fullName,
            position: tRow.position,
            teamName: null,
            employeeCode: tRow.employeeCode,
            employeeId: null,
          });
        }
      }
    }

    for (const emp of activeEmployees) {
      if (seenEmpIds.has(emp.id)) continue;
      seenEmpIds.add(emp.id);
      rowSeeds.push({
        rowNumber: null,
        fullName: emp.fullName,
        position: emp.position ?? '',
        teamName: emp.teamName ?? null,
        employeeCode: emp.employeeCode,
        employeeId: emp.id,
      });
    }

    const rows = rowSeeds.map((seed, rIdx) => {
      const matchKeys: string[] = [];
      if (!isNewEmployeePlaceholder(seed.employeeCode)) {
        matchKeys.push(`code:${normalizeEmployeeCodeKey(seed.employeeCode)}`);
      }
      matchKeys.push(`name:${normalizeEmployeeNameKey(seed.fullName)}`);

      let overtimeHours = 0;
      let compLeaveHours = 0;
      let hasManualOverride = false;

      const cells: TimesheetDayCellView[] = period.days.map((d) => {
        const isPastOrToday = d.date <= currentWeekEnd;
        const empDateKey = seed.employeeId ? `${seed.employeeId}:${d.date}` : '';
        const dayLeaves = empDateKey ? (leavesByEmpDate.get(empDateKey) ?? []) : [];
        const dayOt = empDateKey ? (otByEmpDate.get(empDateKey) ?? []) : [];
        const manualOv = empDateKey ? (overrideByEmpDate.get(empDateKey) ?? null) : null;
        const wsOv = empDateKey ? (wsOverrideByEmpDate.get(empDateKey) ?? null) : null;

        const defaultIsWeeklyOff = matchKeys.some((k) =>
          defaultWeeklyOffKeys.has(`${k}:${d.date}`),
        );
        const isSwappedWorkday = matchKeys.some((k) => swappedWorkdayKeys.has(`${k}:${d.date}`));

        const otSum = Math.round(dayOt.reduce((acc, r) => acc + r.hours, 0) * 100) / 100;
        let computed;
        if (manualOv) {
          computed = computeTimesheetCell({
            isPastOrToday,
            fillFutureWorkdays,
            defaultIsWeeklyOff,
            isSwappedWorkday,
            approvedLeaves: dayLeaves.map((l) => ({
              leaveType: l.request.leaveType,
              session: l.request.session,
              compHours: l.request.compHours,
            })),
            overtimeHours: otSum,
            manualOverride: manualOv.overrideValue,
            manualSourceCode: manualOv.sourceCode,
          });
        } else if (wsOv && wsOv.shiftCode.trim()) {
          if (activeShiftRules) {
            const ev = evaluateShift({
              department,
              rawShiftCode: wsOv.shiftCode,
              rules: activeShiftRules,
            });
            computed = deriveTimesheetCellFromEvaluation(ev, otSum);
          } else {
            computed = mapWorkScheduleCodeToTimesheetCell(wsOv.shiftCode, otSum);
          }
        } else {
          computed = computeTimesheetCell({
            isPastOrToday,
            fillFutureWorkdays,
            defaultIsWeeklyOff,
            isSwappedWorkday,
            approvedLeaves: dayLeaves.map((l) => ({
              leaveType: l.request.leaveType,
              session: l.request.session,
              compHours: l.request.compHours,
            })),
            overtimeHours: otSum,
            manualOverride: null,
            manualSourceCode: null,
          });
        }

        if (manualOv) hasManualOverride = true;

        // Track actual overtime hours and comp-leave hours from approved records
        overtimeHours += otSum;
        for (const lv of dayLeaves) {
          if (lv.request.leaveType === 'COMPENSATORY') {
            compLeaveHours +=
              lv.request.compHours && lv.request.compHours > 0
                ? lv.request.compHours
                : lv.request.session === 'FULL_DAY'
                  ? 8
                  : 4;
          }
        }

        return {
          date: d.date,
          value: computed.symbol,
          sourceCode: computed.sourceCode,
          workValue: computed.workValue,
          leaveValue: computed.leaveValue,
          holidayValue: computed.holidayValue,
          isPastOrToday,
          isManualOverride: Boolean(manualOv),
          overrideNote: manualOv?.note ?? wsOv?.cellNote ?? null,
          scheduleCode: wsOv?.shiftCode ?? null,
          overtimeHours: otSum,
          overtimeEntries: dayOt,
          leaves: dayLeaves.map((l) => ({
            id: l.request.id,
            leaveType: l.request.leaveType,
            leaveTypeLabel: LEAVE_TYPE_LABELS[l.request.leaveType],
            session: l.request.session,
            sessionLabel: LEAVE_SESSION_LABELS[l.request.session],
            compHours: l.request.compHours,
            symbol:
              l.request.leaveType === 'COMPENSATORY'
                ? `-${l.request.compHours ?? (l.request.session === 'FULL_DAY' ? 8 : 4)}`
                : formatLeaveExcelSymbol(l.request.leaveType, l.request.session, l.request.compHours),
            reason: l.request.reason,
          })),
        };
      });

      const summary = computeEmployeeTimesheetTotals(
        cells.map((c) => ({
          symbol: c.value,
          sourceCode: c.sourceCode,
          workValue: c.workValue,
          leaveValue: c.leaveValue,
          holidayValue: c.holidayValue,
        })),
        period.standardWorkDays,
        overtimeHours,
        compLeaveHours,
      );

      return {
        rowNumber: seed.rowNumber,
        stt: rIdx + 1,
        employeeId: seed.employeeId,
        fullName: seed.fullName,
        position: seed.position,
        teamName: seed.teamName,
        employeeCode: seed.employeeCode,
        hasManualOverride,
        cells,
        summary,
      };
    });

    return { rows, hiddenTemplateRowNumbers };
  }

  async getPeriodView(params: {
    department: string;
    periodKey?: string;
    year?: number;
    month?: number;
    fillFutureWorkdays?: boolean;
  }): Promise<TimesheetPeriodViewResponse> {
    const period = this.resolvePeriod({
      periodKey: params.periodKey,
      year: params.year,
      month: params.month,
    });
    const today = todayIn(this.options.businessTimezone, this.clock.now());
    const tpl = await this.timesheets.findActiveTemplateByDepartment(params.department);
    const parsed = tpl ? this.getParsedTimesheetTemplate(tpl) : null;
    const { rows } = await this.computePeriodRows({
      department: tpl?.department ?? params.department,
      period,
      parsedTemplate: parsed,
      fillFutureWorkdays: params.fillFutureWorkdays,
    });
    const [periodRec, lockRec] = await Promise.all([
      this.timesheets.findPeriod(tpl?.department ?? params.department, period.periodKey),
      this.timesheets.findPeriodLock(tpl?.department ?? params.department, period.periodKey),
    ]);

    let matchCount = 0;
    let mismatchCount = 0;
    let underCount = 0;
    let overCount = 0;
    let totalActualWorkDays = 0;
    let totalPaidLeaveDays = 0;
    let totalOvertimeHours = 0;
    let totalCompLeaveHours = 0;
    for (const r of rows) {
      if (r.summary.mismatchStatus === 'MATCH') {
        matchCount += 1;
      } else {
        mismatchCount += 1;
        if (r.summary.mismatchStatus === 'UNDER') underCount += 1;
        else overCount += 1;
      }
      totalActualWorkDays += r.summary.actualWorkDays;
      totalPaidLeaveDays += r.summary.paidLeaveDays;
      totalOvertimeHours += r.summary.overtimeHours;
      totalCompLeaveHours += r.summary.compLeaveHours;
    }

    const round2 = (n: number) => Math.round(n * 100) / 100;

    return {
      hasTemplate: Boolean(tpl),
      department: tpl?.department ?? params.department,
      today,
      period,
      template: tpl ? this.summarizeTemplate(tpl) : null,
      companySummary: {
        totalEmployees: rows.length,
        matchCount,
        mismatchCount,
        underCount,
        overCount,
        totalActualWorkDays: round2(totalActualWorkDays),
        totalPaidLeaveDays: round2(totalPaidLeaveDays),
        totalOvertimeHours: round2(totalOvertimeHours),
        totalCompLeaveHours: round2(totalCompLeaveHours),
      },
      rows,
      lastSyncedAt: periodRec?.lastSyncedAt ?? null,
      lock: {
        isLocked: lockRec?.isLocked ?? false,
        note: lockRec?.note ?? null,
        updatedAt: lockRec?.updatedAt ?? null,
        updatedBy: lockRec?.updatedBy ?? null,
      },
    };
  }

  async syncPeriodCopy(
    department: string,
    periodKey: string,
    ctx: ActorContext = SYSTEM_ACTOR,
    opts?: { fillFutureWorkdays?: boolean },
  ): Promise<{ filePath: string; fileName: string; lastSyncedAt: string; buffer: Buffer }> {
    const period = this.resolvePeriod({ periodKey });
    const tpl = await this.timesheets.findActiveTemplateByDepartment(department);
    const parsed = tpl ? this.getParsedTimesheetTemplate(tpl) : null;
    const templateFilePath = tpl ? await this.resolveTemplateFilePath(tpl) : null;
    const effectiveDept = tpl?.department ?? department;

    const { rows, hiddenTemplateRowNumbers } = await this.computePeriodRows({
      department: effectiveDept,
      period,
      parsedTemplate: parsed,
      fillFutureWorkdays: opts?.fillFutureWorkdays ?? false,
    });

    const excelRows: TimesheetExcelRowInput[] = rows.map((r) => ({
      rowNumber: r.rowNumber,
      stt: r.stt,
      fullName: r.fullName,
      position: r.position,
      employeeCode: r.employeeCode,
      dayValues: r.cells.map((c) => c.value),
      dayCells: r.cells.map((c) => ({ value: c.value, sourceCode: c.sourceCode })),
      summary: r.summary,
    }));

    const buffer = await buildTimesheetExcelCopy({
      templateFilePath,
      parsedTemplate: parsed,
      period,
      rows: excelRows,
      hiddenTemplateRowNumbers,
    });

    const safeDept = sanitizePathSegment(effectiveDept);
    const yearDir = path.resolve(this.options.storageDir, 'copies', String(period.year));
    fs.mkdirSync(yearDir, { recursive: true });
    const fileName = `Bang_Cham_Cong_${safeDept}_${period.periodKey}.xlsx`;
    const copyFileName = `BCC_${safeDept}_${period.periodKey}.xlsx`;
    const copyFilePath = path.join(yearDir, copyFileName);
    const tmpPath = path.join(yearDir, `.tmp-${newId()}.xlsx`);
    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, copyFilePath);

    const now = this.clock.now().toISOString();
    if (tpl) {
      await inAsyncTransaction(this.db, async () => {
        await this.timesheets.upsertPeriod({
          id: newId(),
          templateId: tpl.id,
          department: effectiveDept,
          periodKey: period.periodKey,
          year: period.year,
          month: period.month,
          startDate: period.startDate,
          endDate: period.endDate,
          copyFilePath,
          lastSyncedAt: now,
          createdAt: now,
          updatedAt: now,
        });
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.TIMESHEET_PERIOD_SYNCED,
          { type: 'timesheet_period', id: `${safeDept}:${period.periodKey}` },
          { department: effectiveDept, periodKey: period.periodKey },
        );
      });
    }

    this.backupService?.scheduleMirrorExportedFile('TIMESHEET', copyFilePath, {
      subFolders: [String(period.year)],
    });

    return { filePath: copyFilePath, fileName, lastSyncedAt: now, buffer };
  }

  async exportPeriodExcel(params: {
    department: string;
    periodKey?: string;
    year?: number;
    month?: number;
    fillFutureWorkdays?: boolean;
  }): Promise<{ buffer: Buffer; fileName: string }> {
    await this.flushPendingSyncs();
    const period = this.resolvePeriod({
      periodKey: params.periodKey,
      year: params.year,
      month: params.month,
    });
    const res = await this.syncPeriodCopy(params.department, period.periodKey, SYSTEM_ACTOR, {
      fillFutureWorkdays: params.fillFutureWorkdays,
    });
    return { buffer: res.buffer, fileName: res.fileName };
  }

  private async assertDateNotLocked(department: string, workDate: string): Promise<void> {
    if (this.hrmLocks) {
      await this.hrmLocks.assertTimesheetPeriodUnlocked(department, workDate);
      return;
    }
    const pKeys = listTimesheetPeriodKeysForRange(workDate, workDate);
    for (const pk of pKeys) {
      const lock = await this.timesheets.findPeriodLock(department, pk);
      if (lock?.isLocked) {
        throw new LockedError(
          `Kỳ chấm công ${pk} đã chốt sổ.${lock.note ? ` (${lock.note})` : ''}`,
          'TIMESHEET_PERIOD_LOCKED',
        );
      }
    }
  }

  async setCellOverride(
    params: {
      department: string;
      employeeId: string;
      workDate: string;
      overrideValue: string;
      sourceCode?: string | null;
      note?: string | null;
    },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<void> {
    await this.assertDateNotLocked(params.department.trim(), params.workDate);
    const emp = await this.employees.findById(params.employeeId);
    if (!emp) {
      throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
    }
    const rawVal = params.overrideValue.trim();
    if (!rawVal || rawVal.length > 20) {
      throw new ValidationError('Ký hiệu chấm công không hợp lệ (tối đa 20 ký tự).');
    }

    let computed;
    try {
      computed = evaluateManualTimesheetSymbol(rawVal, params.sourceCode);
    } catch (err) {
      throw new ValidationError(
        err instanceof Error ? err.message : 'Ký hiệu chấm công không hợp lệ.',
      );
    }

    const now = this.clock.now().toISOString();
    await inAsyncTransaction(this.db, async () => {
      await this.timesheets.upsertCellOverride({
        id: newId(),
        department: params.department.trim(),
        employeeId: emp.id,
        workDate: params.workDate,
        overrideValue: computed.symbol,
        sourceCode: computed.sourceCode,
        note: params.note?.trim() || null,
        updatedBy: ctx.adminId,
        createdAt: now,
        updatedAt: now,
      });
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.TIMESHEET_CELL_OVERRIDDEN,
        { type: 'timesheet_cell', id: `${emp.employeeCode}:${params.workDate}` },
        {
          employeeCode: emp.employeeCode,
          workDate: params.workDate,
          overrideValue: computed.symbol,
          sourceCode: computed.sourceCode,
        },
      );
    });

    this.scheduleDateRangeSync(params.department.trim(), params.workDate, params.workDate);
    if (!options?.fromExternalSync && this.onTimesheetCellsChangedHook) {
      await this.onTimesheetCellsChangedHook([
        {
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          workDate: params.workDate,
          symbol: computed.symbol,
          sourceCode: computed.sourceCode,
          note: params.note?.trim() || null,
          isManualOverride: true,
          updatedAt: now,
        },
      ]);
    }
  }

  async clearCellOverride(
    params: { department: string; employeeId: string; workDate: string },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<void> {
    await this.assertDateNotLocked(params.department.trim(), params.workDate);
    const emp = !options?.fromExternalSync
      ? await this.employees.findById(params.employeeId)
      : null;
    await inAsyncTransaction(this.db, async () => {
      await this.timesheets.deleteCellOverride(
        params.department.trim(),
        params.employeeId,
        params.workDate,
      );
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.TIMESHEET_CELL_RESET,
        { type: 'timesheet_cell', id: `${params.employeeId}:${params.workDate}` },
        { workDate: params.workDate },
      );
    });
    this.scheduleDateRangeSync(params.department.trim(), params.workDate, params.workDate);
    if (!options?.fromExternalSync && this.onTimesheetCellsChangedHook && emp) {
      await this.onTimesheetCellsChangedHook([
        {
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          workDate: params.workDate,
          deleted: true,
          updatedAt: this.clock.now().toISOString(),
        },
      ]);
    }
  }

  async batchSetCells(
    params: {
      department: string;
      items: Array<{ employeeId: string; workDate: string }>;
      overrideValue?: string;
      sourceCode?: string | null;
      note?: string | null;
      resetToSchedule?: boolean;
    },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<{ updatedCount: number }> {
    const dept = params.department.trim();
    const uniqueDates = new Set(params.items.map((i) => i.workDate));
    for (const d of uniqueDates) {
      await this.assertDateNotLocked(dept, d);
    }

    let computed: ReturnType<typeof evaluateManualTimesheetSymbol> | null = null;
    if (!params.resetToSchedule) {
      const rawVal = (params.overrideValue ?? '').trim();
      if (!rawVal) {
        throw new ValidationError('Ký hiệu chấm công không được để trống.');
      }
      try {
        computed = evaluateManualTimesheetSymbol(rawVal, params.sourceCode);
      } catch (err) {
        throw new ValidationError(
          err instanceof Error ? err.message : 'Ký hiệu chấm công không hợp lệ.',
        );
      }
    }

    const now = this.clock.now().toISOString();
    let updatedCount = 0;

    await inAsyncTransaction(this.db, async () => {
      for (const it of params.items) {
        if (params.resetToSchedule || !computed) {
          await this.timesheets.deleteCellOverride(dept, it.employeeId, it.workDate);
        } else {
          await this.timesheets.upsertCellOverride({
            id: newId(),
            department: dept,
            employeeId: it.employeeId,
            workDate: it.workDate,
            overrideValue: computed.symbol,
            sourceCode: computed.sourceCode,
            note: params.note?.trim() || null,
            updatedBy: ctx.adminId,
            createdAt: now,
            updatedAt: now,
          });
        }
        updatedCount += 1;
      }

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.TIMESHEET_BATCH_UPDATED,
        { type: 'timesheet_batch', id: dept },
        {
          department: dept,
          overrideValue: computed?.symbol ?? '(RESET)',
          sourceCode: computed?.sourceCode ?? null,
          count: updatedCount,
        },
      );
    });

    const sortedDates = [...uniqueDates].sort();
    if (sortedDates.length > 0) {
      this.scheduleDateRangeSync(dept, sortedDates[0]!, sortedDates[sortedDates.length - 1]!);
    }
    if (!options?.fromExternalSync && this.onTimesheetCellsChangedHook && params.items.length > 0) {
      const empMap = await this.employees.findByIds(params.items.map((i) => i.employeeId));
      const events: TimesheetCellEventPayload[] = [];
      for (const it of params.items) {
        const emp = empMap.get(it.employeeId);
        if (!emp) continue;
        events.push(
          params.resetToSchedule || !computed
            ? {
                employeeCode: emp.employeeCode,
                fullName: emp.fullName,
                workDate: it.workDate,
                deleted: true,
                updatedAt: now,
              }
            : {
                employeeCode: emp.employeeCode,
                fullName: emp.fullName,
                workDate: it.workDate,
                symbol: computed.symbol,
                sourceCode: computed.sourceCode,
                note: params.note?.trim() || null,
                isManualOverride: true,
                updatedAt: now,
              },
        );
      }
      if (events.length > 0) {
        await this.onTimesheetCellsChangedHook(events);
      }
    }
    return { updatedCount };
  }

  async setPeriodLock(
    params: {
      department: string;
      periodKey: string;
      isLocked: boolean;
      note?: string | null;
    },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<{ isLocked: boolean; note: string | null }> {
    if (ctx.actorType === 'BOT') {
      throw new ForbiddenError('Không thể khóa/mở khóa kỳ chấm công qua Bot Zalo.', 'LOCK_FORBIDDEN');
    }
    if (ctx.actorType === 'ADMIN' && ctx.role === 'DEPARTMENT_MANAGER') {
      throw new ForbiddenError(
        'Chỉ Admin chính (SUPER_ADMIN) mới có quyền khóa hoặc mở khóa kỳ chấm công.',
        'LOCK_MANAGEMENT_FORBIDDEN',
      );
    }
    const dept = params.department.trim();
    const period = this.resolvePeriod({ periodKey: params.periodKey });
    const now = this.clock.now().toISOString();
    const note = params.note?.trim() || null;

    await this.timesheets.upsertPeriodLock({
      id: newId(),
      department: dept,
      periodKey: period.periodKey,
      isLocked: params.isLocked,
      note,
      updatedBy: ctx.adminId,
      createdAt: now,
      updatedAt: now,
    });

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.TIMESHEET_PERIOD_LOCKED,
      { type: 'timesheet_period', id: `${dept}:${period.periodKey}` },
      { department: dept, periodKey: period.periodKey, isLocked: params.isLocked, note },
    );

    if (!options?.fromExternalSync && this.onPeriodLockChangedHook) {
      await this.onPeriodLockChangedHook({
        lockType: 'TIMESHEET',
        departmentCode: dept,
        year: period.year,
        month: period.month,
        periodKey: period.periodKey,
        isLocked: params.isLocked,
        note,
        updatedAt: now,
      });
    }

    return { isLocked: params.isLocked, note };
  }

  async listAuditLogs(department: string, limit = 100) {
    const all = await this.audit.list({ limit: Math.min(300, Math.max(20, limit * 2)) });
    return all
      .filter((l) => {
        if (!l.action.startsWith('TIMESHEET_')) return false;
        const d = l.details as Record<string, unknown> | null;
        if (department && d?.department && String(d.department).toLowerCase() !== department.toLowerCase()) {
          return false;
        }
        return true;
      })
      .slice(0, limit);
  }

  async syncDateRange(department: string, fromDate: string, toDate: string): Promise<void> {
    const periodKeys = listTimesheetPeriodKeysForRange(fromDate, toDate);
    for (const pk of periodKeys) {
      await this.syncPeriodCopy(department, pk, SYSTEM_ACTOR);
    }
  }

  scheduleDateRangeSync(department: string, fromDate: string, toDate: string): void {
    const p = this.syncDateRange(department, fromDate, toDate)
      .catch((err) => {
        timesheetLogger.warn(
          { err, department, fromDate, toDate },
          'Failed to auto-sync timesheet period copy',
        );
      })
      .finally(() => {
        this.pendingSyncs.delete(p);
      });
    this.pendingSyncs.add(p);
  }

  scheduleSyncForEmployeeDateRange(employeeId: string, fromDate: string, toDate: string): void {
    const p = (async () => {
      const emp = await this.employees.findById(employeeId);
      if (!emp || !emp.department) return;
      await this.syncDateRange(emp.department, fromDate, toDate);
    })()
      .catch((err) => {
        timesheetLogger.warn(
          { err, employeeId, fromDate, toDate },
          'Failed to auto-sync timesheet period copy for employee',
        );
      })
      .finally(() => {
        this.pendingSyncs.delete(p);
      });
    this.pendingSyncs.add(p);
  }

  scheduleSyncCurrentPeriodForDepartment(department: string): void {
    const cleanDept = department.trim();
    if (!cleanDept) return;
    const p = (async () => {
      const tpl = await this.timesheets.findActiveTemplateByDepartment(cleanDept);
      if (!tpl) return;
      const todayIso = todayIn(this.options.businessTimezone, this.clock.now());
      await this.syncDateRange(tpl.department, todayIso, todayIso);
    })()
      .catch((err) => {
        timesheetLogger.warn(
          { err, department: cleanDept },
          'Failed to auto-sync timesheet period copy for department',
        );
      })
      .finally(() => {
        this.pendingSyncs.delete(p);
      });
    this.pendingSyncs.add(p);
  }

  async ensureCurrentPeriodSynced(department = 'BD'): Promise<void> {
    const period = this.resolvePeriod();
    await this.syncPeriodCopy(department, period.periodKey, SYSTEM_ACTOR);
  }

  async flushPendingSyncs(): Promise<void> {
    if (this.pendingSyncs.size === 0) return;
    await Promise.allSettled([...this.pendingSyncs]);
  }
}
