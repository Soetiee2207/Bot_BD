import { useEffect, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { DateInputVn } from '@/components/ui/date-input-vn';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { LEAVE_TYPE_OPTIONS } from '@/components/leave-requests/leave-request-status-badge';
import { getTodayVietnamDate } from '@/lib/date-vn';
import { normalizeApiError } from '@/services/api.client';
import { leaveRequestService } from '@/services/leave-request.service';
import type { LeaveSession, LeaveType } from '@/types/api.types';
import type { Employee } from '@/types/employee.types';
import type { LeaveRequest } from '@/types/leave-request.types';

export interface LeaveRequestFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request?: LeaveRequest | null;
  employees: Employee[];
  defaultDate?: string;
  onSaved: () => void;
}

export function LeaveRequestFormDialog({
  open,
  onOpenChange,
  request,
  employees,
  defaultDate,
  onSaved,
}: LeaveRequestFormDialogProps) {
  const isEditing = Boolean(request);
  const [employeeCode, setEmployeeCode] = useState('');
  const [leaveType, setLeaveType] = useState<LeaveType>('ANNUAL');
  const [session, setSession] = useState<LeaveSession>('FULL_DAY');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [compHours, setCompHours] = useState('4');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (request) {
      setEmployeeCode(request.employee?.employeeCode ?? '');
      setLeaveType(request.leaveType);
      setSession(request.session);
      setStartDate(request.startDate);
      setEndDate(request.endDate);
      setCompHours(String(request.compHours ?? (request.session === 'FULL_DAY' ? 8 : 4)));
      setReason(request.reason ?? '');
    } else {
      const initDate = defaultDate || getTodayVietnamDate();
      setEmployeeCode(employees[0]?.employeeCode ?? '');
      setLeaveType('ANNUAL');
      setSession('FULL_DAY');
      setStartDate(initDate);
      setEndDate(initDate);
      setCompHours('4');
      setReason('');
    }
  }, [open, request, employees, defaultDate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!isEditing && !employeeCode) {
      toast.error('Vui lòng chọn nhân viên.');
      return;
    }
    if (!startDate) {
      toast.error('Vui lòng chọn ngày nghỉ.');
      return;
    }
    const effectiveEndDate = leaveType === 'WEEKLY' ? startDate : endDate || startDate;
    if (effectiveEndDate < startDate) {
      toast.error('Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.');
      return;
    }

    let parsedCompHours: number | null = null;
    if (leaveType === 'COMPENSATORY') {
      const n = Number(compHours.replace(',', '.'));
      if (!Number.isFinite(n) || n < 0.5 || n >= 24) {
        toast.error('Số giờ nghỉ bù phải từ 0.5 đến dưới 24 giờ.');
        return;
      }
      parsedCompHours = n;
    }

    setSaving(true);
    try {
      if (request) {
        await leaveRequestService.update(request.id, {
          leaveType,
          session,
          startDate,
          endDate: effectiveEndDate,
          compHours: parsedCompHours,
          reason: reason.trim() || null,
        });
        toast.success('Đã cập nhật đơn xin nghỉ.');
      } else {
        await leaveRequestService.create({
          employeeCode,
          leaveType,
          session,
          startDate,
          endDate: effectiveEndDate,
          compHours: parsedCompHours,
          reason: reason.trim() || null,
        });
        toast.success('Đã tạo đơn xin nghỉ mới.');
      }
      onOpenChange(false);
      onSaved();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {isEditing ? 'Chỉnh sửa đơn xin nghỉ' : 'Thêm đơn xin nghỉ mới'}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <div className="space-y-1">
            <label className="block text-xs font-medium">Nhân viên *</label>
            {isEditing ? (
              <Input
                value={
                  request?.employee
                    ? `${request.employee.employeeCode} - ${request.employee.fullName}`
                    : request?.employeeId ?? ''
                }
                disabled
              />
            ) : (
              <Select value={employeeCode} onValueChange={setEmployeeCode}>
                <SelectTrigger>
                  <SelectValue placeholder="Chọn nhân viên" />
                </SelectTrigger>
                <SelectContent>
                  {employees.map((emp) => (
                    <SelectItem key={emp.id} value={emp.employeeCode}>
                      {emp.employeeCode} - {emp.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-xs font-medium">Loại xin nghỉ *</label>
              <Select value={leaveType} onValueChange={(v) => setLeaveType(v as LeaveType)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LEAVE_TYPE_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium">Buổi nghỉ *</label>
              <Select value={session} onValueChange={(v) => setSession(v as LeaveSession)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="FULL_DAY">Cả ngày</SelectItem>
                  <SelectItem value="MORNING">Buổi sáng</SelectItem>
                  <SelectItem value="AFTERNOON">Buổi chiều</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-xs font-medium">Từ ngày *</label>
              <DateInputVn
                value={startDate}
                onChange={(val) => {
                  setStartDate(val);
                  if (leaveType === 'WEEKLY' || !endDate || endDate < val) {
                    setEndDate(val);
                  }
                }}
                className="w-full"
                required
              />
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-medium">Đến ngày</label>
              <DateInputVn
                value={leaveType === 'WEEKLY' ? startDate : endDate}
                disabled={leaveType === 'WEEKLY'}
                onChange={setEndDate}
                className="w-full"
              />
            </div>
          </div>

          {leaveType === 'COMPENSATORY' && (
            <div className="space-y-1">
              <label className="block text-xs font-medium">Số giờ nghỉ bù (NB) *</label>
              <Input
                value={compHours}
                onChange={(e) => setCompHours(e.target.value)}
                placeholder="vd: 4 hoặc 8"
                required
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-xs font-medium">
              {leaveType === 'WEEKLY' ||
              leaveType === 'HOLIDAY' ||
              leaveType === 'HOLIDAY_COMP' ||
              leaveType === 'WEEKLY_COMP'
                ? 'Lý do (tùy chọn)'
                : 'Lý do *'}
            </label>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={
                leaveType === 'WEEKLY' ||
                leaveType === 'HOLIDAY' ||
                leaveType === 'HOLIDAY_COMP' ||
                leaveType === 'WEEKLY_COMP'
                  ? 'Không bắt buộc đối với loại nghỉ này...'
                  : 'Nhập lý do xin nghỉ...'
              }
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
              Hủy
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Đang lưu...' : isEditing ? 'Lưu thay đổi' : 'Tạo đơn'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
