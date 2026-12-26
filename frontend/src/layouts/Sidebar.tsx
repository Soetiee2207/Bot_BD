import { NavLink } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  CheckSquare,
  CalendarCheck,
  CalendarDays,
  FileSpreadsheet,
  FileText,
  CalendarRange,
  ClipboardList,
  Clock,
  Bot,
  ShieldCheck,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Power,
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import type { PublicTunnelStatus } from '@/services/backup.service';
import type { NavItem } from '@/types/navigation.types';

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', path: '/', label: 'Tổng quan', icon: LayoutDashboard },
  { id: 'employees', path: '/employees', label: 'Nhân viên', icon: Users },
  { id: 'leave-requests', path: '/leave-requests', label: 'Duyệt xin nghỉ', icon: CheckSquare },
  { id: 'today-leaves', path: '/today-leaves', label: 'Tình hình hôm nay', icon: CalendarCheck },
  { id: 'work-schedules', path: '/work-schedules', label: 'Lịch làm việc', icon: FileSpreadsheet },
  { id: 'leave-ledger', path: '/leave-ledger', label: 'Bảng phép năm', icon: CalendarRange },
  { id: 'timesheets', path: '/timesheets', label: 'Bảng chấm công', icon: CalendarDays },
  { id: 'work-reports', path: '/work-reports', label: 'Báo cáo công việc', icon: ClipboardList },
  { id: 'overtime', path: '/overtime', label: 'Tăng ca & Nghỉ bù', icon: Clock },
  { id: 'reports', path: '/reports', label: 'Báo cáo', icon: FileText, superAdminOnly: true },
  { id: 'zalo-bots', path: '/zalo-bots', label: 'Bot Zalo', icon: Bot, superAdminOnly: true },
  { id: 'admin-users', path: '/admin-users', label: 'Tài khoản', icon: ShieldCheck, superAdminOnly: true },
];

export interface SidebarNavProps {
  collapsed?: boolean;
  onNavigate?: () => void;
  driveFolderUrl?: string | null;
  publicLink?: PublicTunnelStatus | null;
  publicLinkLoading?: boolean;
  onStartPublicLink?: () => void;
  onStopPublicLink?: () => void;
  onCopyPublicLink?: () => void;
}

const NAV_ICON_COLORS: Record<string, string> = {
  overview: 'text-pink-500',
  employees: 'text-fuchsia-500',
  'leave-requests': 'text-rose-500',
  'today-leaves': 'text-orange-500',
  'work-schedules': 'text-emerald-500',
  'leave-ledger': 'text-green-600',
  timesheets: 'text-sky-500',
  'work-reports': 'text-violet-500',
  overtime: 'text-amber-500',
  reports: 'text-teal-500',
  'zalo-bots': 'text-indigo-500',
  'admin-users': 'text-purple-500',
};

