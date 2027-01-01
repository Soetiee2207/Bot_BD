import { z } from 'zod';
import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import { todayIn } from '../domain/calendar.js';
import { sameDepartment } from '../domain/department.js';
import type {
  CompHourTransaction,
  Employee,
  EmployeeCompHoursSummary,
  LeaveRequest,
  OvertimeRecord,
  OvertimeStatus,
} from '../domain/entities.js';
import { isCompHoursEnforced } from '../domain/comp-hours-policy.js';
import { formatCompHoursNumber } from '../domain/leave.js';
import {
  calculateOvertimeHours,
  formatOvertimeTimeRange,
  normalizeOvertimeClockToken,
} from '../domain/overtime-time.js';
import { buildOvertimeExcelBuffer } from '../integrations/overtime/overtime.excel.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type {
  OvertimeRepository,
  OvertimeSortBy,
  OvertimeSortDir,
  OvertimeSummaryStats,
} from '../repositories/overtime.repository.js';
import type { Clock } from '../shared/clock.js';
import {
  AppError,
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { employeeCodeSchema, isoDateSchema, paginationSchema, parseOrThrow } from '../validators/common.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { HrmLockService } from './hrm-lock.service.js';
import type { OvertimeSyncItemPayload } from '../integrations/hrm-sync/hrm-sync.types.js';

const overtimeClockStringSchema = z.string().trim().min(1).max(10);

const overtimeBatchCreateSchema = z.object({
  employeeCodes: z.array(employeeCodeSchema).min(1, 'Cần ít nhất 1 mã nhân viên.').max(100),
  workDate: isoDateSchema,
  startTime: overtimeClockStringSchema.nullish(),
  endTime: overtimeClockStringSchema.nullish(),
  hours: z.coerce
    .number({ error: 'Số giờ tăng ca phải là số.' })
    .positive('Số giờ tăng ca phải lớn hơn 0.')
    .max(24, 'Số giờ tăng ca tối đa 24 giờ mỗi ngày.')
    .optional(),
  workDescription: z.string().trim().min(1, 'Nội dung công việc tăng ca là bắt buộc.').max(500),
  recordedByEmployeeId: z.string().trim().min(1).nullish(),
  source: z.enum(['ZALO', 'ADMIN']).default('ADMIN'),
  sourceMessageId: z.string().trim().min(1).max(200).nullish(),
  zaloGroupId: z.string().trim().min(1).max(64).nullish(),
  zaloBotId: z.string().trim().min(1).max(64).nullish(),
});

const overtimeStatusFilterSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'PROCESSED']);
const overtimeSourceSchema = z.enum(['ZALO', 'ADMIN']);
const overtimeExportStatusSchema = z.enum(['all', 'unexported', 'exported']);
const overtimeSortBySchema = z.enum(['workDate', 'hours', 'createdAt', 'employeeName']);
const overtimeSortDirSchema = z.enum(['asc', 'desc']);

const overtimeListQuerySchema = paginationSchema.extend({
  employeeId: z.string().trim().max(64).optional(),
  status: overtimeStatusFilterSchema.optional(),
  teamName: z.string().trim().max(120).optional(),
  position: z.string().trim().max(150).optional(),
  source: overtimeSourceSchema.optional(),
  search: z.string().trim().max(200).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  exportStatus: overtimeExportStatusSchema.optional(),
  sortBy: overtimeSortBySchema.optional(),
  sortDir: overtimeSortDirSchema.optional(),
});

const overtimeExportQuerySchema = z.object({
  employeeId: z.string().trim().max(64).optional(),
  teamName: z.string().trim().max(120).optional(),
  position: z.string().trim().max(150).optional(),
  source: overtimeSourceSchema.optional(),
  search: z.string().trim().max(200).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  onlyUnexported: z.enum(['true', 'false']).optional(),
  markExported: z.enum(['true', 'false']).optional(),
});

const overtimeResetExportSchema = z.object({
  ids: z
    .array(z.string().trim().min(1, 'ID bản ghi tăng ca không hợp lệ.').max(64))
    .min(1, 'Vui lòng chọn ít nhất một bản ghi tăng ca.')
    .max(200, 'Chỉ có thể đặt lại tối đa 200 bản ghi mỗi lần.'),
});

const overtimeRejectSchema = z.object({
  rejectionReason: z
    .string({ error: 'Vui lòng nhập lý do từ chối.' })
    .trim()
    .min(1, 'Vui lòng nhập lý do từ chối.')
    .max(500, 'Lý do từ chối tối đa 500 ký tự.'),
});

const overtimeBatchApproveSchema = z.object({
  ids: z
    .array(z.string().trim().min(1, 'ID bản ghi tăng ca không hợp lệ.').max(64))
    .min(1, 'Vui lòng chọn ít nhất một bản ghi tăng ca.')
    .max(200, 'Chỉ có thể duyệt tối đa 200 bản ghi mỗi lần.'),
});

const compHourAdjustSchema = z.object({
  deltaHours: z.coerce
    .number({ error: 'Số giờ điều chỉnh phải là số.' })
    .refine((v) => Number.isFinite(v) && v !== 0, 'Số giờ điều chỉnh phải khác 0.')
    .refine((v) => Math.abs(v) <= 200, 'Số giờ điều chỉnh không vượt quá ±200 giờ.'),
  reason: z.string().trim().min(1, 'Lý do điều chỉnh là bắt buộc.').max(500),
});

const overtimeUpdateSchema = z.object({
  workDate: isoDateSchema.optional(),
  startTime: overtimeClockStringSchema.nullish(),
  endTime: overtimeClockStringSchema.nullish(),
  hours: z.coerce
    .number({ error: 'Số giờ tăng ca phải là số.' })
    .positive('Số giờ tăng ca phải lớn hơn 0.')
    .max(24, 'Số giờ tăng ca tối đa 24 giờ mỗi ngày.')
    .optional(),
  workDescription: z.string().trim().min(1, 'Nội dung công việc tăng ca là bắt buộc.').max(500).optional(),
});

