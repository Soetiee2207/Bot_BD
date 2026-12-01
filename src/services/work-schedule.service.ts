import fs from 'node:fs';
import path from 'node:path';
import { inImmediateTransaction, type Db } from '../database/connection.js';
import { todayIn } from '../domain/calendar.js';
import type { LeaveRequest, WorkScheduleTemplate } from '../domain/entities.js';
import type { LeaveSession, LeaveType } from '../domain/leave.js';
import {
  buildLeaveOverridesMap,
  buildWeeklyScheduleCopy,
  isNewEmployeePlaceholder,
  normalizeEmployeeCodeKey,
  normalizeEmployeeNameKey,
  parseWorkScheduleTemplate,
  type ApprovedLeaveWithEmployee,
  type ParsedWorkScheduleTemplate,
} from '../integrations/work-schedules/work-schedule.excel.js';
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
import { newId } from '../shared/ids.js';
import { createLogger } from '../shared/logger.js';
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
  swappedBgColor?: string | null;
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

  constructor(
    private readonly db: Db,
    private readonly workSchedules: WorkScheduleRepository,
    private readonly employees: EmployeeRepository,
    private readonly leaveRequests: LeaveRequestRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: {
      storageDir: string;
      businessTimezone: string;
    },
  ) {}

  resolveWeekRange(params?: { weekKey?: string; date?: string }): WorkScheduleWeekRange {
    if (params?.weekKey) {
      return parseIsoWeekKeyToRange(params.weekKey);
    }
    const targetDate = params?.date ?? todayIn(this.options.businessTimezone, this.clock.now());
    return getWorkScheduleWeekRangeForDate(targetDate);
  }

  private summarizeTemplate(tpl: WorkScheduleTemplate): WorkScheduleTemplateSummary {
    const parsed = JSON.parse(tpl.parsedGridJson) as ParsedWorkScheduleTemplate;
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

  listTemplates(department?: string): WorkScheduleTemplateSummary[] {
    return this.workSchedules.listActiveTemplates(department).map((t) => this.summarizeTemplate(t));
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
    if (fileBuffer.length === 0) {
      throw new ValidationError('Nội dung file Excel rỗng.');
    }
    if (fileBuffer.length > MAX_UPLOAD_BYTES) {
      throw new ValidationError('Kích thước file Excel vượt quá giới hạn 10MB.');
    }

    const parsed = await parseWorkScheduleTemplate(fileBuffer);
    const id = newId();
    const safeDept = sanitizePathSegment(department);
    const templatesDir = path.resolve(this.options.storageDir, 'templates', safeDept);
    fs.mkdirSync(templatesDir, { recursive: true });
    const filePath = path.join(templatesDir, `${id}.xlsx`);

    // Store raw uploaded Excel untouched (read-only master template)
    fs.writeFileSync(filePath, fileBuffer);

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

      inImmediateTransaction(this.db, () => {
        this.workSchedules.deactivateByDepartment(department, now);
        this.workSchedules.insertTemplate(template);
        this.workSchedules.deleteWeeksByDepartment(department);
        this.workSchedules.replaceDepartmentPositions(department, distinctPositions, now);

        // Sync employees.position for matching department employees
        const deptEmployees = this.employees.search({
          department,
          limit: 5000,
          offset: 0,
        }).items;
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
              this.employees.updatePositionById(matchedEmp.id, cleanPos, now);
            }
          }
        }

        this.audit.record(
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
      fs.rmSync(filePath, { force: true });
      throw err;
    }

    return this.summarizeTemplate(template);
  }

  private getApprovedLeavesForDepartmentWeek(
    department: string,
    weekRange: WorkScheduleWeekRange,
  ): ApprovedLeaveWithEmployee[] {
    const allApproved = this.leaveRequests.list({
      status: 'APPROVED',
      department,
      from: weekRange.weekStart,
      to: weekRange.weekEnd,
      limit: 5000,
      offset: 0,
    }).items;

    const empCache = new Map<string, { employeeCode: string; fullName: string }>();
    const results: ApprovedLeaveWithEmployee[] = [];

    for (const req of allApproved) {
      let info = empCache.get(req.employeeId);
      if (!info) {
        const emp = this.employees.findById(req.employeeId);
        if (!emp) continue;
        info = { employeeCode: emp.employeeCode, fullName: emp.fullName };
        empCache.set(req.employeeId, info);
      }
      results.push({
        request: req,
        employeeCode: info.employeeCode,
        fullName: info.fullName,
      });
    }

    return results;
  }

  async getWeekView(params: {
    department: string;
    weekKey?: string;
    date?: string;
  }): Promise<WorkScheduleWeekViewResponse> {
    await this.flushPendingSyncs();
    const weekRange = this.resolveWeekRange({ weekKey: params.weekKey, date: params.date });
    const tpl = this.workSchedules.findActiveTemplateByDepartment(params.department);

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

    const parsed = JSON.parse(tpl.parsedGridJson) as ParsedWorkScheduleTemplate;
    const approvedLeaves = this.getApprovedLeavesForDepartmentWeek(tpl.department, weekRange);
    const { overridesByRowDay, totalsByRow, weeklySwapsByRowDay } = buildLeaveOverridesMap(
      parsed,
      weekRange,
      approvedLeaves,
    );

    const rows: WorkScheduleRowView[] = parsed.rows.map((r) => {
      const totals = totalsByRow.get(r.rowNumber) ?? { totalNb: 0, totalNp: 0 };
      const cells: WorkScheduleDayCellView[] = weekRange.dates.map((date, dayIdx) => {
        const base = r.defaultShifts[dayIdx] ?? {
          value: '',
          bgColor: null,
          textColor: null,
          bold: false,
        };
        const cellKey = `${r.rowNumber}:${dayIdx}`;
        const override = overridesByRowDay.get(cellKey);
        const weeklySwap = weeklySwapsByRowDay.get(cellKey);
        return {
          date,
          defaultValue: base.value,
          defaultBgColor: base.bgColor,
          defaultTextColor: base.textColor,
          defaultBold: base.bold,
          effectiveValue: override
            ? override.symbol
            : weeklySwap
              ? weeklySwap.shift.value
              : base.value,
          isOverridden: Boolean(override),
          ...(weeklySwap
            ? {
                isWeeklySwapped: true,
                swappedBgColor: weeklySwap.shift.bgColor,
              }
            : {}),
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
        cells,
      };
    });

    const weekRecord = this.workSchedules.findWeek(tpl.department, weekRange.weekKey);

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
    const tpl = this.workSchedules.findActiveTemplateByDepartment(department);
    if (!tpl) {
      throw new NotFoundError(
        `Phòng ban "${department}" chưa có mẫu lịch làm việc cố định.`,
        'WORK_SCHEDULE_TEMPLATE_NOT_FOUND',
      );
    }
    if (!fs.existsSync(tpl.filePath)) {
      throw new NotFoundError(
        'Không tìm thấy file Excel mẫu gốc trên máy chủ.',
        'WORK_SCHEDULE_TEMPLATE_FILE_MISSING',
      );
    }

    const weekRange = this.resolveWeekRange({ weekKey });
    const parsed = JSON.parse(tpl.parsedGridJson) as ParsedWorkScheduleTemplate;
    const approvedLeaves = this.getApprovedLeavesForDepartmentWeek(tpl.department, weekRange);

    const buffer = await buildWeeklyScheduleCopy({
      templateFilePath: tpl.filePath,
      parsedTemplate: parsed,
      weekRange,
      approvedLeaves,
    });

    const safeDept = sanitizePathSegment(tpl.department);
    const copiesDir = path.resolve(this.options.storageDir, 'copies');
    fs.mkdirSync(copiesDir, { recursive: true });
    const fileName = `Lich_Lam_Viec_${safeDept}_${weekRange.weekKey}.xlsx`;
    const copyFilePath = path.join(copiesDir, `${safeDept}_${weekRange.weekKey}.xlsx`);
    const tmpPath = path.join(copiesDir, `.tmp-${newId()}.xlsx`);

    fs.writeFileSync(tmpPath, buffer);
    fs.renameSync(tmpPath, copyFilePath);

    const now = this.clock.now().toISOString();
    inImmediateTransaction(this.db, () => {
      this.workSchedules.upsertWeek({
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
      this.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_SCHEDULE_WEEK_SYNCED,
        { type: 'work_schedule_week', id: `${safeDept}:${weekRange.weekKey}` },
        {
          department: tpl.department,
          weekKey: weekRange.weekKey,
          approvedLeaveCount: approvedLeaves.length,
        },
      );
    });

    return { filePath: copyFilePath, fileName, lastSyncedAt: now };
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
    const emp = this.employees.findById(leaveRequest.employeeId);
    if (!emp || !emp.department) return;
    const tpl = this.workSchedules.findActiveTemplateByDepartment(emp.department);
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
  }

  async flushPendingSyncs(): Promise<void> {
    while (this.pendingSyncs.size > 0) {
      await Promise.allSettled([...this.pendingSyncs]);
    }
  }
}
