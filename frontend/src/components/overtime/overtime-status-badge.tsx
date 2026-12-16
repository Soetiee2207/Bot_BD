import { Badge } from '@/components/ui/badge';
import type { OvertimeStatus } from '@/types/overtime.types';

const OVERTIME_STATUS_CONFIG: Record<
  OvertimeStatus,
  { label: string; variant: 'outline' | 'destructive'; className?: string }
> = {
  PENDING: {
    label: 'Chờ duyệt',
    variant: 'outline',
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  APPROVED: {
    label: 'Đã duyệt',
    variant: 'outline',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  REJECTED: {
    label: 'Từ chối',
    variant: 'destructive',
  },
};

export const OVERTIME_PROCESSED_STATUS_OPTIONS: Array<{
  value: 'PROCESSED' | 'APPROVED' | 'REJECTED';
  label: string;
}> = [
  { value: 'APPROVED', label: 'Đã duyệt' },
  { value: 'REJECTED', label: 'Từ chối' },
  { value: 'PROCESSED', label: 'Tất cả đã xử lý' },
];

export function OvertimeStatusBadge({ status }: { status: OvertimeStatus }) {
  const cfg = OVERTIME_STATUS_CONFIG[status] ?? OVERTIME_STATUS_CONFIG.APPROVED;
  return (
    <Badge variant={cfg.variant} className={cfg.className}>
      {cfg.label}
    </Badge>
  );
}
