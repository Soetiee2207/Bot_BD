import { z } from 'zod';

export const SYNC_ORIGIN_SCHEMA = z.enum(['BOT_BAODUONG', 'HRM_SYSTEM']);
export type SyncOriginType = z.infer<typeof SYNC_ORIGIN_SCHEMA>;

export const SYNC_TOPIC_SCHEMA = z.enum([
  'LOCKS',
  'WORK_SCHEDULE',
  'TIMESHEET',
  'OVERTIME',
  'LEAVE_REQUEST',
  'LEAVE_CONFIG',
]);
export type SyncTopicType = z.infer<typeof SYNC_TOPIC_SCHEMA>;

export const lockEventPayloadSchema = z.discriminatedUnion('lockType', [
  z.object({
    lockType: z.literal('WEEK'),
    departmentCode: z.string().trim().min(1),
    /** ISO Monday YYYY-MM-DD — canonical cross-system key avoiding ISO vs HRM week-number mismatch */
    weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    weekKey: z.string().trim().min(1).optional(),
    year: z.number().int().min(2000).max(2100).optional(),
    weekNumber: z.number().int().min(1).max(53).optional(),
    status: z.enum(['LOCKED', 'UNLOCKED', 'AUTO']),
    reason: z.string().max(255).nullish(),
    updatedAt: z.string(),
  }),
  z.object({
    lockType: z.literal('TIMESHEET'),
    departmentCode: z.string().trim().min(1).nullish(),
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
    periodKey: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
    isLocked: z.boolean(),
    note: z.string().max(255).nullish(),
    updatedAt: z.string(),
  }),
  z.object({
    lockType: z.literal('OVERTIME'),
    departmentCode: z.string().trim().min(1).nullish(),
    year: z.number().int().min(2000).max(2100),
    month: z.number().int().min(1).max(12),
    isLocked: z.boolean(),
    note: z.string().max(255).nullish(),
    updatedAt: z.string(),
  }),
]);
export type LockEventPayload = z.infer<typeof lockEventPayloadSchema>;

export const workScheduleCellEventSchema = z.object({
  employeeCode: z.string().trim().min(1),
  fullName: z.string().trim().min(1).optional(),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  shiftCode: z.string().max(40),
  cellNote: z.string().max(255).nullish(),
  hasLunch: z.boolean().nullish(),
  hasDinner: z.boolean().nullish(),
  isManualMealOverride: z.boolean().optional(),
  deleted: z.boolean().optional(),
  updatedAt: z.string(),
});
export type WorkScheduleCellEventPayload = z.infer<typeof workScheduleCellEventSchema>;

export const timesheetCellEventSchema = z.object({
  employeeCode: z.string().trim().min(1),
  fullName: z.string().trim().min(1).optional(),
  workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  symbol: z.string().max(20).optional(),
  sourceCode: z.string().max(40).nullish(),
  note: z.string().max(255).nullish(),
  isManualOverride: z.boolean().optional(),
  deleted: z.boolean().optional(),
  updatedAt: z.string(),
});
export type TimesheetCellEventPayload = z.infer<typeof timesheetCellEventSchema>;

export const syncEventEnvelopeSchema = z.object({
  eventId: z.string().trim().min(1).max(120),
  origin: SYNC_ORIGIN_SCHEMA,
  topic: SYNC_TOPIC_SCHEMA,
  occurredAt: z.string(),
  payload: z.unknown(),
});
export type SyncEventEnvelope = z.infer<typeof syncEventEnvelopeSchema>;

export const syncBatchBodySchema = z.object({
  events: z.array(syncEventEnvelopeSchema).min(1).max(500),
});

export const workScheduleBatchPayloadSchema = z.object({
  items: z.array(workScheduleCellEventSchema).min(1).max(500),
});

export const timesheetBatchPayloadSchema = z.object({
  items: z.array(timesheetCellEventSchema).min(1).max(500),
});

export const overtimeSyncItemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('OVERTIME_RECORD'),
    externalSyncId: z.string().trim().min(1).max(120),
    employeeCode: z.string().trim().min(1),
    fullName: z.string().trim().min(1).optional(),
    workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z.string().max(10).nullish(),
    endTime: z.string().max(10).nullish(),
    hours: z.number().nonnegative().max(24),
    workDescription: z.string().max(500),
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED']),
    rejectionReason: z.string().max(500).nullish(),
    deleted: z.boolean().optional(),
    updatedAt: z.string(),
  }),
  z.object({
    kind: z.literal('COMP_OFF_DEDUCT'),
    externalSyncId: z.string().trim().min(1).max(120),
    employeeCode: z.string().trim().min(1),
    fullName: z.string().trim().min(1).optional(),
    workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hours: z.number().nonnegative().max(200),
    reason: z.string().max(500),
    status: z.enum(['PENDING', 'APPROVED', 'REJECTED']),
    rejectionReason: z.string().max(500).nullish(),
    deleted: z.boolean().optional(),
    updatedAt: z.string(),
  }),
  z.object({
    kind: z.literal('CARRYOVER'),
    employeeCode: z.string().trim().min(1),
    fullName: z.string().trim().min(1).optional(),
    year: z.number().int().min(2000).max(2100),
    carryOverHours: z.number().min(-500).max(500),
    note: z.string().max(255).nullish(),
    updatedAt: z.string(),
  }),
]);
export type OvertimeSyncItemPayload = z.infer<typeof overtimeSyncItemSchema>;

export const overtimeBatchPayloadSchema = z.object({
  items: z.array(overtimeSyncItemSchema).min(1).max(500),
});

export interface HrmSnapshotResponse {
  departmentCode: string;
  from: string;
  to: string;
  weekLocks: Array<{
    weekStart: string;
    year: number;
    weekNumber: number;
    status: 'LOCKED' | 'UNLOCKED';
    reason: string | null;
    updatedAt: string;
  }>;
  timesheetLocks: Array<{
    year: number;
    month: number;
    isLocked: boolean;
    note: string | null;
    updatedAt: string;
  }>;
  overtimeLocks: Array<{
    year: number;
    month: number;
    isLocked: boolean;
    note: string | null;
    updatedAt: string;
  }>;
  schedules: WorkScheduleCellEventPayload[];
  timesheets: TimesheetCellEventPayload[];
  overtime?: OvertimeSyncItemPayload[];
}

export function isIgnoredEmployeeCode(code: string | null | undefined): boolean {
  if (!code) return true;
  const norm = code.trim().toLowerCase();
  return norm === '' || norm === 'admin';
}

export function verifySyncSecretConstantTime(
  provided: string | string[] | undefined,
  expected: string | null | undefined,
): boolean {
  if (!expected || expected.trim().length === 0) return false;
  const raw = Array.isArray(provided) ? provided[0] : provided;
  if (!raw || raw.trim().length === 0) return false;
  const a = Buffer.from(raw.trim(), 'utf8');
  const b = Buffer.from(expected.trim(), 'utf8');
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}
