import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { normalizeApiError } from '@/services/api.client';

interface ChangePasswordDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  visible: boolean;
  disabled: boolean;
  autoComplete: string;
  placeholder?: string;
  onChange: (value: string) => void;
  onToggleVisible: () => void;
}

function PasswordField({
  id,
  label,
  value,
  visible,
  disabled,
  autoComplete,
  placeholder,
  onChange,
  onToggleVisible,
}: PasswordFieldProps) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      <div className="relative">
        <Input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          autoComplete={autoComplete}
          placeholder={placeholder}
          className="pr-9"
        />
        <button
          type="button"
          onClick={onToggleVisible}
          disabled={disabled}
          className="absolute inset-y-0 right-0 flex items-center px-2.5 text-muted-foreground hover:text-foreground disabled:opacity-50"
          aria-label={visible ? `Ẩn ${label.toLowerCase()}` : `Hiện ${label.toLowerCase()}`}
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

export function ChangePasswordDialog({ open, onOpenChange }: ChangePasswordDialogProps) {
  const navigate = useNavigate();
  const { changePassword } = useAuth();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setShowCurrent(false);
      setShowNew(false);
      setShowConfirm(false);
      setErrorMsg(null);
      setSubmitting(false);
    }
  }, [open]);

  const validate = (): string | null => {
    if (!currentPassword) {
      return 'Vui lòng nhập mật khẩu hiện tại.';
    }
    if (!newPassword) {
      return 'Vui lòng nhập mật khẩu mới.';
    }
    if (newPassword.length < 12) {
      return 'Mật khẩu mới phải có ít nhất 12 ký tự.';
    }
    if (newPassword.trim().length === 0) {
      return 'Mật khẩu mới không được chỉ chứa khoảng trắng.';
    }
    if (!/[A-Z]/.test(newPassword) || !/[a-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      return 'Mật khẩu mới phải bao gồm chữ hoa, chữ thường và chữ số.';
    }
    if (newPassword === currentPassword) {
      return 'Mật khẩu mới không được trùng với mật khẩu hiện tại.';
    }
    if (newPassword !== confirmNewPassword) {
      return 'Xác nhận mật khẩu mới không khớp.';
    }
    return null;
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    const validationError = validate();
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setErrorMsg(null);
    setSubmitting(true);
    try {
      await changePassword({
        currentPassword,
        newPassword,
        confirmNewPassword,
      });
      toast.success('Đổi mật khẩu thành công. Vui lòng đăng nhập lại bằng mật khẩu mới.');
      onOpenChange(false);
      navigate('/login', { replace: true });
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMsg(normalized.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !submitting && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Đổi mật khẩu</DialogTitle>
          <DialogDescription>
            Sau khi đổi mật khẩu thành công, toàn bộ phiên đăng nhập hiện tại sẽ hết hiệu lực.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {errorMsg}
            </div>
          )}

          <PasswordField
            id="current-password"
            label="Mật khẩu hiện tại"
            value={currentPassword}
            visible={showCurrent}
            disabled={submitting}
            autoComplete="current-password"
            onChange={setCurrentPassword}
            onToggleVisible={() => setShowCurrent((v) => !v)}
          />

          <PasswordField
            id="new-password"
            label="Mật khẩu mới"
            value={newPassword}
            visible={showNew}
            disabled={submitting}
            autoComplete="new-password"
            placeholder="Ít nhất 12 ký tự, gồm chữ hoa, thường và số"
            onChange={setNewPassword}
            onToggleVisible={() => setShowNew((v) => !v)}
          />

          <PasswordField
            id="confirm-new-password"
            label="Xác nhận mật khẩu mới"
            value={confirmNewPassword}
            visible={showConfirm}
            disabled={submitting}
            autoComplete="new-password"
            onChange={setConfirmNewPassword}
            onToggleVisible={() => setShowConfirm((v) => !v)}
          />

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              disabled={submitting}
              onClick={() => onOpenChange(false)}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {submitting ? 'Đang cập nhật...' : 'Lưu mật khẩu mới'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
