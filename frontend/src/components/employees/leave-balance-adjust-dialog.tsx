import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { normalizeApiError } from '@/services/api.client';
import { leaveBalanceService } from '@/services/leave-balance.service';
import type { LeaveBalanceSummary } from '@/types/leave-balance.types';

export interface LeaveBalanceAdjustDialogProps {
  open: boolean;
  employeeId: string;
  summary: LeaveBalanceSummary | null;
  onOpenChange: (open: boolean) => void;
  onAdjusted: () => void;
}

function isHalfStep(val: number): boolean {
  return Number.isFinite(val) && Number.isInteger(val * 2);
}

export function LeaveBalanceAdjustDialog({
  open,
  employeeId,
  summary,
  onOpenChange,
  onAdjusted,
}: LeaveBalanceAdjustDialogProps) {
  const [type, setType] = useState<'ADJUSTMENT' | 'CARRY_OVER'>('ADJUSTMENT');
  const [amountDays, setAmountDays] = useState('');
  const [notes, setNotes] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setType('ADJUSTMENT');
    setAmountDays('');
    setNotes('');
    setConfirming(false);
    setErrorMessage(null);
  }, [open]);

  if (!summary) return null;

  const parsedAmount = Number(amountDays);
  const hasValidAmount =
    amountDays.trim() !== '' &&
    isHalfStep(parsedAmount) &&
    parsedAmount !== 0 &&
    (type !== 'CARRY_OVER' || parsedAmount > 0);
  const projectedBalance = hasValidAmount
    ? summary.remainingAnnualDays + parsedAmount
    : summary.remainingAnnualDays;

  const validate = (): string | null => {
    if (amountDays.trim() === '' || !isHalfStep(parsedAmount) || parsedAmount === 0) {
      return 'Số ngày phải khác 0 và là bội số của 0.5.';
    }
    if (type === 'CARRY_OVER' && parsedAmount <= 0) {
      return 'Phép tồn chuyển tiếp phải là số dương.';
    }
    if (summary.remainingAnnualDays + parsedAmount < 0) {
      return 'Số dư phép năm sau điều chỉnh không được âm.';
    }
    if (!notes.trim()) {
      return 'Lý do điều chỉnh là bắt buộc.';
    }
    return null;
  };

  const handleContinue = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const err = validate();
    if (err) {
      setErrorMessage(err);
      return;
    }
    setErrorMessage(null);
    setConfirming(true);
  };

  const handleConfirmSubmit = async () => {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await leaveBalanceService.postManualTransaction(employeeId, summary.year, {
        type,
        amountDays: parsedAmount,
        notes: notes.trim(),
      });
      toast.success(
        `Đã ghi nhận giao dịch. Số dư mới: ${result.balance.remainingAnnualDays} ngày.`
      );
      onAdjusted();
      onOpenChange(false);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
      setConfirming(false);
      toast.error(normalized.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Điều chỉnh quỹ phép năm {summary.year}</DialogTitle>
        </DialogHeader>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errorMessage}</span>
          </div>
        )}

        {!confirming ? (
          <form onSubmit={handleContinue} className="space-y-4" noValidate>
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">Loại giao dịch</label>
              <Select
                value={type}
                onValueChange={(val: 'ADJUSTMENT' | 'CARRY_OVER') => setType(val)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ADJUSTMENT">Điều chỉnh thủ công (+/-)</SelectItem>
                  <SelectItem value="CARRY_OVER">Phép tồn chuyển tiếp (+)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="adjustAmount" className="block text-xs font-medium text-foreground">
                Số ngày thay đổi <span className="text-destructive">*</span>
              </label>
              <Input
                id="adjustAmount"
                type="number"
                step="0.5"
                value={amountDays}
                onChange={(e) => setAmountDays(e.target.value)}
                placeholder={type === 'CARRY_OVER' ? 'Ví dụ: 2.5' : 'Ví dụ: 1 hoặc -0.5'}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="adjustNotes" className="block text-xs font-medium text-foreground">
                Lý do <span className="text-destructive">*</span>
              </label>
              <Input
                id="adjustNotes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Nhập lý do điều chỉnh hoặc chuyển tiếp phép..."
                maxLength={500}
                required
              />
            </div>

            <div className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground space-y-1">
              <div className="flex justify-between">
                <span>Số dư hiện tại:</span>
                <span className="font-medium text-foreground">
                  {summary.remainingAnnualDays} ngày
                </span>
              </div>
              {hasValidAmount && (
                <div className="flex justify-between">
                  <span>Số dư dự kiến sau điều chỉnh:</span>
                  <span className="font-semibold text-primary">{projectedBalance} ngày</span>
                </div>
              )}
            </div>

            <DialogFooter className="pt-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Hủy
              </Button>
              <Button type="submit">Tiếp tục</Button>
            </DialogFooter>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="rounded-md border p-3 text-sm space-y-2">
              <div className="flex justify-between">
                <span className="text-xs text-muted-foreground">Loại giao dịch</span>
                <span className="font-medium">
                  {type === 'CARRY_OVER' ? 'Phép tồn chuyển tiếp' : 'Điều chỉnh thủ công'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-xs text-muted-foreground">Số ngày thay đổi</span>
                <span className="font-semibold">
                  {parsedAmount > 0 ? `+${parsedAmount}` : parsedAmount} ngày
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-xs text-muted-foreground">Số dư trước → sau</span>
                <span className="font-medium">
                  {summary.remainingAnnualDays} → {projectedBalance} ngày
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-xs text-muted-foreground shrink-0">Lý do</span>
                <span className="text-right text-xs">{notes.trim()}</span>
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={submitting}
                onClick={() => setConfirming(false)}
              >
                Quay lại
              </Button>
              <Button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmSubmit()}
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                {submitting ? 'Đang gửi...' : 'Xác nhận gửi'}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
