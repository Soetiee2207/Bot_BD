import { Badge } from '@/components/ui/badge';
import type { LeaveStatus, LeaveType } from '@/types/api.types';
import type { LeaveRequest } from '@/types/leave-request.types';

const STATUS_CONFIG: Record<
  LeaveStatus,
  { label: string; className?: string; variant: 'outline' | 'secondary' | 'destructive' | 'default' }
> = {
  SUBMITTED: {
    label: 'Đã gửi',
    variant: 'outline',
    className: 'bg-sky-50 text-sky-700 border-sky-200',
  },
  PENDING: {
    label: 'Đang chờ xử lý',
    variant: 'outline',
    className: 'bg-amber-50 text-amber-800 border-amber-300',
  },
  APPROVED: {
    label: 'Được chấp thuận',
    variant: 'outline',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-300',
  },
  REJECTED: {
    label: 'Bị từ chối',
    variant: 'destructive',
    className: 'bg-gradient-to-r from-rose-500 to-pink-600 text-white border-0',
  },
  CANCELLED: {
    label: 'Đã hủy',
    variant: 'outline',
    className: 'bg-slate-100 text-slate-700 border-slate-300',
  },
};

export function LeaveRequestStatusBadge({ status }: { status: LeaveStatus }) {
  const cfg = STATUS_CONFIG[status];
  return (
    <Badge variant={cfg.variant} className={cfg.className}>
      {cfg.label}
    </Badge>
  );
}

export const LEAVE_TYPE_OPTIONS: Array<{ value: LeaveType; label: string }> = [
  { value: 'WEEKLY', label: 'Nghỉ tuần (NT)' },
  { value: 'ANNUAL', label: 'Nghỉ phép (NP)' },
  { value: 'UNPAID', label: 'Nghỉ không lương (OL)' },
  { value: 'COMPENSATORY', label: 'Nghỉ bù (NB)' },
  { value: 'HOLIDAY_COMP', label: 'Nghỉ bù lễ (BL)' },
  { value: 'WEEKLY_COMP', label: 'Bù tuần (BT)' },
  { value: 'INSURANCE', label: 'Nghỉ bảo hiểm (BH)' },
  { value: 'MATERNITY', label: 'Nghỉ thai sản (TS)' },
  { value: 'BUSINESS_TRIP', label: 'Công tác (CT)' },
  { value: 'HOLIDAY', label: 'Nghỉ lễ (L)' },
];

export const LEAVE_STATUS_OPTIONS: Array<{ value: LeaveStatus; label: string }> = [
  { value: 'SUBMITTED', label: 'Đã gửi' },
  { value: 'PENDING', label: 'Đang chờ xử lý' },
  { value: 'APPROVED', label: 'Được chấp thuận' },
  { value: 'REJECTED', label: 'Bị từ chối' },
  { value: 'CANCELLED', label: 'Đã hủy' },
];

export function formatLeaveDuration(
  req: Pick<LeaveRequest, 'leaveType' | 'durationSessions' | 'durationDays' | 'compHours' | 'excelSymbol'>,
): string {
  if (req.leaveType === 'COMPENSATORY' && req.compHours && req.compHours > 0) {
    return `${req.compHours} giờ (${req.excelSymbol || `NB-${req.compHours}`})`;
  }
  if (req.leaveType === 'WEEKLY') {
    return `${req.durationSessions ?? 0} buổi`;
  }
  return `${req.durationDays ?? 0} ngày`;
}
