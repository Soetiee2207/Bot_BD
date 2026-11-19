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
import { normalizeApiError } from '@/services/api.client';
import { leaveBalanceService } from '@/services/leave-balance.service';
import type { LeaveBalanceSummary } from '@/types/leave-balance.types';

export interface LeaveBalanceYearDialogProps {
  open: boolean;
  employeeId: string;
  editingBalance: LeaveBalanceSummary | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (summary: LeaveBalanceSummary) => void;
}

function isHalfStep(val: number): boolean {
  return Number.isFinite(val) && Number.isInteger(val * 2);
}

export function LeaveBalanceYearDialog({
  open,
  employeeId,
  editingBalance,
  onOpenChange,
  onSaved,
}: LeaveBalanceYearDialogProps) {
  const isEdit = editingBalance !== null;

  const [year, setYear] = useState('');
  const [annualLimitDays, setAnnualLimitDays] = useState('');
  const [monthlyLimitDays, setMonthlyLimitDays] = useState('');
  const [openingBalanceDays, setOpeningBalanceDays] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingBalance) {
      setYear(String(editingBalance.year));
      setAnnualLimitDays(String(editingBalance.annualLimitDays));
      setMonthlyLimitDays(String(editingBalance.monthlyLimitDays));
      setOpeningBalanceDays('');
      setNotes('');
    } else {
      setYear(String(new Date().getFullYear()));
      setAnnualLimitDays('');
      setMonthlyLimitDays('');
      setOpeningBalanceDays('');
      setNotes('');
    }
    setErrorMessage(null);
  }, [open, editingBalance]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);

    const parsedYear = Number(year);
    const parsedAnnual = Number(annualLimitDays);
    const parsedMonthly = Number(monthlyLimitDays);

    if (!isEdit && (!Number.isInteger(parsedYear) || parsedYear < 2000 || parsedYear > 2100)) {
      setErrorMessage('Năm áp dụng phải từ 2000 đến 2100.');
      return;
    }
    if (annualLimitDays.trim() === '' || !isHalfStep(parsedAnnual) || parsedAnnual < 0) {
      setErrorMessage('Hạn mức phép năm phải là số không âm và là bội số của 0.5.');
      return;
    }
    if (monthlyLimitDays.trim() === '' || !isHalfStep(parsedMonthly) || parsedMonthly < 0) {
      setErrorMessage('Định mức phép tháng phải là số không âm và là bội số của 0.5.');
      return;
    }

    let parsedOpening: number | undefined;
    if (!isEdit && openingBalanceDays.trim() !== '') {
      parsedOpening = Number(openingBalanceDays);
      if (!isHalfStep(parsedOpening) || parsedOpening < 0) {
        setErrorMessage('Số dư đầu kỳ phải là số không âm và là bội số của 0.5.');
        return;
      }
    }

    setSubmitting(true);
    try {
      let summary: LeaveBalanceSummary;
      if (isEdit && editingBalance) {
        summary = await leaveBalanceService.updateLimits(employeeId, editingBalance.year, {
          annualLimitDays: parsedAnnual,
          monthlyLimitDays: parsedMonthly,
        });
        toast.success(`Đã cập nhật hạn mức phép năm ${editingBalance.year}.`);
      } else {
        summary = await leaveBalanceService.createYear(employeeId, {
          year: parsedYear,
          annualLimitDays: parsedAnnual,
          monthlyLimitDays: parsedMonthly,
          ...(parsedOpening !== undefined ? { openingBalanceDays: parsedOpening } : {}),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        });
        toast.success(`Đã thiết lập quỹ phép năm ${parsedYear}.`);
      }
      onSaved(summary);
      onOpenChange(false);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
      toast.error(normalized.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isEdit
              ? `Cập nhật hạn mức năm ${editingBalance?.year}`
              : 'Thiết lập quỹ phép năm'}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          {!isEdit && (
            <div className="space-y-1.5">
              <label htmlFor="balanceYear" className="block text-xs font-medium text-foreground">
                Năm áp dụng <span className="text-destructive">*</span>
              </label>
              <Input
                id="balanceYear"
                type="number"
                min={2000}
                max={2100}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                disabled={submitting}
                required
              />
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="annualLimitDays" className="block text-xs font-medium text-foreground">
                Hạn mức năm (ngày) <span className="text-destructive">*</span>
              </label>
              <Input
                id="annualLimitDays"
                type="number"
                step="0.5"
                min={0}
                value={annualLimitDays}
                onChange={(e) => setAnnualLimitDays(e.target.value)}
                disabled={submitting}
                required
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="monthlyLimitDays" className="block text-xs font-medium text-foreground">
                Định mức tháng (ngày) <span className="text-destructive">*</span>
              </label>
              <Input
                id="monthlyLimitDays"
                type="number"
                step="0.5"
                min={0}
                value={monthlyLimitDays}
                onChange={(e) => setMonthlyLimitDays(e.target.value)}
                disabled={submitting}
                required
              />
            </div>
          </div>

          {!isEdit && (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="openingBalanceDays"
                  className="block text-xs font-medium text-foreground"
                >
                  Số dư đầu kỳ (ngày, tùy chọn)
                </label>
                <Input
                  id="openingBalanceDays"
                  type="number"
                  step="0.5"
                  min={0}
                  value={openingBalanceDays}
                  onChange={(e) => setOpeningBalanceDays(e.target.value)}
                  disabled={submitting}
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="openingNotes" className="block text-xs font-medium text-foreground">
                  Ghi chú đầu kỳ (tùy chọn)
                </label>
                <Input
                  id="openingNotes"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={500}
                  disabled={submitting}
                />
              </div>
            </>
          )}

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {submitting ? 'Đang lưu...' : isEdit ? 'Lưu hạn mức' : 'Thiết lập'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