export interface OvertimeRecordOutcome {
  employee: Employee;
  record: OvertimeRecord;
  balance: EmployeeCompHoursSummary;
  duplicate: boolean;
}

export class OvertimeService {
  private syncHook: ((employeeId: string, dates: string[]) => void) | null = null;
  private onHrmSyncHook: ((items: OvertimeSyncItemPayload[]) => Promise<void> | void) | null = null;
  private onExportedHook: (() => void) | null = null;

  constructor(
    private readonly db: AsyncDb,
    private readonly overtimeRepo: OvertimeRepository,
    private readonly employees: EmployeeRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly hrmLocks?: HrmLockService,
  ) {}

  setSyncHook(hook: (employeeId: string, dates: string[]) => void): void {
    this.syncHook = hook;
  }

  setOnHrmSyncHook(
    hook: ((items: OvertimeSyncItemPayload[]) => Promise<void> | void) | null,
  ): void {
    this.onHrmSyncHook = hook;
  }

  setOnExportedHook(hook: (() => void) | null): void {
    this.onExportedHook = hook;
  }

  private async emitHrmSync(items: OvertimeSyncItemPayload[]): Promise<void> {
    if (!this.onHrmSyncHook || items.length === 0) return;
    await this.onHrmSyncHook(items);
  }

  private notifySync(employeeId: string, dates: string[]): void {
    if (!this.syncHook || dates.length === 0) return;
    const unique = [...new Set(dates.filter(Boolean))];
    if (unique.length === 0) return;
    try {
      this.syncHook(employeeId, unique);
    } catch {
      // Sync hooks are best-effort and must never fail the primary transaction
    }
  }

  async getBalance(employeeId: string): Promise<EmployeeCompHoursSummary> {
    return this.overtimeRepo.getBalance(employeeId);
  }

  async getBalancesMap(employeeIds: string[]): Promise<Map<string, EmployeeCompHoursSummary>> {
    return this.overtimeRepo.getBalancesMap(employeeIds);
  }

  async getEmployeeCompHourDetail(employeeId: string): Promise<{
    summary: EmployeeCompHoursSummary;
    transactions: CompHourTransaction[];
  }> {
    const emp = await this.employees.findById(employeeId);
    if (!emp) {
      throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
    }
    return {
      summary: await this.overtimeRepo.getBalance(employeeId),
      transactions: await this.overtimeRepo.listTransactions(employeeId),
    };
  }

  async listRecords(
    rawQuery: unknown,
    options?: { departmentScope?: string | null },
  ): Promise<{
    items: Array<OvertimeRecord & { employee: Employee | null }>;
    total: number;
    page: number;
    limit: number;
    summary: OvertimeSummaryStats;
    pendingTotal: number;
  }> {
    const q = parseOrThrow(overtimeListQuerySchema, rawQuery ?? {});
    const department = options?.departmentScope?.trim() || undefined;
    const baseFilter = {
      employeeId: q.employeeId?.trim() || undefined,
      department,
      teamName: q.teamName?.trim() || undefined,
      position: q.position?.trim() || undefined,
      source: q.source,
      search: q.search?.trim() || undefined,
      from: q.from,
      to: q.to,
      exportStatus: q.exportStatus,
    };

    const [{ items, total }, summary, pendingTotal] = await Promise.all([
      this.overtimeRepo.listRecords({
        ...baseFilter,
        status: q.status,
        sortBy: (q.sortBy ?? 'workDate') as OvertimeSortBy,
        sortDir: (q.sortDir ?? 'desc') as OvertimeSortDir,
        limit: q.limit,
        offset: (q.page - 1) * q.limit,
      }),
      this.overtimeRepo.getSummary(baseFilter),
      this.overtimeRepo.countPending(department),
    ]);

    const empMap = await this.employees.findByIds(items.map((rec) => rec.employeeId));
    const enriched: Array<OvertimeRecord & { employee: Employee | null }> = items.map((rec) => ({
      ...rec,
      employee: empMap.get(rec.employeeId) ?? null,
    }));
    return { items: enriched, total, page: q.page, limit: q.limit, summary, pendingTotal };
  }

