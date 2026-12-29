import { inAsyncTransaction, type AsyncDb } from '../../database/async-db.js';
import type { SyncTopic } from '../../domain/entities.js';
import { getWorkScheduleWeekRangeForDate } from '../work-schedules/work-schedule.calendar.js';
import { buildPeriodKey } from '../timesheets/timesheet.calendar.js';
import type { EmployeeRepository } from '../../repositories/employee.repository.js';
import type { LeaveRequestRepository } from '../../repositories/leave-request.repository.js';
import type { OvertimeRepository } from '../../repositories/overtime.repository.js';
import type { SyncRepository } from '../../repositories/sync.repository.js';
import type { ActorContext } from '../../services/audit.service.js';
import type { HrmLockService } from '../../services/hrm-lock.service.js';
import type { LeaveBalanceService } from '../../services/leave-balance.service.js';
import type { LeaveLedgerService } from '../../services/leave-ledger.service.js';
import type { RealtimeBus } from '../../services/realtime.service.js';
import type { TimesheetService } from '../../services/timesheet.service.js';
import type { WorkScheduleService } from '../../services/work-schedule.service.js';
import { isoWeekKey } from '../../domain/calendar.js';
import { durationUnits, durationUnitsByYear } from '../../domain/leave.js';
import type { Clock } from '../../shared/clock.js';
import { LockedError } from '../../shared/errors.js';
import { newId } from '../../shared/ids.js';
import { createLogger } from '../../shared/logger.js';
import type { HrmSyncClient } from './hrm-sync.client.js';
import {
  isIgnoredEmployeeCode,
  leaveConfigBatchPayloadSchema,
  leaveRequestBatchPayloadSchema,
  lockEventPayloadSchema,
  mapHrmShiftCodeToBotLeaveType,
  overtimeBatchPayloadSchema,
  timesheetBatchPayloadSchema,
  workScheduleBatchPayloadSchema,
  type LeaveConfigSyncItemPayload,
  type LeaveRequestSyncItemPayload,
  type LockEventPayload,
  type OvertimeSyncItemPayload,
  type SyncEventEnvelope,
  type TimesheetCellEventPayload,
  type WorkScheduleCellEventPayload,
} from './hrm-sync.types.js';

const syncLogger = createLogger(process.env.LOG_LEVEL ?? 'info');

const BACKOFF_MS = [2_000, 5_000, 15_000, 60_000, 180_000] as const;
const MAX_ATTEMPTS = 10;

const SYNC_SYSTEM_ACTOR: ActorContext = {
  actorType: 'SYSTEM',
  adminId: null,
  ipAddress: null,
  role: 'SUPER_ADMIN',
};

export interface HrmSyncServiceConfig {
  enabled: boolean;
  baseUrl: string | null;
  secret: string | null;
  departmentCode: string; // Local Bot dept code, e.g. 'BD'
}

export interface InboundEventResult {
  eventId: string;
  topic: SyncTopic;
  status: 'APPLIED' | 'DUPLICATE' | 'SKIPPED' | 'LOCKED' | 'ERROR';
  appliedCount?: number;
  message?: string;
}

export class HrmSyncService {
  private readonly defaultDept: string;

  constructor(
    private readonly syncRepo: SyncRepository,
    private readonly employees: EmployeeRepository,
    private readonly hrmLocks: HrmLockService,
    private readonly workSchedules: WorkScheduleService,
    private readonly timesheets: TimesheetService,
    private readonly realtime: RealtimeBus,
    private readonly clock: Clock,
    private readonly config: HrmSyncServiceConfig,
    private readonly client: HrmSyncClient | null,
    private readonly overtimeRepo?: OvertimeRepository,
    private readonly leaveRequestsRepo?: LeaveRequestRepository,
    private readonly leaveBalances?: LeaveBalanceService,
    private readonly leaveLedger?: LeaveLedgerService,
    private readonly db?: AsyncDb,
  ) {
    this.defaultDept = config.departmentCode?.trim() || 'BD';
  }

  isEnabled(): boolean {
    return Boolean(this.config.enabled && this.config.baseUrl && this.config.secret && this.client);
  }

  getSecret(): string | null {
    return this.config.secret;
  }

