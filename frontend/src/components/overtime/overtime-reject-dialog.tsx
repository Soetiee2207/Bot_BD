import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { formatDdMmYyyy } from '@/lib/date-vn';
import { normalizeApiError } from '@/services/api.client';
import { overtimeService } from '@/services/overtime.service';
import type { OvertimeRecordItem } from '@/types/overtime.types';

const QUICK_REJECTION_REASONS = [
  'Sai khung giờ',
  'Không có kế hoạch tăng ca',
  'Trùng bản ghi',
] as const;

export interface OvertimeRejectDialogProps {
  record: OvertimeRecordItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRejected?: (recordId: string) => void;
}

export function OvertimeRejectDialog({
  record,
  open,
  onOpenChange,
  onRejected,
}: OvertimeRejectDialogProps) {
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setReason('');
    }
  }, [open, record?.id]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!record || submitting) return;
    const trimmed = reason.trim();
    if (!trimmed) {
      toast.error('Vui lòng nhập lý do từ chối.');
      return;
    }

    setSubmitting(true);
    try {
      await overtimeService.reject(record.id, trimmed);
      toast.success('Đã từ chối bản ghi tăng ca.');
      onOpenChange(false);
      onRejected?.(record.id);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const empLabel = record?.employee
    ? `${record.employee.employeeCode} - ${record.employee.fullName}`
    : (record?.employeeId ?? '');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <XCircle className="h-4 w-4" />
            Từ chối bản ghi tăng ca
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          {record && (
            <div className="rounded-md border bg-muted/40 p-3 text-xs space-y-1">
              <div className="font-medium text-foreground">{empLabel}</div>
              <div className="text-muted-foreground">
                Ngày {formatDdMmYyyy(record.workDate)}
                {record.startTime && record.endTime
                  ? ` (${record.startTime} - ${record.endTime})`
                  : ''}{' '}
                • +{record.hours}h
              </div>
              <div className="text-muted-foreground">Công việc: {record.workDescription}</div>
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="ot-reject-reason" className="block text-xs font-medium">
              Lý do từ chối <span className="text-destructive">*</span>
            </label>
            <Input
              id="ot-reject-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Nhập lý do từ chối tăng ca..."
              maxLength={500}
              disabled={submitting}
              autoFocus
            />
            <div className="flex flex-wrap gap-1.5 pt-1">
              {QUICK_REJECTION_REASONS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={submitting}
                  onClick={() => setReason(preset)}
                  className="rounded-md border bg-background px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              Hủy
            </Button>
            <Button type="submit" variant="destructive" disabled={submitting || !reason.trim()}>
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {submitting ? 'Đang xử lý...' : 'Xác nhận từ chối'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
