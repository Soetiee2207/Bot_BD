import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { apiClient } from '@/services/api.client';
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
  SlidersHorizontal,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Power,
  RefreshCw,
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
import { leaveRequestService } from '@/services/leave-request.service';
import { overtimeService } from '@/services/overtime.service';
import type { NavItem } from '@/types/navigation.types';

interface NavGroup {
  title: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Điều hành',
    items: [
      { id: 'overview', path: '/', label: 'Tổng quan', icon: LayoutDashboard },
      { id: 'today-leaves', path: '/today-leaves', label: 'Tình hình hôm nay', icon: CalendarCheck },
    ],
  },
  {
    title: 'Nhân sự & Đơn từ',
    items: [
      { id: 'employees', path: '/employees', label: 'Nhân viên', icon: Users },
      { id: 'leave-requests', path: '/leave-requests', label: 'Duyệt xin nghỉ', icon: CheckSquare },
      { id: 'overtime', path: '/overtime', label: 'Tăng ca & Nghỉ bù', icon: Clock },
    ],
  },
  {
    title: 'Lịch & Công — Phép',
    items: [
      { id: 'work-schedules', path: '/work-schedules', label: 'Lịch làm việc', icon: FileSpreadsheet },
      { id: 'timesheets', path: '/timesheets', label: 'Bảng chấm công', icon: CalendarDays },
      { id: 'leave-ledger', path: '/leave-ledger', label: 'Bảng phép năm', icon: CalendarRange },
    ],
  },
  {
    title: 'Báo cáo & Vận hành',
    items: [
      { id: 'work-reports', path: '/work-reports', label: 'Báo cáo công việc', icon: ClipboardList },
      { id: 'reports', path: '/reports', label: 'Thống kê & Xuất BC', icon: FileText, superAdminOnly: true },
    ],
  },
  {
    title: 'Cấu hình',
    items: [
      { id: 'shift-rules', path: '/shift-rules', label: 'Công thức ca & Suất ăn', icon: SlidersHorizontal },
      { id: 'zalo-bots', path: '/zalo-bots', label: 'Bot Zalo', icon: Bot, superAdminOnly: true },
      { id: 'admin-users', path: '/admin-users', label: 'Tài khoản', icon: ShieldCheck, superAdminOnly: true },
    ],
  },
];