  async exportExcel(
    rawQuery: unknown,
    options?: {
      departmentScope?: string | null;
      businessTimezone?: string;
      actorId?: string | null;
    },
  ): Promise<{ buffer: Buffer; fileName: string; rowCount: number }> {
    const q = parseOrThrow(overtimeExportQuerySchema, rawQuery ?? {});
    if (q.from && q.to && q.from > q.to) {
      throw new ValidationError('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
    }

    const onlyUnexported = q.onlyUnexported === 'true';
    const shouldMarkExported = q.markExported !== 'false';

    const department = options?.departmentScope?.trim() || undefined;
    const { items } = await this.overtimeRepo.listRecords({
      employeeId: q.employeeId?.trim() || undefined,
      status: 'APPROVED',
      department,
      teamName: q.teamName?.trim() || undefined,
      position: q.position?.trim() || undefined,
      source: q.source,
      search: q.search?.trim() || undefined,
      from: q.from,
      to: q.to,
      exportStatus: onlyUnexported ? 'unexported' : 'all',
      limit: 5000,
      offset: 0,
    });

    if (onlyUnexported && items.length === 0) {
      throw new ValidationError(
        'Không có dữ liệu đã duyệt nào chưa xuất Excel trong bộ lọc hiện tại.',
        undefined,
        'NO_UNEXPORTED_RECORDS',
      );
    }

    const empMap = await this.employees.findByIds(items.map((rec) => rec.employeeId));
    const enriched: Array<{ rec: OvertimeRecord; employee: Employee | null }> = items.map((rec) => ({
      rec,
      employee: empMap.get(rec.employeeId) ?? null,
    }));
    enriched.sort((a, b) => {
        const byDate = a.rec.workDate.localeCompare(b.rec.workDate);
        if (byDate !== 0) return byDate;
        const teamA = a.employee?.teamName ?? '';
        const teamB = b.employee?.teamName ?? '';
        const byTeam = teamA.localeCompare(teamB, 'vi');
        if (byTeam !== 0) return byTeam;
        const nameA = a.employee?.fullName ?? a.rec.employeeId;
        const nameB = b.employee?.fullName ?? b.rec.employeeId;
        const byName = nameA.localeCompare(nameB, 'vi');
        if (byName !== 0) return byName;
        return (a.rec.startTime ?? '').localeCompare(b.rec.startTime ?? '');
      });

    const today = todayIn(options?.businessTimezone ?? 'Asia/Ho_Chi_Minh', this.clock.now());
    const departmentLabel = options?.departmentScope?.trim()
      ? options.departmentScope.trim()
      : 'Bộ phận Bảo dưỡng';
    const buffer = await buildOvertimeExcelBuffer({
      departmentLabel,
      fromDate: q.from,
      toDate: q.to,
      generatedDateIso: today,
      rows: enriched.map(({ rec, employee }) => ({
        workDate: rec.workDate,
        fullName: employee?.fullName ?? rec.employeeId,
        position: employee?.position ?? '',
        teamName: employee?.teamName ?? '',
        startTime: rec.startTime,
        endTime: rec.endTime,
        hours: rec.hours,
        workDescription: rec.workDescription,
      })),
    });

    if (shouldMarkExported && enriched.length > 0) {
      const idsToMark = enriched
        .filter(({ rec }) => !rec.exportedAt)
        .map(({ rec }) => rec.id);
      if (idsToMark.length > 0) {
        const nowIso = this.clock.now().toISOString();
        await inAsyncTransaction(this.db, async () => {
          const marked = await this.overtimeRepo.markExported(idsToMark, nowIso, options?.actorId ?? null);
          if (marked > 0 && this.onExportedHook) {
            const hook = this.onExportedHook;
            this.db.afterCommit(() => hook());
          }
        });
      }
    }

    const rangePart =
      q.from && q.to
        ? `${q.from}_den_${q.to}`
        : q.from
          ? `tu_${q.from}`
          : q.to
            ? `den_${q.to}`
            : today;
    const fileName = `Bang_Tang_Ca_BD_${rangePart}.xlsx`;

    return { buffer, fileName, rowCount: enriched.length };
  }

  async resetExportStatus(rawInput: unknown, ctx: ActorContext, options?: { departmentScope?: string | null }): Promise<number> {
    const { ids } = parseOrThrow(overtimeResetExportSchema, rawInput);
    const uniqueIds = Array.from(new Set(ids));
    const scope = options?.departmentScope?.trim() || null;

    return inAsyncTransaction(this.db, async () => {
      if (scope) {
        for (const id of uniqueIds) {
          const rec = await this.overtimeRepo.findById(id);
          if (!rec) {
            throw new NotFoundError('Không tìm thấy bản ghi tăng ca.', 'OVERTIME_NOT_FOUND');
          }
          const emp = await this.employees.findById(rec.employeeId);
          if (!sameDepartment(emp?.department, scope)) {
            throw new ForbiddenError('Bạn không có quyền thao tác bản ghi thuộc phòng ban khác.');
          }
        }
      }
      const resetCount = await this.overtimeRepo.resetExported(uniqueIds);
      if (resetCount > 0) {
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.OVERTIME_EXPORT_RESET,
          { type: 'overtime_record', id: uniqueIds.length === 1 ? uniqueIds[0]! : 'batch' },
          { ids: uniqueIds, resetCount },
        );
      }
      return resetCount;
    });
  }

