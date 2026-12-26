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
  '/work-schedules': 'Lịch làm việc',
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
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between border-b border-pink-200/80 bg-white/95 px-4 shadow-xs shadow-pink-100/50 md:px-6">
      <div className="flex items-center gap-3">
        {/* Mobile sheet trigger */}
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden text-pink-600 hover:bg-pink-100"
          onClick={onOpenMobileSidebar}
          aria-label="Mở menu điều hướng"
        >
          <Menu className="h-4 w-4" />
        </Button>

        {/* Desktop sidebar collapse toggle */}
        <Button
          variant="ghost"
          size="icon"
          className="hidden md:inline-flex text-pink-600 hover:bg-pink-100"
          onClick={onToggleDesktopSidebar}
          aria-label="Thu gọn hoặc mở rộng thanh bên"
        >
          <PanelLeft className="h-4 w-4" />
        </Button>

        <Separator orientation="vertical" className="h-5 bg-pink-200" />

        <h1 className="bg-gradient-to-r from-pink-600 via-rose-500 to-fuchsia-600 bg-clip-text text-base font-bold tracking-tight text-transparent">
          {pageTitle}
        </h1>
        {user && (
          <Badge
            variant={user.role === 'SUPER_ADMIN' ? 'default' : 'secondary'}
            className={
              user.role === 'SUPER_ADMIN'
                ? 'hidden sm:inline-flex bg-gradient-to-r from-pink-500 to-fuchsia-500 text-white border-0 shadow-xs'
                : 'hidden sm:inline-flex bg-pink-100 text-pink-800 border-pink-200'
            }
          >
            {user.role === 'SUPER_ADMIN'
              ? 'Admin chính'
              : `Trưởng phòng${user.department ? ` • ${user.department}` : ''}`}
          </Badge>
        )}
      </div>

      <div className="flex items-center gap-2">
        {driveFolderUrl && (
          <Button variant="outline" size="sm" asChild className="h-8 gap-1.5 text-xs border-pink-200 bg-pink-50/70 hover:bg-pink-100 text-pink-700">
            <a
              href={driveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Mở thư mục Google Drive chứa toàn bộ dữ liệu sao lưu"
            >
              <Cloud className="h-3.5 w-3.5 text-pink-500" />
              <span className="hidden sm:inline">Google Drive</span>
              <ExternalLink className="h-3 w-3 text-pink-400" />
            </a>
          </Button>
        )}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-9 gap-2 rounded-full px-2 hover:bg-pink-100/80">
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-pink-500 via-rose-500 to-orange-400 text-xs font-bold text-white shadow-sm shadow-pink-300/60">
              {initials}
            </span>
            <span className="hidden sm:inline-block text-sm font-medium text-foreground">
              {displayName}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-pink-500" />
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
