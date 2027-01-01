import fs from 'node:fs';
import path from 'node:path';
import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import { todayIn } from '../domain/calendar.js';
import type { Employee, LeaveRequest, WorkScheduleTemplate } from '../domain/entities.js';
import type { LeaveSession, LeaveType } from '../domain/leave.js';
import {
  evaluateShift,
  type ShiftCategory,
} from '../domain/shift-formula.js';
import type { ShiftRuleService } from './shift-rule.service.js';
import type { HrmLockService } from './hrm-lock.service.js';
import { resolveWeekLock } from '../domain/hrm-lock-policy.js';
import type { WorkScheduleCellEventPayload } from '../integrations/hrm-sync/hrm-sync.types.js';
import {
  WORK_SCHEDULE_COLORS,
  buildLeaveOverridesMap,
  buildOvertimeByRowDayMap,
  buildWeeklyScheduleCopy,
  extractWeeklyImportDates,
  getEffectiveBaseShiftsForWeek,
  isNewEmployeePlaceholder,
  mergeEmployeesIntoWorkSchedule,
  normalizeEmployeeCodeKey,
  normalizeEmployeeNameKey,
  parseWorkScheduleTemplate,
  type ApprovedLeaveWithEmployee,
  type ApprovedOvertimeWithEmployee,
  type ManualScheduleCellOverride,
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
import { addDaysIso } from '../domain/calendar.js';
import { ForbiddenError, LockedError, NotFoundError, ValidationError } from '../shared/errors.js';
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
  isManualOverride?: boolean;
  cellNote?: string | null;
  category?: ShiftCategory;
  isWorking?: boolean;
  workUnits?: number;
  hasLunch?: boolean;
  hasDinner?: boolean;
  isManualMealOverride?: boolean;
  mealAdjustedBy?: 'MANUAL_OVERRIDE' | 'EMPLOYEE_FLAG' | 'RULE' | 'NONE';
  timesheetSymbol?: string;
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
  employeeId?: string | null;
  fullName: string;
  employeeCode: string;
  position: string;
  note: string;
  totalNb: number;
  totalNp: number;
  includeInLunch?: boolean;
  includeInDinner?: boolean;
  isDynamicEmployee?: boolean;
  cells: WorkScheduleDayCellView[];
}

export interface WorkScheduleDailySummaryItem {
  date: string;
  workingCount: number;
  offCount: number;
  lunchBaseCount: number;
  lunchExtraCount: number;
  lunchTotalCount: number;
  dinnerBaseCount: number;
  dinnerExtraCount: number;
  dinnerTotalCount: number;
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
  weekLock?: {
    isLocked: boolean;
    status?: 'LOCKED' | 'UNLOCKED' | null;
    lockMode?: 'OPEN' | 'AUTO_PAST' | 'MANUAL_LOCKED' | 'MANUAL_UNLOCKED';
    reason: string | null;
    updatedAt: string | null;
    updatedBy: string | null;
  };
  mealConfig?: {
    extraLunchPerDay: number;
    extraDinnerPerDay: number;
  };
  dailySummary?: WorkScheduleDailySummaryItem[];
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
  private onScheduleRangeChangedHook: ((department: string, startDate: string, endDate: string) => void) | null = null;
  private onCellChangesHook: ((items: WorkScheduleCellEventPayload[]) => Promise<void> | void) | null = null;