export function SidebarContent({
  collapsed = false,
  onNavigate,
  driveFolderUrl,
  publicLink,
  publicLinkLoading = false,
  onStartPublicLink,
  onStopPublicLink,
  onCopyPublicLink,
}: SidebarNavProps) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const visibleItems = NAV_ITEMS.filter((item) => !item.superAdminOnly || isSuperAdmin);
  const isTunnelRunning = publicLink?.status === 'running' && Boolean(publicLink.publicUrl);
  const shortPublicHost = publicLink?.publicUrl
    ? publicLink.publicUrl.replace(/^https?:\/\//i, '')
    : '';

  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-white via-pink-50/75 to-fuchsia-50/85">
      {/* Brand */}
      <div
        className={cn(
          'flex h-14 items-center gap-2.5 px-4',
          collapsed && 'justify-center px-2'
        )}
      >
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-pink-500 via-rose-500 to-fuchsia-500 text-white shadow-md shadow-pink-300/60">
          <CalendarRange className="h-4 w-4" />
        </div>
        {!collapsed && (
          <span className="truncate bg-gradient-to-r from-pink-600 via-rose-500 to-fuchsia-600 bg-clip-text text-sm font-bold tracking-tight text-transparent">
            Bot Bảo Dưỡng
          </span>
        )}
      </div>

      <Separator className="bg-pink-200/70" />

      {/* Navigation */}
      <nav className="flex-1 space-y-1 p-2.5" aria-label="Điều hướng chính">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const iconColorClass = NAV_ICON_COLORS[item.id] ?? 'text-pink-500';
          const link = (
            <NavLink
              key={item.id}
              to={item.path}
              end={item.path === '/'}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-xl px-3 py-2 text-sm transition-all duration-150',
                  isActive
                    ? 'bg-gradient-to-r from-pink-500 via-rose-500 to-fuchsia-500 font-semibold text-white shadow-sm shadow-pink-300/70'
                    : 'text-rose-950/75 hover:bg-pink-100/80 hover:text-pink-700',
                  collapsed && 'justify-center px-0'
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={cn(
                      'h-4 w-4 shrink-0 transition-colors',
                      isActive ? 'text-white' : iconColorClass
                    )}
                  />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </>
              )}
            </NavLink>
          );

          if (collapsed) {
            return (
              <Tooltip key={item.id} delayDuration={150}>
                <TooltipTrigger asChild>{link}</TooltipTrigger>
                <TooltipContent side="right">{item.label}</TooltipContent>
              </Tooltip>
            );
          }

          return link;
        })}
      </nav>

      <Separator className="bg-pink-200/70" />
      <div className="space-y-2 p-2.5">
        {/* Public Link (Cloudflare Tunnel) */}
        {collapsed ? (
          <Tooltip delayDuration={150}>
            <TooltipTrigger asChild>
              <button
                type="button"
                disabled={publicLinkLoading}
                onClick={isTunnelRunning ? onCopyPublicLink : onStartPublicLink}
                className={cn(
                  'relative flex w-full items-center justify-center rounded-md px-0 py-2 text-sm transition-colors hover:bg-accent disabled:opacity-60',
                  isTunnelRunning ? 'text-emerald-600' : 'text-muted-foreground hover:text-foreground'
                )}
                aria-label={isTunnelRunning ? 'Sao chép Public Link' : 'Tạo Public Link'}
              >
                {publicLinkLoading ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
                ) : (
                  <Globe className="h-4 w-4 shrink-0" />
                )}
                {isTunnelRunning && !publicLinkLoading && (
                  <span className="absolute right-2.5 top-1.5 h-2 w-2 rounded-full bg-emerald-500" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {publicLinkLoading
                ? 'Đang xử lý Public Link...'
                : isTunnelRunning
                  ? `Public Link đang bật (nhấn để sao chép): ${shortPublicHost}`
                  : 'Tạo Public Link (Cloudflare Tunnel)'}
            </TooltipContent>
          </Tooltip>
        ) : isTunnelRunning && publicLink?.publicUrl ? (
          <div className="rounded-md border border-emerald-500/30 bg-emerald-500/10 p-2 text-xs">
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                <span className="h-2 w-2 shrink-0 rounded-full bg-emerald-500" />
                <span>Public Link</span>
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={onCopyPublicLink}
                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                  title="Sao chép Public Link"
                  aria-label="Sao chép Public Link"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
                <a
                  href={publicLink.publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded p-1 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                  title="Mở Public Link"
                  aria-label="Mở Public Link"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
                <button
                  type="button"
                  disabled={publicLinkLoading}
                  onClick={onStopPublicLink}
                  className="rounded p-1 text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-50"
                  title="Tắt Public Link"
                  aria-label="Tắt Public Link"
                >
                  {publicLinkLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Power className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={onCopyPublicLink}
              title={publicLink.publicUrl}
              className="mt-1 block w-full truncate text-left font-mono text-[11px] text-foreground/80 hover:underline"
            >
              {shortPublicHost}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={publicLinkLoading}
            onClick={onStartPublicLink}
            className="flex w-full items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-60"
            title="Chạy Cloudflare Tunnel để tạo link truy cập công khai tạm thời"
          >
            <span className="flex items-center gap-2.5 truncate">
              {publicLinkLoading ? (
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
              ) : (
                <Globe className="h-4 w-4 shrink-0 text-primary" />
              )}
              <span className="truncate">
                {publicLinkLoading ? 'Đang tạo link...' : 'Tạo Public Link'}
              </span>
            </span>
          </button>
        )}

        {/* Google Drive Backup */}
        {driveFolderUrl && (
          collapsed ? (
            <Tooltip delayDuration={150}>
              <TooltipTrigger asChild>
                <a
                  href={driveFolderUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={onNavigate}
                  className="flex items-center justify-center rounded-md px-0 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label="Mở Google Drive sao lưu"
                >
                  <Cloud className="h-4 w-4 shrink-0 text-primary" />
                </a>
              </TooltipTrigger>
              <TooltipContent side="right">Mở Google Drive sao lưu</TooltipContent>
            </Tooltip>
          ) : (
            <a
              href={driveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onNavigate}
              className="flex items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              <span className="flex items-center gap-2.5 truncate">
                <Cloud className="h-4 w-4 shrink-0 text-primary" />
                <span className="truncate">Google Drive sao lưu</span>
              </span>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            </a>
          )
        )}
      </div>
    </div>
  );
}

export interface SidebarProps {
  collapsed: boolean;
  driveFolderUrl?: string | null;
  publicLink?: PublicTunnelStatus | null;
  publicLinkLoading?: boolean;
  onStartPublicLink?: () => void;
  onStopPublicLink?: () => void;
  onCopyPublicLink?: () => void;
}

export function Sidebar({
  collapsed,
  driveFolderUrl,
  publicLink,
  publicLinkLoading,
  onStartPublicLink,
  onStopPublicLink,
  onCopyPublicLink,
}: SidebarProps) {
  return (
    <aside
      className={cn(
        'hidden md:flex shrink-0 flex-col border-r border-pink-200/80 bg-white transition-[width] duration-200 sticky top-0 h-screen shadow-sm shadow-pink-100/60',
        collapsed ? 'w-16' : 'w-60'
      )}
    >
      <SidebarContent
        collapsed={collapsed}
        driveFolderUrl={driveFolderUrl}
        publicLink={publicLink}
        publicLinkLoading={publicLinkLoading}
        onStartPublicLink={onStartPublicLink}
        onStopPublicLink={onStopPublicLink}
        onCopyPublicLink={onCopyPublicLink}
      />
    </aside>
  );
}
