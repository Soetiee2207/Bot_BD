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
import { useAuth } from '@/hooks/use-auth';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import type { Employee } from '@/types/employee.types';

const EMPLOYEE_CODE_REGEX = /^[A-Za-z0-9._-]+$/;
const PHONE_REGEX = /^\+?[0-9][0-9 .-]{6,18}[0-9]$/;

export interface EmployeeFormDialogProps {
  open: boolean;
  employee: Employee | null;
  onOpenChange: (open: boolean) => void;
  onSaved: (employee: Employee) => void;
}

export function EmployeeFormDialog({
  open,
  employee,
  onOpenChange,
  onSaved,
}: EmployeeFormDialogProps) {
  const { user } = useAuth();
  const isDepartmentManager = user?.role === 'DEPARTMENT_MANAGER';
  const lockedDepartment = isDepartmentManager ? user?.department ?? '' : '';
  const isEdit = employee !== null;

  const [employeeCode, setEmployeeCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [department, setDepartment] = useState('');
  const [position, setPosition] = useState('');
  const [teamName, setTeamName] = useState('');
  const [canRegisterZalo, setCanRegisterZalo] = useState(false);
  const [phone, setPhone] = useState('');
  const [zaloUserId, setZaloUserId] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [includeInLunch, setIncludeInLunch] = useState(true);
  const [includeInDinner, setIncludeInDinner] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [positionSuggestions, setPositionSuggestions] = useState<string[]>([]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const targetDept = isDepartmentManager ? lockedDepartment : department.trim() || undefined;
    void adminUserService
      .listPositions(targetDept)
      .then((list) => {
        if (!cancelled) setPositionSuggestions(list);
      })
      .catch(() => {
        if (!cancelled) setPositionSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, isDepartmentManager, lockedDepartment, department]);

  useEffect(() => {
    if (!open) return;
    if (employee) {
      setEmployeeCode(employee.employeeCode);
      setFullName(employee.fullName);
      setDepartment(isDepartmentManager ? lockedDepartment : employee.department ?? '');
      setPosition(employee.position ?? '');
      setTeamName(employee.teamName ?? '');
      setCanRegisterZalo(employee.canRegisterZalo);
      setPhone(employee.phone ?? '');
      setZaloUserId(employee.zaloUserId ?? '');
      setIsActive(employee.isActive);
      setIncludeInLunch(employee.includeInLunch !== false);
      setIncludeInDinner(employee.includeInDinner !== false);
    } else {
      setEmployeeCode('');
      setFullName('');
      setDepartment(isDepartmentManager ? lockedDepartment : 'BD');
      setPosition('');
      setTeamName('');
      setCanRegisterZalo(false);
      setPhone('');
      setZaloUserId('');
      setIsActive(true);
      setIncludeInLunch(true);
      setIncludeInDinner(true);
    }
    setErrorMessage(null);
  }, [open, employee, isDepartmentManager, lockedDepartment]);

  const validate = (): string | null => {
    const code = employeeCode.trim();
    const name = fullName.trim();
    const dept = department.trim();
    const pos = position.trim();
    const team = teamName.trim();
    const phoneVal = phone.trim();
    const zaloVal = zaloUserId.trim();

    if (!code) {
      return 'Mã nhân viên là bắt buộc.';
    }
    if (code.length > 32) {
      return 'Mã nhân viên tối đa 32 ký tự.';
    }
    if (!EMPLOYEE_CODE_REGEX.test(code)) {
      return 'Mã nhân viên chỉ gồm chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.';
    }
    if (!name) {
      return 'Họ và tên là bắt buộc.';
    }
    if (name.length > 150) {
      return 'Họ và tên tối đa 150 ký tự.';
    }
    if (dept.length > 100) {
      return 'Phòng ban tối đa 100 ký tự.';
    }
    if (pos.length > 150) {
      return 'Chức vụ tối đa 150 ký tự.';
    }
    if (team.length > 100) {
      return 'Tên tổ tối đa 100 ký tự.';
    }
    if (phoneVal && !PHONE_REGEX.test(phoneVal)) {
      return 'Số điện thoại không hợp lệ.';
    }
    if (zaloVal && zaloVal.length > 128) {
      return 'Zalo User ID tối đa 128 ký tự.';
    }
    return null;
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setErrorMessage(validationError);
      return;
    }

    const code = employeeCode.trim();
    const name = fullName.trim();
    const dept = department.trim();
    const pos = position.trim();
    const team = teamName.trim();
    const phoneVal = phone.trim();
    const zaloVal = zaloUserId.trim();

    setSubmitting(true);
    setErrorMessage(null);

    try {
      let saved: Employee;
      if (isEdit && employee) {
        saved = await employeeService.update(employee.id, {
          employeeCode: code,
          fullName: name,
          department: dept ? dept : null,
          position: pos ? pos : null,
          teamName: team ? team : null,
          canRegisterZalo,
          phone: phoneVal ? phoneVal : null,
          zaloUserId: zaloVal ? zaloVal : null,
          isActive,
          includeInLunch,
          includeInDinner,
        });
        toast.success('Đã cập nhật nhân viên và đồng bộ sang Lịch làm việc, Bảng chấm công & Kế hoạch ngày.');
      } else {
        saved = await employeeService.create({
          employeeCode: code,
          fullName: name,
          department: dept ? dept : null,
          position: pos ? pos : null,
          teamName: team ? team : null,
          canRegisterZalo,
          phone: phoneVal ? phoneVal : null,
          zaloUserId: zaloVal ? zaloVal : null,
          includeInLunch,
          includeInDinner,
        });
        toast.success('Đã thêm nhân viên và đồng bộ sang Lịch làm việc, Bảng chấm công & Kế hoạch ngày.');
      }
      onSaved(saved);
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
          <DialogTitle>{isEdit ? 'Chỉnh sửa nhân viên' : 'Thêm nhân viên'}</DialogTitle>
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

          <div className="space-y-1.5">
            <label htmlFor="employeeCode" className="block text-xs font-medium text-foreground">
              Mã nhân viên <span className="text-destructive">*</span>
            </label>
            <Input
              id="employeeCode"
              value={employeeCode}
              onChange={(e) => setEmployeeCode(e.target.value)}
              placeholder="Ví dụ: NV001"
              disabled={submitting}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="fullName" className="block text-xs font-medium text-foreground">
              Họ và tên <span className="text-destructive">*</span>
            </label>
            <Input
              id="fullName"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Nguyễn Văn A"
              disabled={submitting}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="department" className="block text-xs font-medium text-foreground">
              Phòng ban
            </label>
            <Input
              id="department"
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              placeholder="Ví dụ: BD"
              disabled={submitting || isDepartmentManager}
            />
            {isDepartmentManager && (
              <p className="text-[11px] text-muted-foreground">
                Tự động gán theo phòng ban bạn quản lý ({lockedDepartment}).
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="position" className="block text-xs font-medium text-foreground">
              Chức vụ
            </label>
            <Input
              id="position"
              list="bd-position-suggestions"
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              placeholder="Ví dụ: TBP, Lái máy, Phun tưới... (có thể để trống)"
              disabled={submitting}
            />
            <datalist id="bd-position-suggestions">
              {positionSuggestions.map((pos) => (
                <option key={pos} value={pos} />
              ))}
            </datalist>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="teamName" className="block text-xs font-medium text-foreground">
              Tổ chuyên môn
            </label>
            <Input
              id="teamName"
              list="bd-team-suggestions"
              value={teamName}
              onChange={(e) => setTeamName(e.target.value)}
              placeholder="Tổ Máy, Tổ Cảnh quan, Tổ Phun tưới & BVTV"
              disabled={submitting}
            />
            <datalist id="bd-team-suggestions">
              <option value="Tổ Máy" />
              <option value="Tổ Cảnh quan" />
              <option value="Tổ Phun tưới & BVTV" />
              <option value="Tổ BVTV" />
            </datalist>
          </div>

          <label className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs">
            <input
              type="checkbox"
              checked={canRegisterZalo}
              onChange={(e) => setCanRegisterZalo(e.target.checked)}
              disabled={submitting}
            />
            <span className="font-medium text-foreground">
              Cho phép định danh (dk &amp; nhắn lệnh Zalo)
            </span>
          </label>

          <div className="rounded-md border border-amber-200 bg-amber-50/50 p-2.5 text-xs space-y-1.5">
            <div className="font-semibold text-amber-900">Chế độ tính suất ăn (đồng bộ Báo bếp)</div>
            <div className="flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInLunch}
                  onChange={(e) => setIncludeInLunch(e.target.checked)}
                  disabled={submitting}
                />
                Tính suất ăn trưa
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeInDinner}
                  onChange={(e) => setIncludeInDinner(e.target.checked)}
                  disabled={submitting}
                />
                Tính suất ăn tối
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="phone" className="block text-xs font-medium text-foreground">
              Số điện thoại
            </label>
            <Input
              id="phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0912345678"
              disabled={submitting}
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="zaloUserId" className="block text-xs font-medium text-foreground">
              Zalo User ID
            </label>
            <Input
              id="zaloUserId"
              value={zaloUserId}
              onChange={(e) => setZaloUserId(e.target.value)}
              placeholder="ID người dùng trên Zalo (nếu có)"
              disabled={submitting}
            />
          </div>

          {isEdit && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-foreground">Trạng thái</label>
              <Select
                value={isActive ? 'true' : 'false'}
                onValueChange={(val) => setIsActive(val === 'true')}
                disabled={submitting}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="true">Đang hoạt động</SelectItem>
                  <SelectItem value="false">Ngừng hoạt động</SelectItem>
                </SelectContent>
              </Select>
            </div>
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
              {submitting ? 'Đang lưu...' : isEdit ? 'Lưu thay đổi' : 'Thêm mới'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