  async enqueueOutbound(topic: SyncTopic, payload: unknown): Promise<void> {
    if (!this.config.enabled) return;
    const nowIso = this.clock.now().toISOString();
    const envelope: SyncEventEnvelope = {
      eventId: `bot:${newId()}`,
      origin: 'BOT_BAODUONG',
      topic,
      occurredAt: nowIso,
      payload,
    };
    await this.syncRepo.enqueueOutboxEvent({
      eventId: envelope.eventId,
      topic,
      payload: envelope,
      createdAt: nowIso,
    });
  }

  async enqueueLockChange(payload: LockEventPayload): Promise<void> {
    await this.enqueueOutbound('LOCKS', payload);
  }

  async enqueueWorkScheduleChanges(items: WorkScheduleCellEventPayload[]): Promise<void> {
    const filtered = items.filter((it) => !isIgnoredEmployeeCode(it.employeeCode));
    if (filtered.length === 0) return;
    await this.enqueueOutbound('WORK_SCHEDULE', { items: filtered });
  }

  async enqueueTimesheetChanges(items: TimesheetCellEventPayload[]): Promise<void> {
    const filtered = items.filter((it) => !isIgnoredEmployeeCode(it.employeeCode));
    if (filtered.length === 0) return;
    await this.enqueueOutbound('TIMESHEET', { items: filtered });
  }

  async enqueueOvertimeChanges(items: OvertimeSyncItemPayload[]): Promise<void> {
    const filtered = items.filter((it) => !isIgnoredEmployeeCode(it.employeeCode));
    if (filtered.length === 0) return;
    await this.enqueueOutbound('OVERTIME', { items: filtered });
  }

  async enqueueLeaveRequestChanges(items: LeaveRequestSyncItemPayload[]): Promise<void> {
    const filtered = items.filter((it) => !isIgnoredEmployeeCode(it.employeeCode));
    if (filtered.length === 0) return;
    await this.enqueueOutbound('LEAVE_REQUEST', { items: filtered });
  }

  async enqueueLeaveConfigChanges(items: LeaveConfigSyncItemPayload[]): Promise<void> {
    const filtered = items.filter((it) => !isIgnoredEmployeeCode(it.employeeCode));
    if (filtered.length === 0) return;
    await this.enqueueOutbound('LEAVE_CONFIG', { items: filtered });
  }

  async flushOutbox(limit = 50): Promise<{ sent: number; failed: number; remaining: number }> {
    if (!this.isEnabled() || !this.client) {
      return { sent: 0, failed: 0, remaining: 0 };
    }
    const now = this.clock.now();
    const ready = await this.syncRepo.listReadyOutboxEvents(now.toISOString(), limit);
    if (ready.length === 0) {
      return { sent: 0, failed: 0, remaining: 0 };
    }

    const claimed = [];
    for (const row of ready) {
      if (await this.syncRepo.markOutboxProcessing(row.id)) {
        claimed.push(row);
      }
    }
    if (claimed.length === 0) {
      return { sent: 0, failed: 0, remaining: 0 };
    }

    const envelopes: SyncEventEnvelope[] = claimed.map(
      (r) => JSON.parse(r.payloadJson) as SyncEventEnvelope,
    );
    const res = await this.client.pushBatch(envelopes);
    const doneAt = this.clock.now();

    if (res.ok) {
      let sent = 0;
      let failed = 0;
      const byId = new Map((res.results ?? []).map((r) => [r.eventId, r]));
      for (const row of claimed) {
        const itemRes = byId.get(row.eventId);
        if (itemRes && itemRes.status === 'ERROR') {
          const attempts = row.attempts + 1;
          const deadLetter = attempts >= MAX_ATTEMPTS;
          const delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]!;
          await this.syncRepo.markOutboxFailed({
            id: row.id,
            lastError: itemRes.message ?? 'Remote rejected event',
            nextRetryAt: deadLetter ? null : new Date(doneAt.getTime() + delay).toISOString(),
            deadLetter,
          });
          failed += 1;
        } else {
          await this.syncRepo.markOutboxSent(row.id, doneAt.toISOString());
          sent += 1;
        }
      }
      return { sent, failed, remaining: Math.max(0, ready.length - claimed.length) };
    }