  async recordBatch(
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<{
    succeeded: OvertimeRecordOutcome[];
    failed: Array<{ employeeCode: string; reason: string }>;
  }> {
    const input = parseOrThrow(overtimeBatchCreateSchema, rawInput);
    const hasStart = typeof input.startTime === 'string' && input.startTime.length > 0;
    const hasEnd = typeof input.endTime === 'string' && input.endTime.length > 0;
    if (hasStart !== hasEnd) {
      throw new ValidationError('Cần nhập đầy đủ cả giờ bắt đầu và giờ kết thúc tăng ca (vd: 17:00 - 21:00).');
    }

    let startTime: string | null = null;
    let endTime: string | null = null;
    let hours: number;

    if (hasStart && hasEnd) {
      startTime = normalizeOvertimeClockToken(input.startTime!, { allow24: false, allowBareHour: false });
      endTime = normalizeOvertimeClockToken(input.endTime!, { allow24: true, allowBareHour: false });
      if (!startTime || !endTime) {
        throw new ValidationError('Định dạng giờ tăng ca không hợp lệ (dùng HH:MM, vd: 17:00 và 21:00).');
      }
      const computed = calculateOvertimeHours(startTime, endTime);
      if (computed === null) {
        throw new ValidationError('Khung giờ tăng ca không hợp lệ (giờ kết thúc phải khác giờ bắt đầu).');
      }
      hours = computed;
    } else if (input.hours !== undefined) {
      hours = Math.round(input.hours * 100) / 100;
    } else {
      throw new ValidationError('Cần nhập khung giờ tăng ca (từ giờ - đến giờ) hoặc số giờ tăng ca.');
    }

    const result = await inAsyncTransaction(this.db, async () => {
      const now = this.clock.now().toISOString();
      const seenCodes = new Set<string>();
      const succeeded: OvertimeRecordOutcome[] = [];
      const failed: Array<{ employeeCode: string; reason: string }> = [];

      for (const rawCode of input.employeeCodes) {
        const codeKey = rawCode.trim().toLowerCase();
        if (seenCodes.has(codeKey)) continue;
        seenCodes.add(codeKey);

        const employee = await this.employees.findByCode(rawCode);
        if (!employee) {
          failed.push({ employeeCode: rawCode, reason: `Không tìm thấy nhân viên mã ${rawCode}.` });
          continue;
        }
        if (!employee.isActive) {
          failed.push({
            employeeCode: employee.employeeCode,
            reason: `Nhân viên ${employee.employeeCode} đang ngừng hoạt động.`,
          });
          continue;
        }

        if (this.hrmLocks) {
          await this.hrmLocks.assertOvertimePeriodUnlocked(
            employee.department?.trim() || 'BD',
            input.workDate,
          );
        }

        if (input.sourceMessageId) {
          const existing = await this.overtimeRepo.findBySourceMessageAndEmployee(
            input.source,
            input.sourceMessageId,
            employee.id,
          );
          if (existing) {
            succeeded.push({
              employee,
              record: existing,
              balance: await this.overtimeRepo.getBalance(employee.id),
              duplicate: true,
            });
            continue;
          }
        }

        const initialStatus: OvertimeStatus = input.source === 'ZALO' ? 'PENDING' : 'APPROVED';
        const recId = newId();
        const record: OvertimeRecord = {
          id: recId,
          employeeId: employee.id,
          workDate: input.workDate,
          startTime,
          endTime,
          hours,
          workDescription: input.workDescription,
          status: initialStatus,
          decidedBy: initialStatus === 'APPROVED' ? ctx.adminId : null,
          decidedAt: initialStatus === 'APPROVED' ? now : null,
          rejectionReason: null,
          recordedByEmployeeId: input.recordedByEmployeeId ?? null,
          source: input.source,
          sourceMessageId: input.sourceMessageId ?? null,
          zaloGroupId: input.zaloGroupId ?? null,
          zaloBotId: input.zaloBotId ?? null,
          externalSyncId: `bot-ot:${recId}`,
          createdAt: now,
        };
        await this.overtimeRepo.insertRecord(record);

        if (initialStatus === 'APPROVED') {
          const timeRangeLabel = formatOvertimeTimeRange(startTime, endTime);
          const tx: CompHourTransaction = {
            id: newId(),
            employeeId: employee.id,
            deltaHours: hours,
            reason: timeRangeLabel
              ? `Tăng ca ${input.workDate} (${timeRangeLabel}): ${input.workDescription}`
              : `Tăng ca ${input.workDate}: ${input.workDescription}`,
            refOvertimeId: record.id,
            refLeaveRequestId: null,
            createdBy: ctx.adminId,
            createdAt: now,
          };
          await this.overtimeRepo.insertTransaction(tx);
        }

        const balance = await this.overtimeRepo.getBalance(employee.id);
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.OVERTIME_RECORDED,
          { type: 'overtime_record', id: record.id },
          {
            employeeId: employee.id,
            employeeCode: employee.employeeCode,
            workDate: record.workDate,
            startTime: record.startTime,
            endTime: record.endTime,
            hours: record.hours,
            workDescription: record.workDescription,
            status: record.status,
            availableHoursAfter: balance.availableHours,
          },
        );

        succeeded.push({ employee, record, balance, duplicate: false });
      }

      return { succeeded, failed };
    });

    for (const outcome of result.succeeded) {
      if (!outcome.duplicate && outcome.record.status === 'APPROVED') {
        this.notifySync(outcome.employee.id, [outcome.record.workDate]);
      }
    }
    const syncItems: OvertimeSyncItemPayload[] = result.succeeded
      .filter((o) => !o.duplicate)
      .map((o) => ({
        kind: 'OVERTIME_RECORD',
        externalSyncId: o.record.externalSyncId ?? `bot-ot:${o.record.id}`,
        employeeCode: o.employee.employeeCode,
        fullName: o.employee.fullName,
        workDate: o.record.workDate,
        startTime: o.record.startTime,
        endTime: o.record.endTime,
        hours: o.record.hours,
        workDescription: o.record.workDescription,
        status: o.record.status,
        rejectionReason: o.record.rejectionReason,
        updatedAt: this.clock.now().toISOString(),
      }));
    await this.emitHrmSync(syncItems);

    return result;
  }

  private requireAdmin(ctx: ActorContext): string {
    if (ctx.actorType !== 'ADMIN' || !ctx.adminId) {
      throw new ForbiddenError('Chỉ tài khoản quản lý mới được duyệt hoặc từ chối tăng ca.');
    }
    return ctx.adminId;
  }