  setOnCellChangesHook(hook: ((items: WorkScheduleCellEventPayload[]) => Promise<void> | void) | null): void {
    this.onCellChangesHook = hook;
  }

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
    private readonly shiftRules?: ShiftRuleService,
    private readonly hrmLocks?: HrmLockService,
  ) {}

  setOnLeaveChangedHook(hook: (req: LeaveRequest) => void): void {
    this.onLeaveChangedHook = hook;
  }

  setOnTemplateUploadedHook(hook: (department: string) => void): void {
    this.onTemplateUploadedHook = hook;
  }

  setOnScheduleRangeChangedHook(
    hook: (department: string, startDate: string, endDate: string) => void,
  ): void {
    this.onScheduleRangeChangedHook = hook;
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
    const [{ merged: parsed }, approvedLeaves, overtimeRecords, manualOverrides, weekLock, rulesBundle] =
      await Promise.all([
        this.getMergedParsedTemplate(tpl, deptEmployees),
        this.getApprovedLeavesForDepartmentWeek(tpl.department, weekRange, activeDeptEmployees),
        this.getOvertimeForDepartmentWeek(tpl.department, weekRange, activeDeptEmployees),
        this.workSchedules.listCellOverridesForRange(
          tpl.department,
          weekRange.weekStart,
          weekRange.weekEnd,
        ),
        this.workSchedules.findWeekLock(tpl.department, weekRange.weekKey),
        this.shiftRules ? this.shiftRules.ensureSeeded(tpl.department) : Promise.resolve(null),
      ]);
    const activeShiftRules = rulesBundle?.rules;
    const extraLunch = rulesBundle?.config.extraLunchPerDay ?? 0;
    const extraDinner = rulesBundle?.config.extraDinnerPerDay ?? 0;
    const dailySummary: WorkScheduleDailySummaryItem[] = weekRange.dates.map((date) => ({
      date,
      workingCount: 0,
      offCount: 0,
      lunchBaseCount: 0,
      lunchExtraCount: extraLunch,
      lunchTotalCount: extraLunch,
      dinnerBaseCount: 0,
      dinnerExtraCount: extraDinner,
      dinnerTotalCount: extraDinner,
    }));
    const manualByEmpDate = new Map<string, (typeof manualOverrides)[number]>();
    for (const ov of manualOverrides) {
      manualByEmpDate.set(`${ov.employeeId}:${ov.workDate}`, ov);
    }
    const { overridesByRowDay, totalsByRow, weeklySwapsByRowDay } = buildLeaveOverridesMap(
      parsed,
      weekRange,
      approvedLeaves,
    );
    const overtimeByRowDay = buildOvertimeByRowDayMap(parsed, weekRange, overtimeRecords);

    const empByCode = new Map(
      activeDeptEmployees.map((e) => [normalizeEmployeeCodeKey(e.employeeCode), e]),
    );
    const empByName = new Map(
      activeDeptEmployees.map((e) => [normalizeEmployeeNameKey(e.fullName), e]),
    );

    const rows: WorkScheduleRowView[] = parsed.rows.map((r) => {
      const totals = totalsByRow.get(r.rowNumber) ?? { totalNb: 0, totalNp: 0 };
      const matchedEmp =
        (r.employeeId ? activeDeptEmployees.find((e) => e.id === r.employeeId) : undefined) ??
        (!isNewEmployeePlaceholder(r.employeeCode)
          ? empByCode.get(normalizeEmployeeCodeKey(r.employeeCode))
          : undefined) ??
        empByName.get(normalizeEmployeeNameKey(r.fullName));
      const resolvedEmpId = matchedEmp?.id ?? r.employeeId ?? null;
      const includeInLunch = matchedEmp?.includeInLunch ?? true;
      const includeInDinner = matchedEmp?.includeInDinner ?? true;

      const { shifts: effectiveBaseShifts, isWeekendRotated } = getEffectiveBaseShiftsForWeek(
        r,
        weekRange,
      );
      let rowTotalNb = totals.totalNb;
      let rowTotalNp = totals.totalNp;
      let hasManualInRow = false;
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
        const rawManual = resolvedEmpId ? manualByEmpDate.get(`${resolvedEmpId}:${date}`) : undefined;
        const manual =
          rawManual &&
          (!override ||
            !override.latestDecisionAt ||
            rawManual.updatedAt >= override.latestDecisionAt)
            ? rawManual
            : undefined;
        if (manual) hasManualInRow = true;
        const weeklySwap = weeklySwapsByRowDay.get(cellKey);
        const ot = overtimeByRowDay.get(cellKey);
        const baseIsNt = base.value.trim().toUpperCase() === 'NT';
        const resolvedBaseBg = baseIsNt ? WORK_SCHEDULE_COLORS.NT.hex : base.bgColor;
        const effectiveValue = manual
          ? manual.shiftCode
          : override
            ? override.symbol
            : weeklySwap
              ? weeklySwap.shift.value
              : base.value;

        const manualMealOverride =
          manual?.isManualMealOverride && manual.hasLunch !== null && manual.hasLunch !== undefined && manual.hasDinner !== null && manual.hasDinner !== undefined
            ? { hasLunch: manual.hasLunch, hasDinner: manual.hasDinner }
            : null;
        const ev = evaluateShift({
          department: tpl.department,
          rawShiftCode: effectiveValue,
          rules: activeShiftRules,
          includeInLunch,
          includeInDinner,
          manualMealOverride,
        });
        const ds = dailySummary[dayIdx]!;
        if (ev.isWorking) ds.workingCount += 1;
        else if (ev.matchedTier !== 'EMPTY') ds.offCount += 1;
        if (ev.hasLunch) {
          ds.lunchBaseCount += 1;
          ds.lunchTotalCount += 1;
        }
        if (ev.hasDinner) {
          ds.dinnerBaseCount += 1;
          ds.dinnerTotalCount += 1;
        }

        return {
          date,
          defaultValue: base.value,
          defaultBgColor: resolvedBaseBg,
          defaultTextColor: base.textColor,
          defaultBold: base.bold,
          effectiveValue,
          isOverridden: Boolean(manual || override),
          ...(manual ? { isManualOverride: true, cellNote: manual.cellNote } : {}),
          category: ev.category,
          isWorking: ev.isWorking,
          workUnits: ev.workUnits,
          hasLunch: ev.hasLunch,
          hasDinner: ev.hasDinner,
          isManualMealOverride: Boolean(manualMealOverride),
          mealAdjustedBy: ev.mealAdjustedBy,
          timesheetSymbol: ev.timesheetSymbol,
          ...(isCellRotated ? { isWeekendRotated: true } : {}),
          ...(weeklySwap && !manual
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

      if (hasManualInRow) {
        rowTotalNb = 0;
        rowTotalNp = 0;
        for (const c of cells) {
          const up = c.effectiveValue.trim().toUpperCase();
          if (up === 'NP') rowTotalNp += 1;
          else if (up === '1/2NP' || up === '1/2P') rowTotalNp += 0.5;
          else if (up.startsWith('NB-')) {
            const hrs = Number(up.slice(3));
            rowTotalNb += Number.isFinite(hrs) && hrs > 0 ? (hrs >= 8 ? 1 : 0.5) : 1;
          } else if (up === 'NB') rowTotalNb += 1;
          else if (up === '1/2NB') rowTotalNb += 0.5;
        }
      }

      return {
        rowNumber: r.rowNumber,
        stt: r.stt,
        employeeId: resolvedEmpId,
        fullName: r.fullName,
        employeeCode: r.employeeCode,
        position: r.position,
        note: r.defaultNote,
        totalNb: rowTotalNb,
        totalNp: rowTotalNp,
        includeInLunch,
        includeInDinner,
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
      weekLock: (() => {
        const resolved = resolveWeekLock({
          weekKey: weekRange.weekKey,
          weekEnd: weekRange.weekEnd,
          todayIso: todayIn(this.options.businessTimezone, this.clock.now()),
          lockRecord: weekLock,
        });
        return {
          isLocked: resolved.isHardLocked,
          status: weekLock?.status ?? null,
          lockMode: resolved.lockMode,
          reason: resolved.lockReason,
          updatedAt: weekLock?.updatedAt ?? null,
          updatedBy: weekLock?.updatedBy ?? null,
        };
      })(),
      mealConfig: {
        extraLunchPerDay: extraLunch,
        extraDinnerPerDay: extraDinner,
      },
      dailySummary,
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
    const deptEmployees = await this.employees.listAllByDepartmentIncludingDeleted(tpl.department);
    const activeDeptEmployees = deptEmployees.filter((e) => !e.isDeleted);
    const empById = new Map(activeDeptEmployees.map((e) => [e.id, e]));
    const [{ merged: parsed, hiddenTemplateRowNumbers }, approvedLeaves, overtimeRecords, rawManual] =
      await Promise.all([
        this.getMergedParsedTemplate(tpl, deptEmployees),
        this.getApprovedLeavesForDepartmentWeek(tpl.department, weekRange, activeDeptEmployees),
        this.getOvertimeForDepartmentWeek(tpl.department, weekRange, activeDeptEmployees),
        this.workSchedules.listCellOverridesForRange(
          tpl.department,
          weekRange.weekStart,
          weekRange.weekEnd,
        ),
      ]);

    const manualCellOverrides: ManualScheduleCellOverride[] = rawManual
      .map((ov) => {
        const emp = empById.get(ov.employeeId);
        if (!emp) return null;
        return {
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          workDate: ov.workDate,
          shiftCode: ov.shiftCode,
          cellNote: ov.cellNote,
          updatedAt: ov.updatedAt,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const buffer = await buildWeeklyScheduleCopy({
      templateFilePath,
      parsedTemplate: parsed,
      weekRange,
      approvedLeaves,
      overtimeRecords,
      hiddenTemplateRowNumbers,
      manualCellOverrides,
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

  async clearOverridesForLeave(leaveRequest: LeaveRequest): Promise<void> {
    const emp = await this.employees.findById(leaveRequest.employeeId);
    if (!emp || !emp.department) return;
    await this.workSchedules.deleteCellOverridesForRange(
      emp.department,
      leaveRequest.startDate,
      leaveRequest.endDate,
      emp.id,
    );
    if (leaveRequest.leaveType === 'WEEKLY') {
      const weekRange = getWorkScheduleWeekRangeForDate(leaveRequest.startDate);
      const weekOverrides = await this.workSchedules.listCellOverridesForEmployeeRange(
        emp.id,
        weekRange.weekStart,
        weekRange.weekEnd,
      );
      for (const ov of weekOverrides) {
        const norm = stripVietnameseDiacritics(ov.shiftCode)
          .replace(/\s+/g, ' ')
          .trim()
          .toUpperCase();
        if (norm === 'NT' || norm === 'OFF' || norm === 'NGHI TUAN') {
          await this.workSchedules.deleteCellOverride(emp.department, emp.id, ov.workDate);
        }
      }
    }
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
   * Return manual schedule cell overrides saved for `dateIso` across active departments,
   * keyed by `employeeId`.
   */
  async getManualOverridesForDate(
    dateIso: string,
  ): Promise<Map<string, { shiftCode: string; updatedAt: string }>> {
    const templates = await this.workSchedules.listActiveTemplates();
    const departments =
      templates.length > 0
        ? Array.from(new Set(templates.map((t) => t.department)))
        : ['BD'];
    const map = new Map<string, { shiftCode: string; updatedAt: string }>();
    for (const dept of departments) {
      const overrides = await this.workSchedules.listCellOverridesForRange(dept, dateIso, dateIso);
      for (const ov of overrides) {
        const prev = map.get(ov.employeeId);
        if (!prev || ov.updatedAt >= prev.updatedAt) {
          map.set(ov.employeeId, { shiftCode: ov.shiftCode, updatedAt: ov.updatedAt });
        }
      }
    }
    return map;
  }

  /**
   * Return active employees whose effective schedule cell for `dateIso` is `NT` (nghỉ tuần)
   * after applying weekend rotation, manual cell overrides (web edits / HRM sync), and
   * leave-request overrides / weekly swaps — matching `getWeekView`.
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
    const empById = new Map(allEmployees.map((e) => [e.id, e]));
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
      const [deptEmployees, approvedLeaves, manualOverrides] = await Promise.all([
        this.employees.listAllByDepartmentIncludingDeleted(tpl.department),
        this.getApprovedLeavesForDepartmentWeek(
          tpl.department,
          weekRange,
          preloadedEmployees ?? allEmployees,
        ),
        this.workSchedules.listCellOverridesForRange(tpl.department, dateIso, dateIso),
      ]);
      const manualByEmpId = new Map(manualOverrides.map((ov) => [ov.employeeId, ov]));
      const { merged: parsed } = await this.getMergedParsedTemplate(tpl, deptEmployees);
      const { overridesByRowDay, weeklySwapsByRowDay } = buildLeaveOverridesMap(
        parsed,
        weekRange,
        approvedLeaves,
      );

      for (const r of parsed.rows) {
        const emp =
          (r.employeeId ? empById.get(r.employeeId) : undefined) ??
          (!isNewEmployeePlaceholder(r.employeeCode)
            ? empByCode.get(normalizeEmployeeCodeKey(r.employeeCode))
            : undefined) ??
          empByName.get(normalizeEmployeeNameKey(r.fullName));
        if (!emp || seenEmpIds.has(emp.id)) continue;

        const cellKey = `${r.rowNumber}:${dayIdx}`;
        const override = overridesByRowDay.get(cellKey);
        const rawManual = manualByEmpId.get(emp.id);
        const manual =
          rawManual &&
          (!override ||
            !override.latestDecisionAt ||
            rawManual.updatedAt >= override.latestDecisionAt)
            ? rawManual
            : undefined;
        // Active leave request override (not superseded by a newer manual edit) is handled separately.
        if (override && !manual) continue;

        const { shifts: effectiveBaseShifts } = getEffectiveBaseShiftsForWeek(r, weekRange);
        const base = effectiveBaseShifts[dayIdx];
        const weeklySwap = weeklySwapsByRowDay.get(cellKey);
        const effectiveValue = manual
          ? manual.shiftCode
          : weeklySwap
            ? weeklySwap.shift.value
            : (base?.value ?? '');
        const normShift = stripVietnameseDiacritics(effectiveValue)
          .replace(/\s+/g, ' ')
          .trim()
          .toUpperCase();
        if (normShift !== 'NT' && normShift !== 'OFF' && normShift !== 'NGHI TUAN') continue;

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

  // =========================================================
  // Direct Interactive Spreadsheet Operations (HRM_System parity)
  // =========================================================

  private async assertWeekEditable(
    department: string,
    weekKey: string,
    ctx?: ActorContext,
  ): Promise<void> {
    if (this.hrmLocks) {
      await this.hrmLocks.assertWeekUnlocked(department, weekKey, ctx);
      return;
    }
    const lock = await this.workSchedules.findWeekLock(department, weekKey);
    if (lock?.isLocked) {
      throw new LockedError(
        `Tuần ${weekKey} của phòng ${department} đã được chốt khóa.${lock.reason ? ` (${lock.reason})` : ''}`,
        'WEEK_LOCKED',
      );
    }
  }

  async getCellOverride(department: string, employeeId: string, workDate: string) {
    const dept = department.trim().toUpperCase();
    const rows = await this.workSchedules.listCellOverridesForEmployeeRange(
      employeeId,
      workDate,
      workDate,
    );
    return rows.find((r) => r.department.trim().toUpperCase() === dept) ?? null;
  }

  async setCellOverride(
    params: {
      department: string;
      employeeId: string;
      workDate: string;
      shiftCode: string;
      cellNote?: string | null;
      hasLunch?: boolean | null;
      hasDinner?: boolean | null;
      isManualMealOverride?: boolean;
      resetToTemplate?: boolean;
    },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<{ deleted?: boolean; shiftCode: string; cellNote: string | null }> {
    const dept = params.department.trim();
    const weekRange = getWorkScheduleWeekRangeForDate(params.workDate);
    await this.assertWeekEditable(dept, weekRange.weekKey, ctx);

    const emp = await this.employees.findById(params.employeeId);
    if (!emp) {
      throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
    }

    const code = params.shiftCode.trim();
    const note = params.cellNote?.trim() || null;
    const now = this.clock.now().toISOString();

    if (params.resetToTemplate || !code) {
      await inAsyncTransaction(this.db, async () => {
        await this.workSchedules.deleteCellOverride(dept, emp.id, params.workDate);
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.WORK_SCHEDULE_CELL_UPDATED,
          { type: 'work_schedule_cell', id: `${dept}:${weekRange.weekKey}:${emp.employeeCode}:${params.workDate}` },
          {
            department: dept,
            weekKey: weekRange.weekKey,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            workDate: params.workDate,
            action: params.resetToTemplate ? 'RESET' : 'CLEAR',
          },
        );
      });
      this.onScheduleRangeChangedHook?.(dept, params.workDate, params.workDate);
      if (!options?.fromExternalSync && this.onCellChangesHook) {
        await this.onCellChangesHook([
          {
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            workDate: params.workDate,
            shiftCode: '',
            deleted: true,
            updatedAt: now,
          },
        ]);
      }
      return { deleted: true, shiftCode: '', cellNote: null };
    }

    await inAsyncTransaction(this.db, async () => {
      await this.workSchedules.upsertCellOverride({
        id: newId(),
        department: dept,
        employeeId: emp.id,
        workDate: params.workDate,
        shiftCode: code,
        cellNote: note,
        hasLunch: params.isManualMealOverride ? (params.hasLunch ?? null) : null,
        hasDinner: params.isManualMealOverride ? (params.hasDinner ?? null) : null,
        isManualMealOverride: Boolean(params.isManualMealOverride),
        updatedBy: ctx.adminId,
        createdAt: now,
        updatedAt: now,
      });
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_SCHEDULE_CELL_UPDATED,
        { type: 'work_schedule_cell', id: `${dept}:${weekRange.weekKey}:${emp.employeeCode}:${params.workDate}` },
        {
          department: dept,
          weekKey: weekRange.weekKey,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          workDate: params.workDate,
          shiftCode: code,
          cellNote: note,
        },
      );
    });

    this.onScheduleRangeChangedHook?.(dept, params.workDate, params.workDate);
    if (!options?.fromExternalSync && this.onCellChangesHook) {
      await this.onCellChangesHook([
        {
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          workDate: params.workDate,
          shiftCode: code,
          cellNote: note,
          hasLunch: params.isManualMealOverride ? (params.hasLunch ?? null) : null,
          hasDinner: params.isManualMealOverride ? (params.hasDinner ?? null) : null,
          isManualMealOverride: Boolean(params.isManualMealOverride),
          updatedAt: now,
        },
      ]);
    }
    return { shiftCode: code, cellNote: note };
  }

  async batchSetCells(
    params: {
      department: string;
      items: Array<{ employeeId: string; workDate: string }>;
      shiftCode: string;
      cellNote?: string | null;
      resetToTemplate?: boolean;
    },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<{ updatedCount: number }> {
    const dept = params.department.trim();
    const weekKeys = new Set(params.items.map((it) => getWorkScheduleWeekRangeForDate(it.workDate).weekKey));
    for (const wk of weekKeys) {
      await this.assertWeekEditable(dept, wk, ctx);
    }

    const code = params.shiftCode.trim();
    const note = params.cellNote?.trim() || null;
    const now = this.clock.now().toISOString();
    let updatedCount = 0;

    await inAsyncTransaction(this.db, async () => {
      for (const it of params.items) {
        if (params.resetToTemplate || !code) {
          await this.workSchedules.deleteCellOverride(dept, it.employeeId, it.workDate);
        } else {
          await this.workSchedules.upsertCellOverride({
            id: newId(),
            department: dept,
            employeeId: it.employeeId,
            workDate: it.workDate,
            shiftCode: code,
            cellNote: note,
            updatedBy: ctx.adminId,
            createdAt: now,
            updatedAt: now,
          });
        }
        updatedCount += 1;
      }

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_SCHEDULE_BATCH_UPDATED,
        { type: 'work_schedule_batch', id: `${dept}:${[...weekKeys].join(',')}` },
        {
          department: dept,
          weekKeys: [...weekKeys],
          shiftCode: code || '(RESET)',
          cellNote: note,
          count: updatedCount,
        },
      );
    });

    const dates = params.items.map((i) => i.workDate).sort();
    if (dates.length > 0) {
      this.onScheduleRangeChangedHook?.(dept, dates[0]!, dates[dates.length - 1]!);
    }
    if (!options?.fromExternalSync && this.onCellChangesHook && params.items.length > 0) {
      const empMap = await this.employees.findByIds(params.items.map((i) => i.employeeId));
      const events: WorkScheduleCellEventPayload[] = [];
      for (const it of params.items) {
        const emp = empMap.get(it.employeeId);
        if (!emp) continue;
        events.push({
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          workDate: it.workDate,
          shiftCode: params.resetToTemplate || !code ? '' : code,
          cellNote: params.resetToTemplate || !code ? null : note,
          deleted: Boolean(params.resetToTemplate || !code),
          updatedAt: now,
        });
      }
      if (events.length > 0) {
        await this.onCellChangesHook(events);
      }
    }
    return { updatedCount };
  }

  async rowFill(
    params: {
      department: string;
      employeeId: string;
      weekKey: string;
      mode: 'COPY_PREVIOUS_WEEK' | 'FILL_SHIFT_PATTERN' | 'CLEAR_ROW';
      workShiftCode?: string;
    },
    ctx: ActorContext,
  ): Promise<{ affected: number }> {
    const dept = params.department.trim();
    const weekRange = this.resolveWeekRange({ weekKey: params.weekKey });
    await this.assertWeekEditable(dept, weekRange.weekKey, ctx);

    const emp = await this.employees.findById(params.employeeId);
    if (!emp) throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');

    const now = this.clock.now().toISOString();
    let affected = 0;
    const changedEvents: WorkScheduleCellEventPayload[] = [];

    if (params.mode === 'CLEAR_ROW') {
      affected = await this.workSchedules.deleteCellOverridesForRange(
        dept,
        weekRange.weekStart,
        weekRange.weekEnd,
        emp.id,
      );
      for (const d of weekRange.dates) {
        changedEvents.push({
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          workDate: d,
          shiftCode: '',
          deleted: true,
          updatedAt: now,
        });
      }
    } else if (params.mode === 'FILL_SHIFT_PATTERN') {
      const shiftCode = (params.workShiftCode || 'HC').trim();
      await inAsyncTransaction(this.db, async () => {
        for (let i = 0; i < 7; i += 1) {
          const d = weekRange.dates[i]!;
          const code = i === 6 ? 'NT' : shiftCode;
          await this.workSchedules.upsertCellOverride({
            id: newId(),
            department: dept,
            employeeId: emp.id,
            workDate: d,
            shiftCode: code,
            cellNote: null,
            updatedBy: ctx.adminId,
            createdAt: now,
            updatedAt: now,
          });
          changedEvents.push({
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            workDate: d,
            shiftCode: code,
            cellNote: null,
            updatedAt: now,
          });
          affected += 1;
        }
      });
    } else if (params.mode === 'COPY_PREVIOUS_WEEK') {
      const prevDate = addDaysIso(weekRange.weekStart, -7);
      const prevWeek = this.getWeekView({ department: dept, date: prevDate });
      const resolvedPrev = await prevWeek;
      const prevRow = resolvedPrev.rows.find((r) => r.employeeId === emp.id);
      if (prevRow) {
        await inAsyncTransaction(this.db, async () => {
          for (let i = 0; i < 7; i += 1) {
            const code = prevRow.cells[i]?.effectiveValue?.trim() ?? '';
            if (!code) continue;
            const d = weekRange.dates[i]!;
            await this.workSchedules.upsertCellOverride({
              id: newId(),
              department: dept,
              employeeId: emp.id,
              workDate: d,
              shiftCode: code,
              cellNote: null,
              updatedBy: ctx.adminId,
              createdAt: now,
              updatedAt: now,
            });
            changedEvents.push({
              employeeCode: emp.employeeCode,
              fullName: emp.fullName,
              workDate: d,
              shiftCode: code,
              cellNote: null,
              updatedAt: now,
            });
            affected += 1;
          }
        });
      }
    }

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.WORK_SCHEDULE_ROW_FILLED,
      { type: 'work_schedule_row', id: `${dept}:${weekRange.weekKey}:${emp.employeeCode}` },
      { department: dept, weekKey: weekRange.weekKey, mode: params.mode, affected },
    );
    if (this.onCellChangesHook && changedEvents.length > 0) {
      await this.onCellChangesHook(changedEvents);
    }
    this.onScheduleRangeChangedHook?.(dept, weekRange.weekStart, weekRange.weekEnd);
    return { affected };
  }

  async bulkFill(
    params: {
      department: string;
      weekKey: string;
      mode: 'COPY_PREVIOUS_WEEK' | 'CLEAR_WEEK';
    },
    ctx: ActorContext,
  ): Promise<{ affected: number }> {
    const dept = params.department.trim();
    const weekRange = this.resolveWeekRange({ weekKey: params.weekKey });
    await this.assertWeekEditable(dept, weekRange.weekKey, ctx);

    let affected = 0;
    const now = this.clock.now().toISOString();
    const changedEvents: WorkScheduleCellEventPayload[] = [];

    if (params.mode === 'CLEAR_WEEK') {
      const existingOverrides = await this.workSchedules.listCellOverridesForRange(
        dept,
        weekRange.weekStart,
        weekRange.weekEnd,
      );
      const empMap = await this.employees.findByIds(existingOverrides.map((o) => o.employeeId));
      affected = await this.workSchedules.deleteCellOverridesForRange(
        dept,
        weekRange.weekStart,
        weekRange.weekEnd,
      );
      for (const ov of existingOverrides) {
        const emp = empMap.get(ov.employeeId);
        if (!emp) continue;
        changedEvents.push({
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          workDate: ov.workDate,
          shiftCode: '',
          deleted: true,
          updatedAt: now,
        });
      }
    } else if (params.mode === 'COPY_PREVIOUS_WEEK') {
      const prevDate = addDaysIso(weekRange.weekStart, -7);
      const prevView = await this.getWeekView({ department: dept, date: prevDate });
      await inAsyncTransaction(this.db, async () => {
        for (const r of prevView.rows) {
          if (!r.employeeId) continue;
          for (let i = 0; i < 7; i += 1) {
            const cell = r.cells[i];
            if (!cell || !cell.effectiveValue.trim()) continue;
            const d = weekRange.dates[i]!;
            const code = cell.effectiveValue.trim();
            const note = cell.cellNote ?? null;
            await this.workSchedules.upsertCellOverride({
              id: newId(),
              department: dept,
              employeeId: r.employeeId,
              workDate: d,
              shiftCode: code,
              cellNote: note,
              updatedBy: ctx.adminId,
              createdAt: now,
              updatedAt: now,
            });
            changedEvents.push({
              employeeCode: r.employeeCode,
              fullName: r.fullName,
              workDate: d,
              shiftCode: code,
              cellNote: note,
              updatedAt: now,
            });
            affected += 1;
          }
        }
      });
    }

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.WORK_SCHEDULE_BULK_FILLED,
      { type: 'work_schedule_week', id: `${dept}:${weekRange.weekKey}` },
      { department: dept, weekKey: weekRange.weekKey, mode: params.mode, affected },
    );
    if (this.onCellChangesHook && changedEvents.length > 0) {
      await this.onCellChangesHook(changedEvents);
    }
    this.onScheduleRangeChangedHook?.(dept, weekRange.weekStart, weekRange.weekEnd);
    return { affected };
  }

  async setWeekLock(
    params: {
      department: string;
      weekKey: string;
      isLocked: boolean;
      reason?: string | null;
    },
    ctx: ActorContext,
  ): Promise<{ isLocked: boolean; status: 'LOCKED' | 'UNLOCKED'; reason: string | null }> {
    const dept = params.department.trim();
    const weekRange = this.resolveWeekRange({ weekKey: params.weekKey });
    const status = params.isLocked ? 'LOCKED' : 'UNLOCKED';

    if (this.hrmLocks) {
      const res = await this.hrmLocks.setWeekLock(
        { department: dept, weekKey: weekRange.weekKey, status, reason: params.reason ?? null },
        ctx,
      );
      return { isLocked: res.isLocked, status, reason: res.reason };
    }

    if (ctx.actorType === 'ADMIN' && ctx.role === 'DEPARTMENT_MANAGER') {
      throw new ForbiddenError(
        'Chỉ Admin chính (SUPER_ADMIN) mới có quyền khóa hoặc mở khóa tuần lịch.',
        'LOCK_MANAGEMENT_FORBIDDEN',
      );
    }

    const now = this.clock.now().toISOString();
    const cleanReason = params.reason?.trim() || null;

    await this.workSchedules.upsertWeekLock({
      id: newId(),
      department: dept,
      weekKey: weekRange.weekKey,
      isLocked: params.isLocked,
      status,
      reason: cleanReason,
      updatedBy: ctx.adminId,
      createdAt: now,
      updatedAt: now,
    });

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.WORK_SCHEDULE_WEEK_LOCKED,
      { type: 'work_schedule_week', id: `${dept}:${weekRange.weekKey}` },
      { department: dept, weekKey: weekRange.weekKey, isLocked: params.isLocked, status, reason: cleanReason },
    );

    return { isLocked: params.isLocked, status, reason: cleanReason };
  }

  async listAuditLogs(department: string, weekKey?: string, limit = 100) {
    const all = await this.audit.list({ limit: Math.min(300, Math.max(20, limit * 2)) });
    return all
      .filter((log) => {
        if (!log.action.startsWith('WORK_SCHEDULE_')) return false;
        const details = log.details as Record<string, unknown> | null;
        if (department && details?.department && String(details.department).toLowerCase() !== department.toLowerCase()) {
          return false;
        }
        if (weekKey) {
          const wk = details?.weekKey;
          const wks = Array.isArray(details?.weekKeys) ? details.weekKeys : [];
          if (wk !== weekKey && !wks.includes(weekKey)) return false;
        }
        return true;
      })
      .slice(0, limit);
  }

  async importWeekFromExcel(
    params: {
      department: string;
      weekKey?: string;
      fileName: string;
      buffer: Buffer;
    },
    ctx: ActorContext,
  ): Promise<{ weekKey: string; updatedCells: number; matchedEmployees: number; unmatchedNames: string[] }> {
    const dept = params.department.trim();
    assertValidXlsxBuffer(params.buffer, { maxBytes: MAX_UPLOAD_BYTES, label: 'Excel' });

    const { parsed, dates } = await extractWeeklyImportDates(params.buffer);
    const validDates = dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
    const weekRange = params.weekKey
      ? this.resolveWeekRange({ weekKey: params.weekKey })
      : validDates.length >= 1
        ? getWorkScheduleWeekRangeForDate(validDates[0]!)
        : null;

    if (!weekRange) {
      throw new ValidationError('Không xác định được tuần làm việc từ file Excel tải lên.');
    }

    await this.assertWeekEditable(dept, weekRange.weekKey, ctx);

    const activeEmployees = (await this.employees.search({ department: dept, limit: 5000, offset: 0 })).items.filter(
      (e) => e.isActive,
    );
    const empByCode = new Map(activeEmployees.map((e) => [normalizeEmployeeCodeKey(e.employeeCode), e]));
    const empByName = new Map(activeEmployees.map((e) => [normalizeEmployeeNameKey(e.fullName), e]));

    const now = this.clock.now().toISOString();
    let updatedCells = 0;
    let matchedEmployees = 0;
    const unmatchedNames: string[] = [];
    const changedEvents: WorkScheduleCellEventPayload[] = [];

    await inAsyncTransaction(this.db, async () => {
      for (const row of parsed.rows) {
        const emp =
          (!isNewEmployeePlaceholder(row.employeeCode)
            ? empByCode.get(normalizeEmployeeCodeKey(row.employeeCode))
            : undefined) ?? empByName.get(normalizeEmployeeNameKey(row.fullName));

        if (!emp) {
          unmatchedNames.push(row.fullName);
          continue;
        }
        matchedEmployees += 1;

        for (let i = 0; i < 7; i += 1) {
          const dateIso = (dates[i] && /^\d{4}-\d{2}-\d{2}$/.test(dates[i]!))
            ? dates[i]!
            : weekRange.dates[i]!;
          const code = (row.defaultShifts[i]?.value ?? '').trim();
          if (!code) continue;
          const note = row.defaultNote || null;
          await this.workSchedules.upsertCellOverride({
            id: newId(),
            department: dept,
            employeeId: emp.id,
            workDate: dateIso,
            shiftCode: code,
            cellNote: note,
            updatedBy: ctx.adminId,
            createdAt: now,
            updatedAt: now,
          });
          changedEvents.push({
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            workDate: dateIso,
            shiftCode: code,
            cellNote: note,
            updatedAt: now,
          });
          updatedCells += 1;
        }
      }

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.WORK_SCHEDULE_WEEK_IMPORTED,
      { type: 'work_schedule_week', id: `${dept}:${weekRange.weekKey}` },
      {
        department: dept,
        weekKey: weekRange.weekKey,
        fileName: params.fileName,
        matchedEmployees,
        updatedCells,
        unmatchedCount: unmatchedNames.length,
      },
    );
    });

    if (this.onCellChangesHook && changedEvents.length > 0) {
      await this.onCellChangesHook(changedEvents);
    }
    await this.syncWeekCopy(dept, weekRange.weekKey, ctx).catch((err) => {
      workScheduleLogger.warn({ err, weekKey: weekRange.weekKey }, 'Failed to regenerate week copy after import');
    });
    this.onScheduleRangeChangedHook?.(dept, weekRange.weekStart, weekRange.weekEnd);

    return { weekKey: weekRange.weekKey, updatedCells, matchedEmployees, unmatchedNames };
  }
}