    let failed = 0;
    for (const row of claimed) {
      const attempts = row.attempts + 1;
      const deadLetter = attempts >= MAX_ATTEMPTS;
      const delay = BACKOFF_MS[Math.min(attempts - 1, BACKOFF_MS.length - 1)]!;
      await this.syncRepo.markOutboxFailed({
        id: row.id,
        lastError: res.error ?? `HTTP ${res.status}`,
        nextRetryAt: deadLetter ? null : new Date(doneAt.getTime() + delay).toISOString(),
        deadLetter,
      });
      failed += 1;
    }
    syncLogger.warn({ failed, status: res.status, error: res.error }, 'HRM sync outbox batch failed');
    return { sent: 0, failed, remaining: claimed.length };
  }

  async handleInboundEvents(events: SyncEventEnvelope[]): Promise<InboundEventResult[]> {
    const results: InboundEventResult[] = [];
    const touchedTopics = new Set<'work_schedules' | 'timesheets' | 'overtime' | 'leave_requests' | 'leave_ledger'>();

    for (const env of events) {
      const isNew = await this.syncRepo.tryRecordInboxEvent({
        eventId: env.eventId,
        origin: env.origin,
        topic: env.topic,
        receivedAt: this.clock.now().toISOString(),
      });
      if (!isNew) {
        results.push({ eventId: env.eventId, topic: env.topic, status: 'DUPLICATE' });
        continue;
      }

      try {
        if (env.topic === 'LOCKS') {
          await this.applyInboundLock(env.payload);
          touchedTopics.add('work_schedules');
          touchedTopics.add('timesheets');
          results.push({ eventId: env.eventId, topic: env.topic, status: 'APPLIED', appliedCount: 1 });
        } else if (env.topic === 'WORK_SCHEDULE') {
          const appliedCount = await this.applyInboundWorkSchedule(env.payload);
          if (appliedCount > 0) touchedTopics.add('work_schedules');
          results.push({ eventId: env.eventId, topic: env.topic, status: 'APPLIED', appliedCount });
        } else if (env.topic === 'TIMESHEET') {
          const appliedCount = await this.applyInboundTimesheet(env.payload);
          if (appliedCount > 0) touchedTopics.add('timesheets');
          results.push({ eventId: env.eventId, topic: env.topic, status: 'APPLIED', appliedCount });
        } else if (env.topic === 'OVERTIME') {
          const appliedCount = await this.applyInboundOvertime(env.payload);
          if (appliedCount > 0) {
            touchedTopics.add('overtime');
            touchedTopics.add('work_schedules');
            touchedTopics.add('timesheets');
          }
          results.push({ eventId: env.eventId, topic: env.topic, status: 'APPLIED', appliedCount });
        } else if (env.topic === 'LEAVE_REQUEST') {
          const appliedCount = await this.applyInboundLeaveRequest(env.payload);
          if (appliedCount > 0) {
            touchedTopics.add('leave_requests');
            touchedTopics.add('work_schedules');
            touchedTopics.add('timesheets');
            touchedTopics.add('leave_ledger');
          }
          results.push({ eventId: env.eventId, topic: env.topic, status: 'APPLIED', appliedCount });
        } else if (env.topic === 'LEAVE_CONFIG') {
          const appliedCount = await this.applyInboundLeaveConfig(env.payload);
          if (appliedCount > 0) touchedTopics.add('leave_ledger');
          results.push({ eventId: env.eventId, topic: env.topic, status: 'APPLIED', appliedCount });
        } else {
          results.push({
            eventId: env.eventId,
            topic: env.topic,
            status: 'SKIPPED',
            message: `Topic ${env.topic} will be handled in Phase 3/4.`,
          });
        }
      } catch (err) {
        if (err instanceof LockedError) {
          results.push({
            eventId: env.eventId,
            topic: env.topic,
            status: 'LOCKED',
            message: err.message,
          });
        } else {
          const message = err instanceof Error ? err.message : String(err);
          syncLogger.error({ err, eventId: env.eventId, topic: env.topic }, 'Inbound HRM sync error');
          results.push({
            eventId: env.eventId,
            topic: env.topic,
            status: 'ERROR',
            message,
          });
        }
      }
    }

    if (touchedTopics.size > 0) {
      this.realtime.publish([...touchedTopics]);
    }
    return results;
  }

  private async applyInboundLock(rawPayload: unknown): Promise<void> {
    const p = lockEventPayloadSchema.parse(rawPayload);
    if (p.lockType === 'WEEK') {
      const weekRange = getWorkScheduleWeekRangeForDate(p.weekStart);
      await this.hrmLocks.setWeekLock(
        {
          department: this.defaultDept,
          weekKey: weekRange.weekKey,
          status: p.status,
          reason: p.reason ?? null,
        },
        SYNC_SYSTEM_ACTOR,
        { fromExternalSync: true },
      );
      return;
    }
    if (p.lockType === 'TIMESHEET') {
      const periodKey = p.periodKey ?? buildPeriodKey(p.year, p.month);
      await this.timesheets.setPeriodLock(
        {
          department: this.defaultDept,
          periodKey,
          isLocked: p.isLocked,
          note: p.note ?? null,
        },
        SYNC_SYSTEM_ACTOR,
        { fromExternalSync: true },
      );
      return;
    }
    await this.hrmLocks.setOvertimePeriodLock(
      {
        department: this.defaultDept,
        year: p.year,
        month: p.month,
        isLocked: p.isLocked,
        note: p.note ?? null,
      },
      SYNC_SYSTEM_ACTOR,
      { fromExternalSync: true },
    );
  }

  private async applyInboundWorkSchedule(rawPayload: unknown): Promise<number> {
    const { items } = workScheduleBatchPayloadSchema.parse(rawPayload);
    let applied = 0;
    for (const item of items) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.employees.findByCode(item.employeeCode);
      if (!emp) {
        syncLogger.warn({ employeeCode: item.employeeCode }, 'Skip inbound schedule sync: employee not found');
        continue;
      }
      await this.workSchedules.setCellOverride(
        {
          department: this.defaultDept,
          employeeId: emp.id,
          workDate: item.workDate,
          shiftCode: item.deleted ? '' : item.shiftCode,
          cellNote: item.cellNote ?? null,
          hasLunch: item.hasLunch ?? null,
          hasDinner: item.hasDinner ?? null,
          isManualMealOverride: item.isManualMealOverride,
          resetToTemplate: Boolean(item.deleted || !item.shiftCode.trim()),
        },
        SYNC_SYSTEM_ACTOR,
        { fromExternalSync: true },
      );
      applied += 1;
    }
    return applied;
  }

  private async applyInboundTimesheet(rawPayload: unknown): Promise<number> {
    const { items } = timesheetBatchPayloadSchema.parse(rawPayload);
    let applied = 0;
    for (const item of items) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.employees.findByCode(item.employeeCode);
      if (!emp) {
        syncLogger.warn({ employeeCode: item.employeeCode }, 'Skip inbound timesheet sync: employee not found');
        continue;
      }
      if (item.deleted || !item.symbol?.trim()) {
        await this.timesheets.clearCellOverride(
          {
            department: this.defaultDept,
            employeeId: emp.id,
            workDate: item.workDate,
          },
          SYNC_SYSTEM_ACTOR,
          { fromExternalSync: true },
        );
      } else {
        await this.timesheets.setCellOverride(
          {
            department: this.defaultDept,
            employeeId: emp.id,
            workDate: item.workDate,
            overrideValue: item.symbol,
            sourceCode: item.sourceCode ?? null,
            note: item.note ?? null,
          },
          SYNC_SYSTEM_ACTOR,
          { fromExternalSync: true },
        );
      }
      applied += 1;
    }
    return applied;
  }

  private async applyInboundOvertime(rawPayload: unknown): Promise<number> {
    if (!this.overtimeRepo) return 0;
    const { items } = overtimeBatchPayloadSchema.parse(rawPayload);
    const nowIso = this.clock.now().toISOString();
    let applied = 0;

    for (const item of items) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.employees.findByCode(item.employeeCode);
      if (!emp) {
        syncLogger.warn({ employeeCode: item.employeeCode }, 'Skip inbound overtime sync: employee not found');
        continue;
      }

      if (item.kind === 'CARRYOVER') {
        const tag = `[SYNC:carryover:${item.year}]`;
        const current = await this.overtimeRepo.sumCompHourTransactionsByReasonTag(emp.id, tag);
        const diff = Math.round((item.carryOverHours - current) * 100) / 100;
        if (Math.abs(diff) >= 0.001) {
          await this.overtimeRepo.insertTransaction({
            id: newId(),
            employeeId: emp.id,
            deltaHours: diff,
            reason: `${tag} Đồng bộ tồn giờ bù năm ${item.year}${item.note ? `: ${item.note}` : ''}`,
            refOvertimeId: null,
            refLeaveRequestId: null,
            createdBy: null,
            createdAt: nowIso,
          });
          applied += 1;
        }
        continue;
      }

      await this.hrmLocks.assertOvertimePeriodUnlocked(emp.department?.trim() || this.defaultDept, item.workDate);

      if (item.kind === 'COMP_OFF_DEDUCT') {
        const tag = `[SYNC:${item.externalSyncId}]`;
        const currentSigned = await this.overtimeRepo.sumCompHourTransactionsByReasonTag(emp.id, tag);
        const targetSigned = !item.deleted && item.status === 'APPROVED' ? -Math.abs(item.hours) : 0;
        const diff = Math.round((targetSigned - currentSigned) * 100) / 100;
        if (Math.abs(diff) >= 0.001) {
          await this.overtimeRepo.insertTransaction({
            id: newId(),
            employeeId: emp.id,
            deltaHours: diff,
            reason: `${tag} Trừ bù giờ ${item.workDate}: ${item.reason}`,
            refOvertimeId: null,
            refLeaveRequestId: null,
            createdBy: null,
            createdAt: nowIso,
          });
          applied += 1;
        }
        continue;
      }

      const existing = await this.overtimeRepo.findByExternalSyncId(item.externalSyncId);
      if (item.deleted) {
        if (existing) {
          const credited = await this.overtimeRepo.sumCreditsForOvertimeRecord(existing.id);
          if (Math.abs(credited) >= 0.001) {
            await this.overtimeRepo.insertTransaction({
              id: newId(),
              employeeId: emp.id,
              deltaHours: -credited,
              reason: `[SYNC:${item.externalSyncId}] Hoàn giờ do xóa tăng ca bên HRM (${existing.workDate})`,
              refOvertimeId: existing.id,
              refLeaveRequestId: null,
              createdBy: null,
              createdAt: nowIso,
            });
          }
          await this.overtimeRepo.softDeleteRecord(existing.id);
          applied += 1;
        }
        continue;
      }

      let recordId: string;
      if (!existing) {
        recordId = newId();
        await this.overtimeRepo.insertRecord({
          id: recordId,
          employeeId: emp.id,
          workDate: item.workDate,
          startTime: item.startTime ?? null,
          endTime: item.endTime ?? null,
          hours: item.hours,
          workDescription: item.workDescription,
          status: item.status,
          decidedBy: null,
          decidedAt: item.status === 'PENDING' ? null : nowIso,
          rejectionReason: item.rejectionReason ?? null,
          recordedByEmployeeId: null,
          source: 'ADMIN',
          sourceMessageId: null,
          zaloGroupId: null,
          zaloBotId: null,
          externalSyncId: item.externalSyncId,
          createdAt: nowIso,
        });
      } else {
        recordId = existing.id;
        await this.overtimeRepo.updateRecord({
          id: existing.id,
          workDate: item.workDate,
          startTime: item.startTime ?? null,
          endTime: item.endTime ?? null,
          hours: item.hours,
          workDescription: item.workDescription,
        });
        if (existing.status !== item.status) {
          await this.overtimeRepo.transitionStatus({
            id: existing.id,
            expectedStatus: existing.status,
            newStatus: item.status,
            decidedBy: null,
            decidedAt: nowIso,
            rejectionReason: item.rejectionReason ?? null,
          });
        }
      }

      const alreadyCredited = await this.overtimeRepo.sumCreditsForOvertimeRecord(recordId);
      const targetCredit = item.status === 'APPROVED' ? Math.round(item.hours * 100) / 100 : 0;
      const diff = Math.round((targetCredit - alreadyCredited) * 100) / 100;
      if (Math.abs(diff) >= 0.001) {
        await this.overtimeRepo.insertTransaction({
          id: newId(),
          employeeId: emp.id,
          deltaHours: diff,
          reason: `[SYNC:${item.externalSyncId}] Tăng ca ${item.workDate}: ${item.workDescription}`,
          refOvertimeId: recordId,
          refLeaveRequestId: null,
          createdBy: null,
          createdAt: nowIso,
        });
      }
      applied += 1;
    }

    return applied;
  }

  private async applyInboundLeaveRequest(rawPayload: unknown): Promise<number> {
    if (!this.leaveRequestsRepo) return 0;
    const { items } = leaveRequestBatchPayloadSchema.parse(rawPayload);
    const nowIso = this.clock.now().toISOString();
    let applied = 0;

    for (const item of items) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.employees.findByCode(item.employeeCode);
      if (!emp) continue;

      await this.hrmLocks.assertDateRangeUnlockedForLeave(
        emp.department,
        item.workDate,
        item.workDate,
        SYNC_SYSTEM_ACTOR,
        { explicitOnly: true },
      );

      // Lookup either by external_sync_id or by parsing bot-lr:<id>:<date>
      let existing = await this.leaveRequestsRepo.findByExternalSyncId(item.externalSyncId);
      if (!existing && item.externalSyncId.startsWith('bot-lr:')) {
        const parts = item.externalSyncId.split(':');
        if (parts[1]) {
          existing = await this.leaveRequestsRepo.findById(parts[1]);
        }
      }

      if (item.deleted) {
        if (existing) {
          const runDelete = async () => {
            if (existing.status === 'APPROVED' && existing.leaveType === 'ANNUAL' && this.leaveBalances) {
              const perYear = durationUnitsByYear(existing.startDate, existing.endDate, existing.session);
              for (const [year, units] of perYear) {
                await this.leaveBalances.post(
                  existing.employeeId,
                  year,
                  'ADJUSTMENT',
                  units,
                  `[SYNC:${item.externalSyncId}] Hoàn phép do xóa đơn bên HRM`,
                  SYNC_SYSTEM_ACTOR,
                  existing.id,
                );
              }
            }
            await this.leaveRequestsRepo!.softDelete(existing.id, nowIso);
          };
          if (this.db) await inAsyncTransaction(this.db, runDelete);
          else await runDelete();
          await this.workSchedules.scheduleLeaveSync(existing);
          applied += 1;
        }
        continue;
      }

      const mapped = mapHrmShiftCodeToBotLeaveType(item.requestedShiftCode);
      const leaveType = item.leaveType ?? mapped.leaveType;
      const session = item.session ?? mapped.session;
      const safeReason =
        item.reason?.trim() ||
        (['WEEKLY', 'HOLIDAY', 'HOLIDAY_COMP', 'WEEKLY_COMP'].includes(leaveType)
          ? null
          : 'Đồng bộ từ HRM_System');

      if (!existing) {
        const units = durationUnits(item.workDate, item.workDate, session);
        const id = newId();
        const created = {
          id,
          employeeId: emp.id,
          zaloGroupId: null,
          zaloBotId: null,
          source: 'ADMIN' as const,
          sourceMessageId: null,
          rawMessage: null,
          leaveType,
          session,
          startDate: item.workDate,
          endDate: item.workDate,
          dayCount: 1,
          durationUnits: units,
          compHours: leaveType === 'COMPENSATORY' ? (item.compOffHours ?? (session === 'FULL_DAY' ? 8 : 4)) : null,
          weekKey: leaveType === 'WEEKLY' ? isoWeekKey(item.workDate) : null,
          reason: safeReason,
          status: item.status,
          decidedBy: null,
          decidedAt: item.status === 'APPROVED' || item.status === 'REJECTED' ? nowIso : null,
          rejectionReason: item.status === 'REJECTED' ? (item.reviewNote?.trim() || 'Từ chối từ HRM') : null,
          cancelledBy: null,
          cancelledAt: item.status === 'CANCELLED' ? nowIso : null,
          cancelReason: item.status === 'CANCELLED' ? (item.reviewNote?.trim() || 'Hủy từ HRM') : null,
          externalSyncId: item.externalSyncId,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const runCreate = async () => {
          await this.leaveRequestsRepo!.insert(created);
          if (created.status === 'APPROVED' && created.leaveType === 'ANNUAL' && this.leaveBalances) {
            const perYear = durationUnitsByYear(created.startDate, created.endDate, created.session);
            for (const [year, u] of perYear) {
              await this.leaveBalances.post(
                created.employeeId,
                year,
                'DEDUCT_ANNUAL',
                -u,
                `[SYNC:${item.externalSyncId}] Trừ phép năm (duyệt từ HRM)`,
                SYNC_SYSTEM_ACTOR,
                created.id,
              );
            }
          }
        };
        if (this.db) await inAsyncTransaction(this.db, runCreate);
        else await runCreate();
        if (created.status === 'APPROVED') {
          await this.workSchedules.clearOverridesForLeave?.(created);
          await this.workSchedules.scheduleLeaveSync(created);
        }
        applied += 1;
        continue;
      }

      if (existing.status !== item.status) {
        const prevStatus = existing.status;
        let updated = existing;
        let didTransition = false;
        const runTransition = async () => {
          const transitioned = await this.leaveRequestsRepo!.transitionStatus({
            id: existing.id,
            expectedStatus: existing.status,
            newStatus: item.status,
            decidedBy: existing.decidedBy,
            decidedAt: existing.decidedAt ?? nowIso,
            rejectionReason:
              item.status === 'REJECTED' ? (item.reviewNote?.trim() || 'Từ chối từ HRM') : existing.rejectionReason,
            cancelledBy: null,
            cancelledAt: item.status === 'CANCELLED' ? nowIso : null,
            cancelReason:
              item.status === 'CANCELLED' ? (item.reviewNote?.trim() || 'Hủy từ HRM') : null,
          });
          if (!transitioned) return;
          didTransition = true;
          updated = (await this.leaveRequestsRepo!.findById(existing.id))!;
          if (prevStatus !== 'APPROVED' && item.status === 'APPROVED' && updated.leaveType === 'ANNUAL' && this.leaveBalances) {
            const perYear = durationUnitsByYear(updated.startDate, updated.endDate, updated.session);
            for (const [year, u] of perYear) {
              await this.leaveBalances.post(
                updated.employeeId,
                year,
                'DEDUCT_ANNUAL',
                -u,
                `[SYNC:${item.externalSyncId}] Trừ phép năm (duyệt từ HRM)`,
                SYNC_SYSTEM_ACTOR,
                updated.id,
              );
            }
          } else if (prevStatus === 'APPROVED' && item.status !== 'APPROVED' && updated.leaveType === 'ANNUAL' && this.leaveBalances) {
            const perYear = durationUnitsByYear(updated.startDate, updated.endDate, updated.session);
            for (const [year, u] of perYear) {
              await this.leaveBalances.post(
                updated.employeeId,
                year,
                'ADJUSTMENT',
                u,
                `[SYNC:${item.externalSyncId}] Hoàn phép năm (hủy/từ chối từ HRM)`,
                SYNC_SYSTEM_ACTOR,
                updated.id,
              );
            }
          }
        };
        if (this.db) await inAsyncTransaction(this.db, runTransition);
        else await runTransition();
        if (didTransition) {
          await this.workSchedules.clearOverridesForLeave?.(updated);
          await this.workSchedules.scheduleLeaveSync(updated);
          applied += 1;
        }
      }
    }
    return applied;
  }

  private async applyInboundLeaveConfig(rawPayload: unknown): Promise<number> {
    if (!this.leaveLedger) return 0;
    const { items } = leaveConfigBatchPayloadSchema.parse(rawPayload);
    let applied = 0;
    for (const item of items) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.employees.findByCode(item.employeeCode);
      if (!emp) continue;
      await this.leaveLedger.updateConfig(
        emp.id,
        {
          year: item.year,
          contractDate: item.contractDate,
          annualEntitlementDays: item.annualEntitlementDays,
          seniorityDaysOverride: item.seniorityDaysOverride,
          carryOverDays: item.carryOverDays,
          carryOverExpiryDate: item.carryOverExpiryDate,
          notes: item.notes,
        },
        SYNC_SYSTEM_ACTOR,
        { fromExternalSync: true },
      );
      applied += 1;
    }
    return applied;
  }

  async getStatus() {
    const stats = await this.syncRepo.getOutboxStats();
    return {
      enabled: this.isEnabled(),
      configured: Boolean(this.config.baseUrl && this.config.secret),
      baseUrl: this.config.baseUrl,
      departmentCode: this.defaultDept,
      outbox: stats,
    };
  }

  async reconcileFromHrm(params: { from: string; to: string }): Promise<{
    locksApplied: number;
    schedulesApplied: number;
    timesheetsApplied: number;
    overtimeApplied: number;
    leaveRequestsApplied: number;
    leaveConfigsApplied: number;
    skippedLocked: number;
  }> {
    if (!this.isEnabled() || !this.client) {
      throw new Error('Đồng bộ HRM chưa được bật hoặc thiếu cấu hình HRM_SYNC_BASE_URL / HRM_SYNC_SECRET.');
    }
    const snap = await this.client.fetchSnapshot(params);
    let locksApplied = 0;
    let schedulesApplied = 0;
    let timesheetsApplied = 0;
    let overtimeApplied = 0;
    let leaveRequestsApplied = 0;
    let leaveConfigsApplied = 0;
    let skippedLocked = 0;

    for (const wl of snap.weekLocks) {
      const weekRange = getWorkScheduleWeekRangeForDate(wl.weekStart);
      await this.hrmLocks.setWeekLock(
        {
          department: this.defaultDept,
          weekKey: weekRange.weekKey,
          status: wl.status,
          reason: wl.reason,
        },
        SYNC_SYSTEM_ACTOR,
        { fromExternalSync: true },
      );
      locksApplied += 1;
    }
    for (const tl of snap.timesheetLocks) {
      await this.timesheets.setPeriodLock(
        {
          department: this.defaultDept,
          periodKey: buildPeriodKey(tl.year, tl.month),
          isLocked: tl.isLocked,
          note: tl.note,
        },
        SYNC_SYSTEM_ACTOR,
        { fromExternalSync: true },
      );
      locksApplied += 1;
    }
    for (const ol of snap.overtimeLocks) {
      await this.hrmLocks.setOvertimePeriodLock(
        {
          department: this.defaultDept,
          year: ol.year,
          month: ol.month,
          isLocked: ol.isLocked,
          note: ol.note,
        },
        SYNC_SYSTEM_ACTOR,
        { fromExternalSync: true },
      );
      locksApplied += 1;
    }

    for (const item of snap.schedules) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.employees.findByCode(item.employeeCode);
      if (!emp) continue;
      try {
        await this.workSchedules.setCellOverride(
          {
            department: this.defaultDept,
            employeeId: emp.id,
            workDate: item.workDate,
            shiftCode: item.shiftCode,
            cellNote: item.cellNote ?? null,
            hasLunch: item.hasLunch ?? null,
            hasDinner: item.hasDinner ?? null,
            isManualMealOverride: item.isManualMealOverride,
            resetToTemplate: Boolean(item.deleted || !item.shiftCode.trim()),
          },
          SYNC_SYSTEM_ACTOR,
          { fromExternalSync: true },
        );
        schedulesApplied += 1;
      } catch (err) {
        if (err instanceof LockedError) skippedLocked += 1;
        else throw err;
      }
    }

    for (const item of snap.timesheets) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.employees.findByCode(item.employeeCode);
      if (!emp) continue;
      try {
        if (item.deleted || !item.symbol?.trim()) {
          await this.timesheets.clearCellOverride(
            {
              department: this.defaultDept,
              employeeId: emp.id,
              workDate: item.workDate,
            },
            SYNC_SYSTEM_ACTOR,
            { fromExternalSync: true },
          );
        } else {
          await this.timesheets.setCellOverride(
            {
              department: this.defaultDept,
              employeeId: emp.id,
              workDate: item.workDate,
              overrideValue: item.symbol,
              sourceCode: item.sourceCode ?? null,
              note: item.note ?? null,
            },
            SYNC_SYSTEM_ACTOR,
            { fromExternalSync: true },
          );
        }
        timesheetsApplied += 1;
      } catch (err) {
        if (err instanceof LockedError) skippedLocked += 1;
        else throw err;
      }
    }

    if (snap.overtime && snap.overtime.length > 0) {
      try {
        overtimeApplied = await this.applyInboundOvertime({ items: snap.overtime });
      } catch (err) {
        if (err instanceof LockedError) skippedLocked += 1;
        else throw err;
      }
    }
    if (snap.leaveRequests && snap.leaveRequests.length > 0) {
      try {
        leaveRequestsApplied = await this.applyInboundLeaveRequest({ items: snap.leaveRequests });
      } catch (err) {
        if (err instanceof LockedError) skippedLocked += 1;
        else throw err;
      }
    }
    if (snap.leaveConfigs && snap.leaveConfigs.length > 0) {
      leaveConfigsApplied = await this.applyInboundLeaveConfig({ items: snap.leaveConfigs });
    }

    this.realtime.publish(['work_schedules', 'timesheets', 'overtime', 'leave_requests', 'leave_ledger']);
    return {
      locksApplied,
      schedulesApplied,
      timesheetsApplied,
      overtimeApplied,
      leaveRequestsApplied,
      leaveConfigsApplied,
      skippedLocked,
    };
  }
}
