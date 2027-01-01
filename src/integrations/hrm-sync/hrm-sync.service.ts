import { inAsyncTransaction, type AsyncDb } from '../../database/async-db.js';
import type { Employee, SyncTopic } from '../../domain/entities.js';
import { isCompHoursEnforced } from '../../domain/comp-hours-policy.js';
import { getWorkScheduleWeekRangeForDate } from '../work-schedules/work-schedule.calendar.js';
import { buildPeriodKey } from '../timesheets/timesheet.calendar.js';
import type { EmployeeRepository } from '../../repositories/employee.repository.js';
import type { LeaveRequestRepository } from '../../repositories/leave-request.repository.js';
import type { OvertimeRepository } from '../../repositories/overtime.repository.js';
import type { SyncRepository } from '../../repositories/sync.repository.js';
import type { ActorContext } from '../../services/audit.service.js';
import type { EmployeeService } from '../../services/employee.service.js';
import type { HrmLockService } from '../../services/hrm-lock.service.js';
import type { LeaveBalanceService } from '../../services/leave-balance.service.js';
import type { LeaveLedgerService } from '../../services/leave-ledger.service.js';
import type { RealtimeBus } from '../../services/realtime.service.js';
import type { ShiftRuleService } from '../../services/shift-rule.service.js';
import type { TimesheetService } from '../../services/timesheet.service.js';
import type { WorkScheduleService } from '../../services/work-schedule.service.js';
import { addDaysIso, isoWeekKey } from '../../domain/calendar.js';
import { durationUnits, durationUnitsByYear } from '../../domain/leave.js';
import { compactUpperCode, mapLegacyOffCode } from '../../domain/shift-formula.js';
import type { Clock } from '../../shared/clock.js';
import { LockedError } from '../../shared/errors.js';
import { newId } from '../../shared/ids.js';
import { createLogger } from '../../shared/logger.js';
import type { HrmSyncClient } from './hrm-sync.client.js';
import {
  employeesBatchPayloadSchema,
  isIgnoredEmployeeCode,
  leaveConfigBatchPayloadSchema,
  leaveRequestBatchPayloadSchema,
  lockEventPayloadSchema,
  mapHrmShiftCodeToBotLeaveType,
  overtimeBatchPayloadSchema,
  shiftRulesPayloadSchema,
  timesheetBatchPayloadSchema,
  workScheduleBatchPayloadSchema,
  type EmployeeSyncItemPayload,
  type LeaveConfigSyncItemPayload,
  type LeaveRequestSyncItemPayload,
  type LockEventPayload,
  type OvertimeSyncItemPayload,
  type ShiftRulesSyncPayload,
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

function normalizePersonNameKey(name: string | null | undefined): string {
  if (!name) return '';
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN');
}

/**
 * Maps Bot BD legacy/short shift codes to HRM_System canonical codes
 * (e.g. OL -> NKL, 1/2OL -> 1/2 NKL, L -> NL, P -> NP, NB-8 -> NBG, CĐ -> NCD).
 */
export function normalizeShiftCodeForHrm(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return mapLegacyOffCode(trimmed);
}

/**
 * Checks whether two shift codes represent the same logical shift across BD <-> HRM
 * (e.g. OL === NKL, 1/2OL === 1/2 NKL, L === NL, NB-8 === NBG, P === NP, CĐ === NCD).
 */
export function areEquivalentShiftCodes(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const normA = compactUpperCode(mapLegacyOffCode(a));
  const normB = compactUpperCode(mapLegacyOffCode(b));
  return Boolean(normA && normB && normA === normB);
}

/**
 * Strips Bot-only overtime/comp suffixes (`+2`, `-4`, `1/2P +2`, `P +2`, ...)
 * into HRM_System's canonical manual timesheet symbol so inbound sync never throws.
 */
export function normalizeTimesheetSymbolForHrm(raw: string | undefined): string | undefined {
  if (!raw) return raw;
  const trimmed = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  if (!trimmed) return trimmed;
  if (/^\+\d+(?:\.\d+)?$/.test(trimmed)) return '+';
  if (/^-\d+(?:\.\d+)?(?:\s+\+\d+(?:\.\d+)?)?$/.test(trimmed)) return 'NBG';
  if (/^1\/2\s+\+\d+(?:\.\d+)?$/.test(trimmed)) return '1/2';
  const stripped = trimmed.replace(/\s+[+-]\d+(?:\.\d+)?$/, '').trim();
  if (stripped === 'B' || stripped === 'NB') return 'NBG';
  if (stripped === 'CĐ' || stripped === 'CD') return 'NCD';
  if (stripped === '1/2CĐ' || stripped === '1/2CD') return '1/2NCD';
  return stripped || trimmed;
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
    private readonly shiftRules?: ShiftRuleService,
    private readonly employeeService?: EmployeeService,
  ) {
    this.defaultDept = config.departmentCode?.trim() || 'BD';
  }

  private async resolveEmployeeByCodeOrName(
    employeeCode: string,
    fullName?: string,
  ): Promise<Employee | null> {
    const byCode = await this.employees.findByCode(employeeCode.trim());
    if (byCode) return byCode;
    if (fullName?.trim()) {
      const target = normalizePersonNameKey(fullName);
      const all = await this.employees.listAll(false);
      const matches = all.filter((e) => normalizePersonNameKey(e.fullName) === target);
      if (matches.length === 1) {
        syncLogger.warn(
          { incomingCode: employeeCode, matchedCode: matches[0]!.employeeCode, fullName },
          'HRM sync matched employee by normalized fullName (code mismatch)',
        );
        return matches[0]!;
      }
    }
    return null;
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
    const filtered = items
      .filter((it) => !isIgnoredEmployeeCode(it.employeeCode))
      .map((it) => ({
        ...it,
        shiftCode: it.deleted ? it.shiftCode : normalizeShiftCodeForHrm(it.shiftCode),
      }));
    if (filtered.length === 0) return;
    await this.enqueueOutbound('WORK_SCHEDULE', { items: filtered });
  }

  async enqueueTimesheetChanges(items: TimesheetCellEventPayload[]): Promise<void> {
    const filtered = items
      .filter((it) => !isIgnoredEmployeeCode(it.employeeCode))
      .map((it) => ({
        ...it,
        symbol: it.deleted ? it.symbol : normalizeTimesheetSymbolForHrm(it.symbol),
      }));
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

  async enqueueShiftRulesChange(payload: ShiftRulesSyncPayload): Promise<void> {
    await this.enqueueOutbound('SHIFT_RULES', payload);
  }

  async enqueueEmployeeChanges(items: EmployeeSyncItemPayload[]): Promise<void> {
    const filtered = items.filter((it) => !isIgnoredEmployeeCode(it.employeeCode));
    if (filtered.length === 0) return;
    await this.enqueueOutbound('EMPLOYEES', { items: filtered });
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
    const touchedTopics = new Set<
      'work_schedules' | 'timesheets' | 'overtime' | 'leave_requests' | 'leave_ledger' | 'shift_rules' | 'employees'
    >();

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
          touchedTopics.add('overtime');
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
        } else if (env.topic === 'SHIFT_RULES') {
          const appliedCount = await this.applyInboundShiftRules(env.payload);
          if (appliedCount > 0) {
            touchedTopics.add('shift_rules');
            touchedTopics.add('work_schedules');
            touchedTopics.add('timesheets');
            touchedTopics.add('leave_ledger');
          }
          results.push({ eventId: env.eventId, topic: env.topic, status: 'APPLIED', appliedCount });
        } else if (env.topic === 'EMPLOYEES') {
          const appliedCount = await this.applyInboundEmployees(env.payload);
          if (appliedCount > 0) {
            touchedTopics.add('employees');
            touchedTopics.add('work_schedules');
            touchedTopics.add('timesheets');
            touchedTopics.add('leave_ledger');
          }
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

  private async resolveInboundScheduleShiftCode(
    employeeId: string,
    workDate: string,
    incomingShiftCode: string,
  ): Promise<string> {
    const trimmed = incomingShiftCode.trim();
    if (!trimmed) return '';
    const existing = await this.workSchedules.getCellOverride(this.defaultDept, employeeId, workDate);
    if (existing && areEquivalentShiftCodes(existing.shiftCode, trimmed)) {
      // Preserve Bot-specific equivalent codes (e.g. NB-8 for NBG, OL for NKL, L for NL)
      return existing.shiftCode;
    }
    return trimmed;
  }

  private async applyInboundWorkSchedule(rawPayload: unknown): Promise<number> {
    const { items } = workScheduleBatchPayloadSchema.parse(rawPayload);
    let applied = 0;
    for (const item of items) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.resolveEmployeeByCodeOrName(item.employeeCode, item.fullName);
      if (!emp) {
        syncLogger.warn({ employeeCode: item.employeeCode }, 'Skip inbound schedule sync: employee not found');
        continue;
      }
      const shiftCode = item.deleted
        ? ''
        : await this.resolveInboundScheduleShiftCode(emp.id, item.workDate, item.shiftCode);
      await this.workSchedules.setCellOverride(
        {
          department: this.defaultDept,
          employeeId: emp.id,
          workDate: item.workDate,
          shiftCode,
          cellNote: item.cellNote ?? null,
          hasLunch: item.hasLunch ?? null,
          hasDinner: item.hasDinner ?? null,
          isManualMealOverride: item.isManualMealOverride,
          resetToTemplate: Boolean(item.deleted || !shiftCode.trim()),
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
      const emp = await this.resolveEmployeeByCodeOrName(item.employeeCode, item.fullName);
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
      const emp = await this.resolveEmployeeByCodeOrName(item.employeeCode, item.fullName);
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

  private async syncCompHoursForLeave(params: {
    employeeId: string;
    leaveRequestId: string;
    externalSyncId: string;
    leaveType: string;
    workDate: string;
    compHours: number | null;
    status: string;
    deleted?: boolean;
    nowIso: string;
  }): Promise<void> {
    if (!this.overtimeRepo) return;
    const enforced = params.leaveType === 'COMPENSATORY' && isCompHoursEnforced(params.workDate);
    const shouldDeduct = enforced && !params.deleted && params.status === 'APPROVED';
    const targetDeduct = shouldDeduct ? Math.round(Math.max(0, params.compHours ?? 0) * 100) / 100 : 0;
    const alreadyDeducted = await this.overtimeRepo.netDeductedForLeaveRequest(params.leaveRequestId);
    const delta = Math.round((alreadyDeducted - targetDeduct) * 100) / 100;
    if (Math.abs(delta) >= 0.001) {
      await this.overtimeRepo.insertTransaction({
        id: newId(),
        employeeId: params.employeeId,
        deltaHours: delta,
        reason: `[SYNC:${params.externalSyncId}] ${delta < 0 ? 'Trừ' : 'Hoàn'} giờ nghỉ bù ${params.workDate} (đồng bộ từ HRM)`,
        refOvertimeId: null,
        refLeaveRequestId: params.leaveRequestId,
        createdBy: null,
        createdAt: params.nowIso,
      });
    }
  }

  private async applyInboundLeaveRequest(rawPayload: unknown): Promise<number> {
    if (!this.leaveRequestsRepo) return 0;
    const { items } = leaveRequestBatchPayloadSchema.parse(rawPayload);
    const nowIso = this.clock.now().toISOString();
    let applied = 0;

    for (const item of items) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.resolveEmployeeByCodeOrName(item.employeeCode, item.fullName);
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
            if (existing!.status === 'APPROVED' && existing!.leaveType === 'ANNUAL' && this.leaveBalances) {
              const perYear = durationUnitsByYear(existing!.startDate, existing!.endDate, existing!.session);
              for (const [year, units] of perYear) {
                await this.leaveBalances.post(
                  existing!.employeeId,
                  year,
                  'ADJUSTMENT',
                  units,
                  `[SYNC:${item.externalSyncId}] Hoàn phép do xóa đơn bên HRM`,
                  SYNC_SYSTEM_ACTOR,
                  existing!.id,
                );
              }
            }
            if (existing!.leaveType === 'COMPENSATORY') {
              await this.syncCompHoursForLeave({
                employeeId: existing!.employeeId,
                leaveRequestId: existing!.id,
                externalSyncId: item.externalSyncId,
                leaveType: existing!.leaveType,
                workDate: existing!.startDate,
                compHours: existing!.compHours,
                status: 'CANCELLED',
                deleted: true,
                nowIso,
              });
            }
            await this.leaveRequestsRepo!.softDelete(existing!.id, nowIso);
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
        (['WEEKLY', 'HOLIDAY', 'HOLIDAY_COMP', 'WEEKLY_COMP', 'REGIME'].includes(leaveType)
          ? null
          : 'Đồng bộ từ HRM_System');
      const nextCompHours =
        leaveType === 'COMPENSATORY' ? (item.compOffHours ?? (session === 'FULL_DAY' ? 8 : 4)) : null;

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
          compHours: nextCompHours,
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
          if (created.leaveType === 'COMPENSATORY') {
            await this.syncCompHoursForLeave({
              employeeId: created.employeeId,
              leaveRequestId: created.id,
              externalSyncId: item.externalSyncId,
              leaveType: created.leaveType,
              workDate: created.startDate,
              compHours: created.compHours,
              status: created.status,
              nowIso,
            });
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

      // Multi-day split guard: if HRM updates a single day inside a multi-day Bot request with a different status
      if (
        existing.startDate !== existing.endDate &&
        item.workDate >= existing.startDate &&
        item.workDate <= existing.endDate &&
        existing.status !== item.status &&
        (item.workDate === existing.startDate || item.workDate === existing.endDate)
      ) {
        const trimmedStart = item.workDate === existing.startDate ? addDaysIso(existing.startDate, 1) : existing.startDate;
        const trimmedEnd = item.workDate === existing.endDate ? addDaysIso(existing.endDate, -1) : existing.endDate;
        const newDayCount =
          Math.floor(
            (Date.parse(`${trimmedEnd}T00:00:00Z`) - Date.parse(`${trimmedStart}T00:00:00Z`)) / 86_400_000,
          ) + 1;
        const runSplit = async () => {
          await this.leaveRequestsRepo!.updateAdminFields({
            id: existing!.id,
            leaveType: existing!.leaveType,
            session: existing!.session,
            startDate: trimmedStart,
            endDate: trimmedEnd,
            dayCount: newDayCount,
            durationUnits: durationUnits(trimmedStart, trimmedEnd, existing!.session),
            compHours: existing!.compHours,
            weekKey: existing!.weekKey,
            reason: existing!.reason,
            updatedAt: nowIso,
          });
          if (existing!.status === 'APPROVED' && existing!.leaveType === 'ANNUAL' && this.leaveBalances) {
            const refundUnits = existing!.session === 'FULL_DAY' ? 2 : 1;
            const y = Number(item.workDate.slice(0, 4));
            await this.leaveBalances.post(
              existing!.employeeId,
              y,
              'ADJUSTMENT',
              refundUnits,
              `[SYNC:${item.externalSyncId}] Hoàn 1 ngày tách từ đơn nhiều ngày bên HRM`,
              SYNC_SYSTEM_ACTOR,
              existing!.id,
            );
          }
          const splitUnits = durationUnits(item.workDate, item.workDate, session);
          const splitRecord = {
            id: newId(),
            employeeId: emp.id,
            zaloGroupId: existing!.zaloGroupId,
            zaloBotId: existing!.zaloBotId,
            source: existing!.source,
            sourceMessageId: null,
            rawMessage: null,
            leaveType,
            session,
            startDate: item.workDate,
            endDate: item.workDate,
            dayCount: 1,
            durationUnits: splitUnits,
            compHours: nextCompHours,
            weekKey: leaveType === 'WEEKLY' ? isoWeekKey(item.workDate) : null,
            reason: safeReason,
            status: item.status,
            decidedBy: existing!.decidedBy,
            decidedAt: item.status === 'APPROVED' || item.status === 'REJECTED' ? nowIso : null,
            rejectionReason: item.status === 'REJECTED' ? (item.reviewNote?.trim() || 'Từ chối từ HRM') : null,
            cancelledBy: null,
            cancelledAt: item.status === 'CANCELLED' ? nowIso : null,
            cancelReason: item.status === 'CANCELLED' ? (item.reviewNote?.trim() || 'Hủy từ HRM') : null,
            externalSyncId: item.externalSyncId,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          await this.leaveRequestsRepo!.insert(splitRecord);
          if (splitRecord.leaveType === 'COMPENSATORY') {
            await this.syncCompHoursForLeave({
              employeeId: splitRecord.employeeId,
              leaveRequestId: splitRecord.id,
              externalSyncId: item.externalSyncId,
              leaveType: splitRecord.leaveType,
              workDate: splitRecord.startDate,
              compHours: splitRecord.compHours,
              status: splitRecord.status,
              nowIso,
            });
          }
        };
        if (this.db) await inAsyncTransaction(this.db, runSplit);
        else await runSplit();
        await this.workSchedules.scheduleLeaveSync(existing);
        applied += 1;
        continue;
      }

      if (existing.status !== item.status) {
        const prevStatus = existing.status;
        let updated = existing;
        let didTransition = false;
        const runTransition = async () => {
          const transitioned = await this.leaveRequestsRepo!.transitionStatus({
            id: existing!.id,
            expectedStatus: existing!.status,
            newStatus: item.status,
            decidedBy: existing!.decidedBy,
            decidedAt: existing!.decidedAt ?? nowIso,
            rejectionReason:
              item.status === 'REJECTED' ? (item.reviewNote?.trim() || 'Từ chối từ HRM') : existing!.rejectionReason,
            cancelledBy: null,
            cancelledAt: item.status === 'CANCELLED' ? nowIso : null,
            cancelReason:
              item.status === 'CANCELLED' ? (item.reviewNote?.trim() || 'Hủy từ HRM') : null,
          });
          if (!transitioned) return;
          didTransition = true;
          updated = (await this.leaveRequestsRepo!.findById(existing!.id))!;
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
          if (updated.leaveType === 'COMPENSATORY' || prevStatus === 'APPROVED') {
            await this.syncCompHoursForLeave({
              employeeId: updated.employeeId,
              leaveRequestId: updated.id,
              externalSyncId: item.externalSyncId,
              leaveType: updated.leaveType,
              workDate: updated.startDate,
              compHours: nextCompHours ?? updated.compHours,
              status: item.status,
              nowIso,
            });
          }
        };
        if (this.db) await inAsyncTransaction(this.db, runTransition);
        else await runTransition();
        if (didTransition) {
          await this.workSchedules.clearOverridesForLeave?.(updated);
          await this.workSchedules.scheduleLeaveSync(updated);
          applied += 1;
        }
        continue;
      }

      // Same status — still sync changed shiftCode / compHours / reason on single-day requests
      const fieldsChanged =
        existing.startDate === existing.endDate &&
        (existing.leaveType !== leaveType ||
          existing.session !== session ||
          (existing.compHours ?? null) !== (nextCompHours ?? null) ||
          (existing.reason ?? null) !== safeReason);
      if (fieldsChanged) {
        const runFieldUpdate = async () => {
          const newUnits = durationUnits(item.workDate, item.workDate, session);
          await this.leaveRequestsRepo!.updateAdminFields({
            id: existing!.id,
            leaveType,
            session,
            startDate: item.workDate,
            endDate: item.workDate,
            dayCount: 1,
            durationUnits: newUnits,
            compHours: nextCompHours,
            weekKey: leaveType === 'WEEKLY' ? isoWeekKey(item.workDate) : null,
            reason: safeReason,
            updatedAt: nowIso,
          });
          await this.syncCompHoursForLeave({
            employeeId: existing!.employeeId,
            leaveRequestId: existing!.id,
            externalSyncId: item.externalSyncId,
            leaveType,
            workDate: item.workDate,
            compHours: nextCompHours,
            status: existing!.status,
            nowIso,
          });
        };
        if (this.db) await inAsyncTransaction(this.db, runFieldUpdate);
        else await runFieldUpdate();
        const refreshed = (await this.leaveRequestsRepo.findById(existing.id))!;
        if (refreshed.status === 'APPROVED') {
          await this.workSchedules.clearOverridesForLeave?.(refreshed);
          await this.workSchedules.scheduleLeaveSync(refreshed);
        }
        applied += 1;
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
      const emp = await this.resolveEmployeeByCodeOrName(item.employeeCode, item.fullName);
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

  private async applyInboundShiftRules(rawPayload: unknown): Promise<number> {
    if (!this.shiftRules) return 0;
    const p = shiftRulesPayloadSchema.parse(rawPayload);
    const res = await this.shiftRules.applyExternalShiftRulesSync(
      { ...p, departmentCode: this.defaultDept },
      SYNC_SYSTEM_ACTOR,
    );
    return res.rulesApplied + (res.mealConfigUpdated ? 1 : 0);
  }

  private async applyInboundEmployees(rawPayload: unknown): Promise<number> {
    const { items } = employeesBatchPayloadSchema.parse(rawPayload);
    const nowIso = this.clock.now().toISOString();
    let applied = 0;

    for (const item of items) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      let existing: Employee | null = null;
      if (item.previousEmployeeCode?.trim()) {
        existing = await this.employees.findByCode(item.previousEmployeeCode.trim());
      }
      if (!existing) {
        existing = await this.resolveEmployeeByCodeOrName(item.employeeCode, item.fullName);
      }

      if (item.deleted) {
        if (existing && this.employeeService) {
          await this.employeeService.delete(existing.id, SYNC_SYSTEM_ACTOR, {
            fromExternalSync: true,
          });
          applied += 1;
        }
        continue;
      }

      if (!existing) {
        if (this.employeeService) {
          const created = await this.employeeService.create(
            {
              employeeCode: item.employeeCode.trim(),
              fullName: item.fullName.trim(),
              department: this.defaultDept,
              position: item.position?.trim() || null,
              teamName: item.teamName?.trim() || null,
              phone: item.phone?.trim() || null,
              isActive: item.isActive,
              includeInLunch: item.includeInLunch ?? true,
              includeInDinner: item.includeInDinner ?? true,
            },
            SYNC_SYSTEM_ACTOR,
            { fromExternalSync: true },
          );
          if (item.contractDate && this.leaveLedger) {
            await this.leaveLedger.updateConfig(
              created.id,
              { year: Number(nowIso.slice(0, 4)), contractDate: item.contractDate },
              SYNC_SYSTEM_ACTOR,
              { fromExternalSync: true },
            );
          }
          applied += 1;
        }
        continue;
      }

      if (this.employeeService) {
        await this.employeeService.update(
          existing.id,
          {
            employeeCode: item.employeeCode.trim(),
            fullName: item.fullName.trim(),
            ...(item.position !== undefined ? { position: item.position?.trim() || null } : {}),
            ...(item.teamName !== undefined ? { teamName: item.teamName?.trim() || null } : {}),
            ...(item.phone !== undefined ? { phone: item.phone?.trim() || null } : {}),
            ...(item.includeInLunch !== undefined ? { includeInLunch: item.includeInLunch } : {}),
            ...(item.includeInDinner !== undefined ? { includeInDinner: item.includeInDinner } : {}),
            isActive: item.isActive,
          },
          SYNC_SYSTEM_ACTOR,
          { fromExternalSync: true },
        );
        if (item.contractDate !== undefined && this.leaveLedger) {
          await this.leaveLedger.updateConfig(
            existing.id,
            { year: Number(nowIso.slice(0, 4)), contractDate: item.contractDate },
            SYNC_SYSTEM_ACTOR,
            { fromExternalSync: true },
          );
        }
        applied += 1;
      }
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
    shiftRulesApplied: number;
    employeesApplied: number;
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
    let shiftRulesApplied = 0;
    let employeesApplied = 0;
    let locksApplied = 0;
    let schedulesApplied = 0;
    let timesheetsApplied = 0;
    let overtimeApplied = 0;
    let leaveRequestsApplied = 0;
    let leaveConfigsApplied = 0;
    let skippedLocked = 0;

    // 1. Shift rules & meal config FIRST so all subsequent schedule/timesheet evaluations know custom codes (e.g. NCD)
    if (this.shiftRules && ((snap.shiftRules && snap.shiftRules.length > 0) || snap.mealConfig)) {
      const srRes = await this.shiftRules.applyExternalShiftRulesSync(
        {
          departmentCode: this.defaultDept,
          mode: snap.shiftRules && snap.shiftRules.length > 0 ? 'REPLACE_ALL' : 'MEAL_CONFIG_ONLY',
          mealConfig: snap.mealConfig
            ? {
                extraLunchPerDay: snap.mealConfig.extraLunchPerDay,
                extraDinnerPerDay: snap.mealConfig.extraDinnerPerDay,
              }
            : undefined,
          rules: snap.shiftRules,
          updatedAt: this.clock.now().toISOString(),
        },
        SYNC_SYSTEM_ACTOR,
      );
      shiftRulesApplied = srRes.rulesApplied + (srRes.mealConfigUpdated ? 1 : 0);
    }

    // 2. Employees SECOND so new/renamed staff resolve properly for schedules/timesheets/leaves/overtime
    if (snap.employees && snap.employees.length > 0) {
      employeesApplied = await this.applyInboundEmployees({ items: snap.employees });
    }

    // 3. Locks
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

    // 4. Schedules (per-item lock skip)
    for (const item of snap.schedules) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.resolveEmployeeByCodeOrName(item.employeeCode, item.fullName);
      if (!emp) continue;
      try {
        const shiftCode = item.deleted
          ? ''
          : await this.resolveInboundScheduleShiftCode(emp.id, item.workDate, item.shiftCode);
        await this.workSchedules.setCellOverride(
          {
            department: this.defaultDept,
            employeeId: emp.id,
            workDate: item.workDate,
            shiftCode,
            cellNote: item.cellNote ?? null,
            hasLunch: item.hasLunch ?? null,
            hasDinner: item.hasDinner ?? null,
            isManualMealOverride: item.isManualMealOverride,
            resetToTemplate: Boolean(item.deleted || !shiftCode.trim()),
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

    // 5. Timesheets (per-item lock skip)
    for (const item of snap.timesheets) {
      if (isIgnoredEmployeeCode(item.employeeCode)) continue;
      const emp = await this.resolveEmployeeByCodeOrName(item.employeeCode, item.fullName);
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

    // 6. Overtime (per-item lock skip so 1 locked record never aborts the batch)
    if (snap.overtime && snap.overtime.length > 0) {
      for (const otItem of snap.overtime) {
        try {
          overtimeApplied += await this.applyInboundOvertime({ items: [otItem] });
        } catch (err) {
          if (err instanceof LockedError) skippedLocked += 1;
          else throw err;
        }
      }
    }

    // 7. Leave requests (per-item lock skip)
    if (snap.leaveRequests && snap.leaveRequests.length > 0) {
      for (const lrItem of snap.leaveRequests) {
        try {
          leaveRequestsApplied += await this.applyInboundLeaveRequest({ items: [lrItem] });
        } catch (err) {
          if (err instanceof LockedError) skippedLocked += 1;
          else throw err;
        }
      }
    }

    // 8. Leave configs
    if (snap.leaveConfigs && snap.leaveConfigs.length > 0) {
      leaveConfigsApplied = await this.applyInboundLeaveConfig({ items: snap.leaveConfigs });
    }

    this.realtime.publish([
      'shift_rules',
      'employees',
      'work_schedules',
      'timesheets',
      'overtime',
      'leave_requests',
      'leave_ledger',
    ]);
    return {
      shiftRulesApplied,
      employeesApplied,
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