  async approveRecord(
    id: string,
    ctx: ActorContext,
  ): Promise<{
    record: OvertimeRecord;
    employee: Employee;
    balance: EmployeeCompHoursSummary;
  }> {
    const adminId = this.requireAdmin(ctx);

    const out = await inAsyncTransaction(this.db, async () => {
      const current = await this.overtimeRepo.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy bản ghi tăng ca.', 'OVERTIME_NOT_FOUND');
      }
      if (current.status !== 'PENDING') {
        throw new ConflictError(
          'Bản ghi tăng ca đã được xử lý trước đó.',
          'OVERTIME_ALREADY_DECIDED',
          { currentStatus: current.status },
        );
      }

      const rejectEmp = await this.employees.findById(current.employeeId);
      if (this.hrmLocks) {
        await this.hrmLocks.assertOvertimePeriodUnlocked(
          rejectEmp?.department?.trim() || 'BD',
          current.workDate,
        );
      }

      const emp = await this.employees.findById(current.employeeId);
      if (!emp || !emp.isActive) {
        throw new BusinessRuleError(
          'Nhân viên không tồn tại hoặc đã ngừng hoạt động.',
          'EMPLOYEE_INACTIVE',
        );
      }

      if (this.hrmLocks) {
        await this.hrmLocks.assertOvertimePeriodUnlocked(
          emp.department?.trim() || 'BD',
          current.workDate,
        );
      }

      const now = this.clock.now().toISOString();
      const transitioned = await this.overtimeRepo.transitionStatus({
        id: current.id,
        expectedStatus: 'PENDING',
        newStatus: 'APPROVED',
        decidedBy: adminId,
        decidedAt: now,
        rejectionReason: null,
      });
      if (!transitioned) {
        throw new ConflictError('Bản ghi tăng ca đã được xử lý trước đó.', 'OVERTIME_ALREADY_DECIDED');
      }

      if (!(await this.overtimeRepo.hasCreditForOvertimeRecord(current.id))) {
        const timeRangeLabel = formatOvertimeTimeRange(current.startTime, current.endTime);
        const tx: CompHourTransaction = {
          id: newId(),
          employeeId: current.employeeId,
          deltaHours: Math.round(current.hours * 100) / 100,
          reason: timeRangeLabel
            ? `Tăng ca ${current.workDate} (${timeRangeLabel}): ${current.workDescription}`
            : `Tăng ca ${current.workDate}: ${current.workDescription}`,
          refOvertimeId: current.id,
          refLeaveRequestId: null,
          createdBy: adminId,
          createdAt: now,
        };
        await this.overtimeRepo.insertTransaction(tx);
      }

      const balance = await this.overtimeRepo.getBalance(current.employeeId);
      const updated = (await this.overtimeRepo.findById(current.id))!;
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.OVERTIME_APPROVED,
        { type: 'overtime_record', id: updated.id },
        {
          employeeId: updated.employeeId,
          employeeCode: emp.employeeCode,
          workDate: updated.workDate,
          hours: updated.hours,
          availableHoursAfter: balance.availableHours,
        },
      );

      return { record: updated, employee: emp, balance };
    });

    this.notifySync(out.record.employeeId, [out.record.workDate]);
    await this.emitHrmSync([
      {
        kind: 'OVERTIME_RECORD',
        externalSyncId: out.record.externalSyncId ?? `bot-ot:${out.record.id}`,
        employeeCode: out.employee.employeeCode,
        fullName: out.employee.fullName,
        workDate: out.record.workDate,
        startTime: out.record.startTime,
        endTime: out.record.endTime,
        hours: out.record.hours,
        workDescription: out.record.workDescription,
        status: out.record.status,
        rejectionReason: out.record.rejectionReason,
        updatedAt: this.clock.now().toISOString(),
      },
    ]);
    return out;
  }

  async rejectRecord(
    id: string,
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<{
    record: OvertimeRecord;
    employee: Employee | null;
  }> {
    const adminId = this.requireAdmin(ctx);
    const input = parseOrThrow(overtimeRejectSchema, rawInput);

    return inAsyncTransaction(this.db, async () => {
      const current = await this.overtimeRepo.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy bản ghi tăng ca.', 'OVERTIME_NOT_FOUND');
      }
      if (current.status !== 'PENDING') {
        throw new ConflictError(
          'Bản ghi tăng ca đã được xử lý trước đó.',
          'OVERTIME_ALREADY_DECIDED',
          { currentStatus: current.status },
        );
      }

      const rejectEmp = await this.employees.findById(current.employeeId);
      if (this.hrmLocks) {
        await this.hrmLocks.assertOvertimePeriodUnlocked(
          rejectEmp?.department?.trim() || 'BD',
          current.workDate,
        );
      }

      const now = this.clock.now().toISOString();
      const transitioned = await this.overtimeRepo.transitionStatus({
        id: current.id,
        expectedStatus: 'PENDING',
        newStatus: 'REJECTED',
        decidedBy: adminId,
        decidedAt: now,
        rejectionReason: input.rejectionReason,
      });
      if (!transitioned) {
        throw new ConflictError('Bản ghi tăng ca đã được xử lý trước đó.', 'OVERTIME_ALREADY_DECIDED');
      }

      const updated = (await this.overtimeRepo.findById(current.id))!;
      const emp = await this.employees.findById(current.employeeId);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.OVERTIME_REJECTED,
        { type: 'overtime_record', id: updated.id },
        {
          employeeId: updated.employeeId,
          employeeCode: emp?.employeeCode ?? null,
          workDate: updated.workDate,
          hours: updated.hours,
          rejectionReason: updated.rejectionReason,
        },
      );

      return { record: updated, employee: emp };
    }).then(async (out) => {
      if (out.employee) {
        await this.emitHrmSync([
          {
            kind: 'OVERTIME_RECORD',
            externalSyncId: out.record.externalSyncId ?? `bot-ot:${out.record.id}`,
            employeeCode: out.employee.employeeCode,
            fullName: out.employee.fullName,
            workDate: out.record.workDate,
            startTime: out.record.startTime,
            endTime: out.record.endTime,
            hours: out.record.hours,
            workDescription: out.record.workDescription,
            status: out.record.status,
            rejectionReason: out.record.rejectionReason,
            updatedAt: this.clock.now().toISOString(),
          },
        ]);
      }
      return out;
    });
  }

  async batchApprove(
    rawInput: unknown,
    ctx: ActorContext,
    options?: { departmentScope?: string | null },
  ): Promise<{
    approved: Array<{
      record: OvertimeRecord;
      employee: Employee;
      balance: EmployeeCompHoursSummary;
    }>;
    failed: Array<{ id: string; code: string; message: string }>;
    approvedCount: number;
    failedCount: number;
  }> {
    this.requireAdmin(ctx);
    const { ids } = parseOrThrow(overtimeBatchApproveSchema, rawInput);
    const uniqueIds = Array.from(new Set(ids));
    const approved: Array<{
      record: OvertimeRecord;
      employee: Employee;
      balance: EmployeeCompHoursSummary;
    }> = [];
    const failed: Array<{ id: string; code: string; message: string }> = [];

    for (const id of uniqueIds) {
      try {
        if (options?.departmentScope) {
          const current = await this.overtimeRepo.findById(id);
          if (!current) {
            throw new NotFoundError('Không tìm thấy bản ghi tăng ca.', 'OVERTIME_NOT_FOUND');
          }
          const emp = await this.employees.findById(current.employeeId);
          if (!sameDepartment(options.departmentScope, emp?.department)) {
            throw new ForbiddenError(
              'Bạn không có quyền duyệt bản ghi tăng ca của phòng ban khác.',
              'DEPARTMENT_FORBIDDEN',
            );
          }
        }
        const res = await this.approveRecord(id, ctx);
        approved.push(res);
      } catch (err) {
        if (err instanceof AppError) {
          failed.push({ id, code: err.code, message: err.message });
        } else {
          failed.push({
            id,
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Lỗi không xác định khi duyệt tăng ca.',
          });
        }
      }
    }

    return {
      approved,
      failed,
      approvedCount: approved.length,
      failedCount: failed.length,
    };
  }

  async adjustCompHours(
    employeeId: string,
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<{ transaction: CompHourTransaction; summary: EmployeeCompHoursSummary }> {
    const input = parseOrThrow(compHourAdjustSchema, rawInput);
    const deltaHours = Math.round(input.deltaHours * 100) / 100;

    return inAsyncTransaction(this.db, async () => {
      const emp = await this.employees.findById(employeeId);
      if (!emp) {
        throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
      }
      if (this.hrmLocks) {
        const todayIso = this.clock.now().toISOString().slice(0, 10);
        await this.hrmLocks.assertOvertimePeriodUnlocked(emp.department?.trim() || 'BD', todayIso);
      }
      const current = await this.overtimeRepo.getBalance(employeeId);
      if (current.availableHours + deltaHours < -0.001) {
        throw new ValidationError(
          `Không thể điều chỉnh giảm ${Math.abs(deltaHours)}h vì nhân viên chỉ còn ${formatCompHoursNumber(current.availableHours)}h nghỉ bù.`,
        );
      }

      const now = this.clock.now().toISOString();
      const tx: CompHourTransaction = {
        id: newId(),
        employeeId,
        deltaHours,
        reason: input.reason,
        refOvertimeId: null,
        refLeaveRequestId: null,
        createdBy: ctx.adminId,
        createdAt: now,
      };
      await this.overtimeRepo.insertTransaction(tx);
      const summary = await this.overtimeRepo.getBalance(employeeId);

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.COMP_HOURS_ADJUSTED,
        { type: 'employee', id: employeeId },
        {
          employeeCode: emp.employeeCode,
          deltaHours,
          reason: input.reason,
          availableHoursAfter: summary.availableHours,
        },
      );

      return { transaction: tx, summary, employee: emp };
    }).then(async ({ transaction, summary, employee }) => {
      const workDate = transaction.createdAt.slice(0, 10);
      if (deltaHours < 0) {
        await this.emitHrmSync([
          {
            kind: 'COMP_OFF_DEDUCT',
            externalSyncId: `bot-adj:${transaction.id}`,
            employeeCode: employee.employeeCode,
            fullName: employee.fullName,
            workDate,
            hours: Math.abs(deltaHours),
            reason: input.reason,
            status: 'APPROVED',
            updatedAt: transaction.createdAt,
          },
        ]);
      } else {
        await this.emitHrmSync([
          {
            kind: 'OVERTIME_RECORD',
            externalSyncId: `bot-adj:${transaction.id}`,
            employeeCode: employee.employeeCode,
            fullName: employee.fullName,
            workDate,
            startTime: '00:00',
            endTime: '00:00',
            hours: deltaHours,
            workDescription: input.reason,
            status: 'APPROVED',
            updatedAt: transaction.createdAt,
          },
        ]);
      }
      return { transaction, summary };
    });
  }

  async getById(id: string): Promise<OvertimeRecord> {
    const rec = await this.overtimeRepo.findById(id);
    if (!rec) {
      throw new NotFoundError('Không tìm thấy bản ghi tăng ca.', 'OVERTIME_NOT_FOUND');
    }
    return rec;
  }

  async updateRecord(id: string, rawInput: unknown, ctx: ActorContext): Promise<OvertimeRecord> {
    const input = parseOrThrow(overtimeUpdateSchema, rawInput);
    const { oldWorkDate, updated } = await inAsyncTransaction(this.db, async () => {
      const current = await this.overtimeRepo.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy bản ghi tăng ca.', 'OVERTIME_NOT_FOUND');
      }
      if (current.status === 'REJECTED') {
        throw new ConflictError(
          'Không thể chỉnh sửa bản ghi tăng ca đã bị từ chối.',
          'OVERTIME_REJECTED_IMMUTABLE',
        );
      }
      const nextWorkDate = input.workDate ?? current.workDate;
      if (this.hrmLocks) {
        const emp = await this.employees.findById(current.employeeId);
        const dept = emp?.department?.trim() || 'BD';
        await this.hrmLocks.assertOvertimePeriodUnlocked(dept, current.workDate);
        if (nextWorkDate !== current.workDate) {
          await this.hrmLocks.assertOvertimePeriodUnlocked(dept, nextWorkDate);
        }
      }
      const startProvided = input.startTime !== undefined;
      const endProvided = input.endTime !== undefined;

      let nextStartTime: string | null = current.startTime;
      let nextEndTime: string | null = current.endTime;
      let nextHours: number;

      if (startProvided || endProvided) {
        const rawStart = startProvided ? input.startTime : current.startTime;
        const rawEnd = endProvided ? input.endTime : current.endTime;
        const hasStart = typeof rawStart === 'string' && rawStart.length > 0;
        const hasEnd = typeof rawEnd === 'string' && rawEnd.length > 0;
        if (hasStart !== hasEnd) {
          throw new ValidationError('Cần nhập đầy đủ cả giờ bắt đầu và giờ kết thúc tăng ca.');
        }
        if (hasStart && hasEnd) {
          const normStart = normalizeOvertimeClockToken(rawStart!, { allow24: false, allowBareHour: false });
          const normEnd = normalizeOvertimeClockToken(rawEnd!, { allow24: true, allowBareHour: false });
          if (!normStart || !normEnd) {
            throw new ValidationError('Định dạng giờ tăng ca không hợp lệ (dùng HH:MM, vd: 17:00 và 21:00).');
          }
          const computed = calculateOvertimeHours(normStart, normEnd);
          if (computed === null) {
            throw new ValidationError('Khung giờ tăng ca không hợp lệ (giờ kết thúc phải khác giờ bắt đầu).');
          }
          nextStartTime = normStart;
          nextEndTime = normEnd;
          nextHours = computed;
        } else {
          nextStartTime = null;
          nextEndTime = null;
          nextHours = input.hours !== undefined ? Math.round(input.hours * 100) / 100 : current.hours;
        }
      } else {
        nextHours = input.hours !== undefined ? Math.round(input.hours * 100) / 100 : current.hours;
        if (input.hours !== undefined && nextHours !== current.hours) {
          nextStartTime = null;
          nextEndTime = null;
        }
      }

      const nextDesc = input.workDescription ?? current.workDescription;
      const deltaHours = Math.round((nextHours - current.hours) * 100) / 100;
      const isApproved = current.status === 'APPROVED';

      if (isApproved && deltaHours < 0) {
        const balance = await this.overtimeRepo.getBalance(current.employeeId);
        if (balance.availableHours + deltaHours < -0.001) {
          throw new BusinessRuleError(
            `Không thể giảm số giờ tăng ca xuống ${nextHours}h vì nhân viên chỉ còn ${formatCompHoursNumber(balance.availableHours)}h nghỉ bù khả dụng.`,
            'INSUFFICIENT_COMP_HOURS',
          );
        }
      }

      await this.overtimeRepo.updateRecord({
        id,
        workDate: nextWorkDate,
        startTime: nextStartTime,
        endTime: nextEndTime,
        hours: nextHours,
        workDescription: nextDesc,
        resetExport: isApproved,
      });

      if (isApproved && Math.abs(deltaHours) >= 0.001) {
        const tx: CompHourTransaction = {
          id: newId(),
          employeeId: current.employeeId,
          deltaHours,
          reason: `Điều chỉnh bản ghi tăng ca ${nextWorkDate}: ${current.hours}h -> ${nextHours}h`,
          refOvertimeId: id,
          refLeaveRequestId: null,
          createdBy: ctx.adminId,
          createdAt: this.clock.now().toISOString(),
        };
        await this.overtimeRepo.insertTransaction(tx);
      }

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.OVERTIME_UPDATED,
        { type: 'overtime_record', id },
        {
          employeeId: current.employeeId,
          from: {
            workDate: current.workDate,
            startTime: current.startTime,
            endTime: current.endTime,
            hours: current.hours,
            workDescription: current.workDescription,
          },
          to: {
            workDate: nextWorkDate,
            startTime: nextStartTime,
            endTime: nextEndTime,
            hours: nextHours,
            workDescription: nextDesc,
          },
        },
      );

      return { oldWorkDate: current.workDate, updated: (await this.overtimeRepo.findById(id))! };
    });

    if (updated.status === 'APPROVED') {
      this.notifySync(updated.employeeId, [oldWorkDate, updated.workDate]);
    }
    const updatedEmp = await this.employees.findById(updated.employeeId);
    if (updatedEmp) {
      await this.emitHrmSync([
        {
          kind: 'OVERTIME_RECORD',
          externalSyncId: updated.externalSyncId ?? `bot-ot:${updated.id}`,
          employeeCode: updatedEmp.employeeCode,
          fullName: updatedEmp.fullName,
          workDate: updated.workDate,
          startTime: updated.startTime,
          endTime: updated.endTime,
          hours: updated.hours,
          workDescription: updated.workDescription,
          status: updated.status,
          rejectionReason: updated.rejectionReason,
          updatedAt: this.clock.now().toISOString(),
        },
      ]);
    }
    return updated;
  }

  async deleteRecord(id: string, ctx: ActorContext): Promise<OvertimeRecord> {
    const deleted = await inAsyncTransaction(this.db, async () => {
      const current = await this.overtimeRepo.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy bản ghi tăng ca.', 'OVERTIME_NOT_FOUND');
      }

      if (this.hrmLocks) {
        const emp = await this.employees.findById(current.employeeId);
        await this.hrmLocks.assertOvertimePeriodUnlocked(
          emp?.department?.trim() || 'BD',
          current.workDate,
        );
      }

      if (current.status === 'APPROVED') {
        const balance = await this.overtimeRepo.getBalance(current.employeeId);
        if (balance.availableHours - current.hours < -0.001) {
          throw new BusinessRuleError(
            `Không thể xóa bản ghi tăng ca ${current.hours}h vì nhân viên đã dùng quỹ nghỉ bù (chỉ còn ${formatCompHoursNumber(balance.availableHours)}h).`,
            'INSUFFICIENT_COMP_HOURS',
          );
        }

        const tx: CompHourTransaction = {
          id: newId(),
          employeeId: current.employeeId,
          deltaHours: -Math.round(current.hours * 100) / 100,
          reason: `Xóa bản ghi tăng ca ${current.workDate}: ${current.workDescription}`,
          refOvertimeId: id,
          refLeaveRequestId: null,
          createdBy: ctx.adminId,
          createdAt: this.clock.now().toISOString(),
        };
        await this.overtimeRepo.insertTransaction(tx);
      }
      await this.overtimeRepo.softDeleteRecord(id);

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.OVERTIME_DELETED,
        { type: 'overtime_record', id },
        {
          employeeId: current.employeeId,
          workDate: current.workDate,
          hours: current.hours,
          status: current.status,
        },
      );

      return current;
    });

    if (deleted.status === 'APPROVED') {
      this.notifySync(deleted.employeeId, [deleted.workDate]);
    }
    const deletedEmp = await this.employees.findById(deleted.employeeId);
    if (deletedEmp) {
      await this.emitHrmSync([
        {
          kind: 'OVERTIME_RECORD',
          externalSyncId: deleted.externalSyncId ?? `bot-ot:${deleted.id}`,
          employeeCode: deletedEmp.employeeCode,
          fullName: deletedEmp.fullName,
          workDate: deleted.workDate,
          startTime: deleted.startTime,
          endTime: deleted.endTime,
          hours: deleted.hours,
          workDescription: deleted.workDescription,
          status: deleted.status,
          deleted: true,
          updatedAt: this.clock.now().toISOString(),
        },
      ]);
    }
    return deleted;
  }

  /** Must be called inside the caller's `BEGIN IMMEDIATE` approval transaction. */
  async deductOnLeaveApproval(request: LeaveRequest, ctx: ActorContext): Promise<void> {
    if (request.leaveType !== 'COMPENSATORY' || !request.compHours || request.compHours <= 0) {
      return;
    }
    // Tạm hoãn quỹ giờ nghỉ bù: đơn trước mốc áp dụng không kiểm tra / không trừ giờ.
    if (!isCompHoursEnforced(request.startDate)) {
      return;
    }
    if (await this.overtimeRepo.hasDeductionForLeaveRequest(request.id)) {
      return;
    }

    const balance = await this.overtimeRepo.getBalance(request.employeeId);
    if (balance.availableHours + 0.001 < request.compHours) {
      throw new BusinessRuleError(
        `Số giờ nghỉ bù không đủ (còn ${formatCompHoursNumber(balance.availableHours)}h, yêu cầu ${formatCompHoursNumber(request.compHours)}h).`,
        'INSUFFICIENT_COMP_HOURS',
        {
          availableHours: balance.availableHours,
          requestedHours: request.compHours,
        },
      );
    }

    const tx: CompHourTransaction = {
      id: newId(),
      employeeId: request.employeeId,
      deltaHours: -Math.round(request.compHours * 100) / 100,
      reason: `Trừ giờ nghỉ bù cho đơn ${request.startDate}`,
      refOvertimeId: null,
      refLeaveRequestId: request.id,
      createdBy: ctx.adminId,
      createdAt: this.clock.now().toISOString(),
    };
    await this.overtimeRepo.insertTransaction(tx);
  }

  /**
   * Adjusts compensatory hours when an APPROVED leave request is edited by admin.
   * Must run inside the caller's `BEGIN IMMEDIATE` transaction.
   */
  async recalculateForLeaveUpdate(
    oldReq: LeaveRequest,
    newReq: LeaveRequest,
    ctx: ActorContext,
  ): Promise<void> {
    const oldDeducted =
      oldReq.leaveType === 'COMPENSATORY'
        ? await this.overtimeRepo.netDeductedForLeaveRequest(oldReq.id)
        : 0;
    const newNeeded =
      newReq.leaveType === 'COMPENSATORY' &&
      newReq.compHours &&
      newReq.compHours > 0 &&
      isCompHoursEnforced(newReq.startDate)
        ? Math.round(newReq.compHours * 100) / 100
        : 0;
    const deltaHours = Math.round((oldDeducted - newNeeded) * 100) / 100;
    if (Math.abs(deltaHours) < 0.001) return;

    if (deltaHours < 0) {
      const balance = await this.overtimeRepo.getBalance(newReq.employeeId);
      if (balance.availableHours + deltaHours < -0.001) {
        throw new BusinessRuleError(
          `Số giờ nghỉ bù không đủ (còn ${formatCompHoursNumber(balance.availableHours)}h khả dụng, cần thêm ${formatCompHoursNumber(-deltaHours)}h).`,
          'INSUFFICIENT_COMP_HOURS',
        );
      }
    }

    const tx: CompHourTransaction = {
      id: newId(),
      employeeId: newReq.employeeId,
      deltaHours,
      reason: `Điều chỉnh giờ nghỉ bù cho đơn ${newReq.startDate} (${oldDeducted}h -> ${newNeeded}h)`,
      refOvertimeId: null,
      refLeaveRequestId: newReq.id,
      createdBy: ctx.adminId,
      createdAt: this.clock.now().toISOString(),
    };
    await this.overtimeRepo.insertTransaction(tx);
  }

  /** Must be called inside the caller's `BEGIN IMMEDIATE` cancel/delete transaction. */
  async refundOnLeaveCancel(request: LeaveRequest, ctx: ActorContext): Promise<void> {
    if (request.leaveType !== 'COMPENSATORY') {
      return;
    }
    const deducted = await this.overtimeRepo.netDeductedForLeaveRequest(request.id);
    if (deducted <= 0.001) {
      return;
    }

    const tx: CompHourTransaction = {
      id: newId(),
      employeeId: request.employeeId,
      deltaHours: deducted,
      reason: `Hoàn giờ nghỉ bù do hủy/xóa đơn ${request.startDate}`,
      refOvertimeId: null,
      refLeaveRequestId: request.id,
      createdBy: ctx.adminId,
      createdAt: this.clock.now().toISOString(),
    };
    await this.overtimeRepo.insertTransaction(tx);
  }
}
