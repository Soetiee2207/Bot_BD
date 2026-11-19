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
    className: 'bg-slate-50 text-slate-700 border-slate-200',
  },
  PENDING: {
    label: 'Đang chờ xử lý',
    variant: 'outline',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  APPROVED: {
    label: 'Được chấp thuận',
    variant: 'outline',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  REJECTED: {
    label: 'Bị từ chối',
    variant: 'destructive',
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
  { value: 'WEEKLY', label: 'Nghỉ tuần' },
  { value: 'ANNUAL', label: 'Nghỉ phép' },
  { value: 'UNPAID', label: 'Nghỉ không lương' },
  { value: 'COMPENSATORY', label: 'Nghỉ bù' },
];

export const LEAVE_STATUS_OPTIONS: Array<{ value: LeaveStatus; label: string }> = [
  { value: 'SUBMITTED', label: 'Đã gửi' },
  { value: 'PENDING', label: 'Đang chờ xử lý' },
  { value: 'APPROVED', label: 'Được chấp thuận' },
  { value: 'REJECTED', label: 'Bị từ chối' },
];

export function formatLeaveDuration(req: Pick<LeaveRequest, 'leaveType' | 'durationSessions' | 'durationDays'>): string {
  if (req.leaveType === 'WEEKLY') {
    return `${req.durationSessions ?? 0} buổi`;
  }
  return `${req.durationDays ?? 0} ngày`;
}