export const NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);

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
  const [pendingLeaves, setPendingLeaves] = useState(0);
  const [pendingOt, setPendingOt] = useState(0);
  const [driveSyncing, setDriveSyncing] = useState(false);

  const handleSyncDriveNow = useCallback(async () => {
    if (driveSyncing) return;
    setDriveSyncing(true);
    try {
      const res = await apiClient.post<{
        data: { enabled: boolean; syncedCount: number; errors: Array<{ target: string; message: string }> };
      }>('/reports/google-drive/sync-all', {}, { timeout: 120_000 });
      const data = res.data?.data;
      if (!data?.enabled) {
        toast.info('Google Drive API chưa được cấu hình trên máy chủ.');
      } else if (data.errors.length > 0) {
        toast.warning(`Đã đồng bộ ${data.syncedCount} file lên Drive (${data.errors.length} lỗi).`);
      } else {
        toast.success(`Đã đồng bộ ${data.syncedCount} file Excel lên Google Drive.`);
      }
    } catch {
      toast.error('Không thể đồng bộ lên Google Drive. Vui lòng thử lại.');
    } finally {
      setDriveSyncing(false);
    }
  }, [driveSyncing]);

  const countsSeqRef = useRef(0);

  const loadCounts = useCallback(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const seq = ++countsSeqRef.current;
    void leaveRequestService
      .list({ page: 1, limit: 1, status: 'PENDING' })
      .then((r) => {
        if (seq === countsSeqRef.current) setPendingLeaves(r.meta.total);
      })
      .catch(() => {});
    void overtimeService
      .list({ page: 1, limit: 1, status: 'PENDING' })
      .then((r) => {
        if (seq === countsSeqRef.current) setPendingOt(r.meta.total);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadCounts();
    const timer = window.setInterval(loadCounts, 120_000);
    const onVis = () => {
      if (document.visibilityState === 'visible') loadCounts();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [loadCounts]);

  useRealtimeRefresh(['leave_requests', 'overtime'], loadCounts, { debounceMs: 300 });

  const isTunnelRunning = publicLink?.status === 'running' && Boolean(publicLink.publicUrl);
  const shortPublicHost = publicLink?.publicUrl
    ? publicLink.publicUrl.replace(/^https?:\/\//i, '')
    : '';

  const badgeCountFor = (id: string) => {
    if (id === 'leave-requests') return pendingLeaves;
    if (id === 'overtime') return pendingOt;
    return 0;
  };

  return (
    <div className="flex h-full flex-col bg-gradient-to-b from-white via-pink-50/60 to-fuchsia-50/60">
      {/* Brand */}
      <div
        className={cn(
          'flex h-14 items-center gap-2.5 px-4',
          collapsed && 'justify-center px-2',
        )}
      >
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-pink-500 via-rose-500 to-fuchsia-500 text-white shadow-sm shadow-pink-300/70">
          <CalendarRange className="h-4 w-4" />
        </div>
        {!collapsed && (
          <div className="min-w-0 leading-tight">
            <div className="truncate bg-gradient-to-r from-pink-600 via-rose-500 to-fuchsia-600 bg-clip-text text-sm font-bold tracking-tight text-transparent">
              Bot Bảo Dưỡng
            </div>
            <div className="truncate text-[10px] font-medium text-pink-600/80">
              Heron Lake Golf Course
            </div>
          </div>
        )}
      </div>

      <Separator className="bg-pink-200/80" />

      {/* Grouped Navigation */}
      <nav className="flex-1 overflow-y-auto px-2 py-2.5 space-y-3" aria-label="Điều hướng chính">
        {NAV_GROUPS.map((group) => {
          const visibleItems = group.items.filter((item) => !item.superAdminOnly || isSuperAdmin);
          if (visibleItems.length === 0) return null;
          return (
            <div key={group.title} className="space-y-0.5">
              {!collapsed && (
                <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-pink-500/70">
                  {group.title}
                </div>
              )}
              {visibleItems.map((item) => {
                const Icon = item.icon;
                const badgeCount = badgeCountFor(item.id);
                const link = (
                  <NavLink
                    key={item.id}
                    to={item.path}
                    end={item.path === '/'}
                    onClick={onNavigate}
                    className={({ isActive }) =>
                      cn(
                        'relative flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition-all duration-150',
                        isActive
                          ? 'bg-gradient-to-r from-pink-500 via-rose-500 to-fuchsia-500 font-semibold text-white shadow-sm shadow-pink-300/60'
                          : 'text-rose-950/75 hover:bg-pink-100/80 hover:text-pink-700',
                        collapsed && 'justify-center px-0',
                      )
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon
                          className={cn(
                            'h-4 w-4 shrink-0',
                            isActive ? 'text-white' : 'text-pink-400',
                          )}
                        />
                        {!collapsed && (
                          <span className="flex-1 truncate">{item.label}</span>
                        )}
                        {!collapsed && badgeCount > 0 && (
                          <span
                            className={cn(
                              'inline-flex h-4.5 min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums',
                              isActive ? 'bg-white text-pink-600' : 'bg-amber-500 text-white',
                            )}
                          >
                            {badgeCount}
                          </span>
                        )}
                        {collapsed && badgeCount > 0 && (
                          <span className="absolute right-2 top-1 h-2 w-2 rounded-full bg-amber-500" />
                        )}
                      </>
                    )}
                  </NavLink>
                );

                if (collapsed) {
                  return (
                    <Tooltip key={item.id} delayDuration={150}>
                      <TooltipTrigger asChild>{link}</TooltipTrigger>
                      <TooltipContent side="right">
                        {item.label}{badgeCount > 0 ? ` (${badgeCount})` : ''}
                      </TooltipContent>
                    </Tooltip>
                  );
                }
                return link;
              })}
            </div>
          );
        })}
      </nav>

      <Separator className="bg-pink-200/80" />
      <div className="space-y-1.5 p-2">
        {/* Public Link */}
        {collapsed ? (
          <Tooltip delayDuration={150}>
            <TooltipTrigger asChild>
              <button
                type="button"
                disabled={publicLinkLoading}
                onClick={isTunnelRunning ? onCopyPublicLink : onStartPublicLink}
                className={cn(
                  'relative flex w-full items-center justify-center rounded-md px-0 py-2 text-sm transition-colors hover:bg-pink-100 disabled:opacity-60',
                  isTunnelRunning ? 'text-pink-600' : 'text-pink-400',
                )}
              >
                {publicLinkLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Globe className="h-4 w-4" />
                )}
                {isTunnelRunning && !publicLinkLoading && (
                  <span className="absolute right-2.5 top-1.5 h-2 w-2 rounded-full bg-emerald-500" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {isTunnelRunning ? `Sao chép Public Link: ${shortPublicHost}` : 'Tạo Public Link'}
            </TooltipContent>
          </Tooltip>
        ) : isTunnelRunning && publicLink?.publicUrl ? (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 p-2 text-xs">
            <div className="flex items-center justify-between gap-1.5">
              <span className="flex items-center gap-1.5 font-medium text-emerald-800">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                Public Link
              </span>
              <div className="flex items-center gap-0.5">
                <button type="button" onClick={onCopyPublicLink} className="rounded p-1 hover:bg-white">
                  <Copy className="h-3.5 w-3.5 text-slate-600" />
                </button>
                <a href={publicLink.publicUrl} target="_blank" rel="noopener noreferrer" className="rounded p-1 hover:bg-white">
                  <ExternalLink className="h-3.5 w-3.5 text-slate-600" />
                </a>
                <button type="button" disabled={publicLinkLoading} onClick={onStopPublicLink} className="rounded p-1 text-rose-600 hover:bg-rose-50">
                  <Power className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <button type="button" onClick={onCopyPublicLink} className="mt-1 block w-full truncate text-left font-mono text-[10px] text-emerald-900 hover:underline">
              {shortPublicHost}
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={publicLinkLoading}
            onClick={onStartPublicLink}
            className="flex w-full items-center gap-2 rounded-lg border border-pink-200 bg-white/80 px-2.5 py-1.5 text-xs font-medium text-pink-700 hover:bg-pink-100/70 disabled:opacity-60 cursor-pointer"
          >
            {publicLinkLoading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-pink-600" />
            ) : (
              <Globe className="h-3.5 w-3.5 text-pink-500" />
            )}
            <span className="truncate">{publicLinkLoading ? 'Đang tạo link...' : 'Tạo Public Link'}</span>
          </button>
        )}

        {driveFolderUrl && (
          <div className={cn('flex items-center gap-1', collapsed && 'justify-center')}>
            <a
              href={driveFolderUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                'flex flex-1 items-center gap-2 rounded-lg border border-pink-200 bg-white/80 px-2.5 py-1.5 text-xs font-medium text-pink-700 hover:bg-pink-100/70',
                collapsed && 'justify-center px-0',
              )}
            >
              <Cloud className="h-3.5 w-3.5 shrink-0 text-pink-500" />
              {!collapsed && <span className="flex-1 truncate">Google Drive</span>}
              {!collapsed && <ExternalLink className="h-3 w-3 text-pink-400" />}
            </a>
            {!collapsed && (
              <Tooltip delayDuration={150}>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    disabled={driveSyncing}
                    onClick={() => void handleSyncDriveNow()}
                    aria-label="Đồng bộ tất cả bảng lên Google Drive"
                    className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border border-pink-200 bg-white/80 text-pink-600 hover:bg-pink-100/70 disabled:opacity-60 cursor-pointer"
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', driveSyncing && 'animate-spin')} />
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right">
                  {driveSyncing ? 'Đang đồng bộ lên Drive...' : 'Đồng bộ tất cả bảng lên Google Drive'}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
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
        collapsed ? 'w-16' : 'w-60',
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
