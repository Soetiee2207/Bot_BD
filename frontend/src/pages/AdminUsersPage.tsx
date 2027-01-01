import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { Badge } from '@/components/ui/badge';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import type { AdminUserRecord } from '@/types/admin-user.types';
import type { AdminRole } from '@/types/auth.types';

export function AdminUsersPage() {
  const { user: currentUser } = useAuth();
  const [users, setUsers] = useState<AdminUserRecord[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Create/Edit modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserRecord | null>(null);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState<AdminRole>('DEPARTMENT_MANAGER');
  const [department, setDepartment] = useState('');
  const [password, setPassword] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Reset password modal
  const [resetTarget, setResetTarget] = useState<AdminUserRecord | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const loadSeqRef = useRef(0);

  const loadData = useCallback(async (silent = false) => {
    const seq = ++loadSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const [userList, deptList] = await Promise.all([
        adminUserService.list(),
        adminUserService.listDepartments().catch(() => [] as string[]),
      ]);
      if (seq !== loadSeqRef.current) return;
      setUsers(userList);
      setDepartments(deptList);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (!silent) setErrorMessage(normalizeApiError(err).message);
    } finally {
      if (!silent && seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeRefresh(
    ['admin_users'],
    () => loadData(true),
    { paused: formOpen || Boolean(resetTarget) },
  );

  const openCreateModal = () => {
    setEditingUser(null);
    setUsername('');
    setFullName('');
    setRole('DEPARTMENT_MANAGER');
    setDepartment(departments[0] ?? '');
    setPassword('');
    setIsActive(true);
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (u: AdminUserRecord) => {
    setEditingUser(u);
    setUsername(u.username);
    setFullName(u.fullName);
    setRole(u.role);
    setDepartment(u.department ?? '');
    setPassword('');
    setIsActive(u.isActive);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!fullName.trim()) {
      setFormError('Họ tên là bắt buộc.');
      return;
    }
    if (role === 'DEPARTMENT_MANAGER' && !department.trim()) {
      setFormError('Trưởng phòng bắt buộc phải gắn với một phòng ban.');
      return;
    }
    if (!editingUser && password.length < 12) {
      setFormError('Mật khẩu phải có ít nhất 12 ký tự (gồm chữ hoa, chữ thường và số).');
      return;
    }

    setSaving(true);
    try {
      if (editingUser) {
        await adminUserService.update(editingUser.id, {
          fullName: fullName.trim(),
          role,
          department: role === 'DEPARTMENT_MANAGER' ? department.trim() : department.trim() || null,
          isActive,
        });
        toast.success('Đã cập nhật tài khoản.');
      } else {
        await adminUserService.create({
          username: username.trim(),
          fullName: fullName.trim(),
          password,
          role,
          department: role === 'DEPARTMENT_MANAGER' ? department.trim() : department.trim() || null,
          isActive,
        });
        toast.success('Đã tạo tài khoản quản trị mới.');
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      const msg = normalizeApiError(err).message;
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (u: AdminUserRecord) => {
    try {
      await adminUserService.update(u.id, { isActive: !u.isActive });
      toast.success(!u.isActive ? `Đã mở khóa ${u.username}.` : `Đã khóa tài khoản ${u.username}.`);
      await loadData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleDeleteUser = async (u: AdminUserRecord) => {
    if (!window.confirm(`Xác nhận xóa tài khoản "@${u.username}" (${u.fullName})?`)) return;
    try {
      await adminUserService.delete(u.id);
      toast.success(`Đã xóa tài khoản @${u.username}.`);
      await loadData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError(null);
    if (newPassword.length < 12) {
      setResetError('Mật khẩu mới phải có ít nhất 12 ký tự (gồm chữ hoa, chữ thường và số).');
      return;
    }
    setResetting(true);
    try {
      await adminUserService.resetPassword(resetTarget.id, newPassword);
      toast.success(`Đã đặt lại mật khẩu cho @${resetTarget.username}.`);
      setResetTarget(null);
      setNewPassword('');
    } catch (err) {
      const msg = normalizeApiError(err).message;
      setResetError(msg);
      toast.error(msg);
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Tạo tài khoản cho Trưởng phòng từng bộ phận. Trưởng phòng chỉ thấy nhân viên và đơn nghỉ phép thuộc phòng ban mình.
        </p>
        <Button onClick={openCreateModal}>
          <Plus className="h-4 w-4" />
          Tạo tài khoản Trưởng phòng
        </Button>
      </div>

      <div className="rounded-lg border bg-background">
        {loading && (
          <div className="p-4">
            <LoadingState rows={4} />
          </div>
        )}

        {!loading && errorMessage && (
          <div className="p-4">
            <ErrorState
              title="Không thể tải danh sách tài khoản"
              message={errorMessage}
              onRetry={() => void loadData()}
            />
          </div>
        )}

        {!loading && !errorMessage && users.length === 0 && (
          <div className="p-4">
            <EmptyState
              className="border-0 py-10"
              icon={<ShieldCheck className="h-5 w-5" />}
              title="Chưa có tài khoản nào"
            />
          </div>
        )}

        {!loading && !errorMessage && users.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Tên đăng nhập</TableHead>
                <TableHead>Họ và tên</TableHead>
                <TableHead>Vai trò</TableHead>
                <TableHead>Phòng ban</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => {
                const isSelf = currentUser?.id === u.id;
                return (
                  <TableRow key={u.id}>
                    <TableCell className="font-mono text-xs font-medium">
                      @{u.username}
                      {isSelf && (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          Bạn
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>{u.fullName}</TableCell>
                    <TableCell>
                      <Badge variant={u.role === 'SUPER_ADMIN' ? 'default' : 'secondary'}>
                        {u.role === 'SUPER_ADMIN' ? 'Admin chính' : 'Trưởng phòng'}
                      </Badge>
                    </TableCell>
                    <TableCell>{u.department || 'Toàn công ty'}</TableCell>
                    <TableCell>
                      <Badge variant={u.isActive ? 'default' : 'secondary'}>
                        {u.isActive ? 'Hoạt động' : 'Đã khóa'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button variant="ghost" size="sm" onClick={() => openEditModal(u)}>
                          <Pencil className="h-3.5 w-3.5" />
                          Sửa
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setResetTarget(u);
                            setNewPassword('');
                            setResetError(null);
                          }}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          Đổi MK
                        </Button>
                        {!isSelf && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void handleToggleActive(u)}
                            >
                              {u.isActive ? 'Khóa' : 'Mở khóa'}
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                              onClick={() => void handleDeleteUser(u)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Xóa
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </div>

      {/* CREATE / EDIT MODAL */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingUser ? `Chỉnh sửa @${editingUser.username}` : 'Tạo tài khoản quản trị mới'}
            </DialogTitle>
          </DialogHeader>

          <form onSubmit={(e) => void handleSave(e)} className="space-y-3" noValidate>
            {formError && (
              <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {!editingUser && (
              <div className="space-y-1">
                <label className="block text-xs font-medium">
                  Tên đăng nhập <span className="text-destructive">*</span>
                </label>
                <Input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="vd: truongphong_it"
                  disabled={saving}
                />
              </div>
            )}

            <div className="space-y-1">
              <label className="block text-xs font-medium">
                Họ và tên <span className="text-destructive">*</span>
              </label>
              <Input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Nguyễn Văn A"
                disabled={saving}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label className="block text-xs font-medium">Vai trò</label>
                <Select
                  value={role}
                  onValueChange={(v) => setRole(v as AdminRole)}
                  disabled={saving}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DEPARTMENT_MANAGER">Trưởng phòng</SelectItem>
                    <SelectItem value="SUPER_ADMIN">Admin chính</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium">
                  Phòng ban {role === 'DEPARTMENT_MANAGER' && <span className="text-destructive">*</span>}
                </label>
                <Input
                  list="department-suggestions"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder={role === 'DEPARTMENT_MANAGER' ? 'vd: BD' : 'Không bắt buộc'}
                  disabled={saving}
                />
                <datalist id="department-suggestions">
                  {departments.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
            </div>

            {!editingUser && (
              <div className="space-y-1">
                <label className="block text-xs font-medium">
                  Mật khẩu ban đầu <span className="text-destructive">*</span>
                </label>
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Tối thiểu 12 ký tự (Hoa, thường, số)"
                  disabled={saving}
                />
              </div>
            )}

            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              Cho phép đăng nhập (Hoạt động)
            </label>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setFormOpen(false)}
                disabled={saving}
              >
                Hủy
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {editingUser ? 'Lưu thay đổi' : 'Tạo tài khoản'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* RESET PASSWORD MODAL */}
      <Dialog open={Boolean(resetTarget)} onOpenChange={(o) => !o && setResetTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Đặt lại mật khẩu cho @{resetTarget?.username}</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleResetPassword(e)} className="space-y-3" noValidate>
            {resetError && (
              <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{resetError}</span>
              </div>
            )}
            <div className="space-y-1">
              <label className="block text-xs font-medium">Mật khẩu mới</label>
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Tối thiểu 12 ký tự (Hoa, thường, số)"
                disabled={resetting}
              />
            </div>
            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setResetTarget(null)}
                disabled={resetting}
              >
                Hủy
              </Button>
              <Button type="submit" disabled={resetting}>
                {resetting && <Loader2 className="h-4 w-4 animate-spin" />}
                Xác nhận đặt lại
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
