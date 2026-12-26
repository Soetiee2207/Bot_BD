import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ChevronDown, Cloud, ExternalLink, KeyRound, LogOut, Menu, PanelLeft } from 'lucide-react';
import { ChangePasswordDialog } from '@/components/auth/change-password-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { useAuth } from '@/hooks/use-auth';

export interface HeaderProps {
  onToggleDesktopSidebar: () => void;
  onOpenMobileSidebar: () => void;
  driveFolderUrl?: string | null;
}

const PAGE_TITLES: Record<string, string> = {
  '/': 'Tổng quan',
  '/employees': 'Nhân viên',
  '/leave-requests': 'Duyệt xin nghỉ',
  '/today-leaves': 'Tình hình nghỉ',
  '/work-schedules': 'Lịch làm việc & Báo bếp',
  '/shift-rules': 'Công thức ca & Suất ăn',
  '/leave-ledger': 'Bảng phép năm',
  '/timesheets': 'Bảng chấm công',
  '/work-reports': 'Báo cáo & Kế hoạch công việc',
  '/overtime': 'Tăng ca & Giờ nghỉ bù',
  '/reports': 'Báo cáo',
  '/zalo-bots': 'Quản lý Bot Zalo',
  '/admin-users': 'Quản lý Tài khoản',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[parts.length - 1][0] ?? ''}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase() || 'AD';
}

export function Header({
  onToggleDesktopSidebar,
  onOpenMobileSidebar,
  driveFolderUrl,
}: HeaderProps) {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);

  const pageTitle = PAGE_TITLES[location.pathname] ?? 'Không tìm thấy trang';
  const displayName = user?.fullName || 'Quản trị viên';
  const initials = getInitials(displayName);

  const handleLogoutClick = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } catch {
      // Error toast is already surfaced by AuthContext
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-slate-200 bg-white px-4 md:px-6">
      <div className="flex items-center gap-3">
        {/* Mobile sheet trigger */}
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden text-slate-600 hover:bg-slate-100"
          onClick={onOpenMobileSidebar}
          aria-label="Mở menu điều hướng"
        >
          <Menu className="h-4 w-4" />
        </Button>

        {/* Desktop sidebar collapse toggle */}
        <Button
          variant="ghost"
          size="icon"
          className="hidden md:inline-flex text-slate-600 hover:bg-slate-100"
          onClick={onToggleDesktopSidebar}
          aria-label="Thu gọn hoặc mở rộng thanh bên"
        >
          <PanelLeft className="h-4 w-4" />
        </Button>

        <Separator orientation="vertical" className="h-5 bg-slate-200" />

        <h1 className="text-base font-bold tracking-tight text-slate-900">
          {pageTitle}
        </h1>
        {user && (
          <Badge
            variant="secondary"
            className="hidden sm:inline-flex bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px]"
          >
            {user.role === 'SUPER_ADMIN'
              ? 'Admin chính'
              : `Trưởng phòng${user.department ? ` • ${user.department}` : ''}`}
          </Badge>
        )}
      </div>

      <div className="flex items-center gap-2">
        {driveFolderUrl && (
          <Button variant="outline" size="sm" asChild className="h-8 gap-1.5 text-xs">
            <a
              href={driveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Mở thư mục Google Drive chứa toàn bộ dữ liệu sao lưu"
            >
              <Cloud className="h-3.5 w-3.5 text-sky-600" />
              <span className="hidden sm:inline">Google Drive</span>
              <ExternalLink className="h-3 w-3 text-slate-400" />
            </a>
          </Button>
        )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-9 gap-2 rounded-full px-2 hover:bg-slate-100">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-emerald-600 text-xs font-bold text-white">
              {initials}
            </span>
            <span className="hidden sm:inline-block text-sm font-medium text-foreground">
              {displayName}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel>
            {user?.username ? `@${user.username}` : 'Tài khoản quản trị'}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setChangePasswordOpen(true)}>
            <KeyRound className="h-4 w-4" />
            Đổi mật khẩu
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={loggingOut}
            onClick={() => void handleLogoutClick()}
            className="text-destructive focus:text-destructive"
          >
            <LogOut className="h-4 w-4" />
            {loggingOut ? 'Đang đăng xuất...' : 'Đăng xuất'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      </div>

      <ChangePasswordDialog
        open={changePasswordOpen}
        onOpenChange={setChangePasswordOpen}
      />
    </header>
  );
}
