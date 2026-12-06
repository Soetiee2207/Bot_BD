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
} from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { Separator } from '@/components/ui/separator';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import type { NavItem } from '@/types/navigation.types';

export const NAV_ITEMS: NavItem[] = [
  { id: 'overview', path: '/', label: 'Tổng quan', icon: LayoutDashboard },
  { id: 'employees', path: '/employees', label: 'Nhân viên', icon: Users },
  { id: 'leave-requests', path: '/leave-requests', label: 'Duyệt xin nghỉ', icon: CheckSquare },
  { id: 'today-leaves', path: '/today-leaves', label: 'Tình hình hôm nay', icon: CalendarCheck },
  { id: 'work-schedules', path: '/work-schedules', label: 'Lịch làm việc', icon: FileSpreadsheet },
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
}

export function SidebarContent({ collapsed = false, onNavigate }: SidebarNavProps) {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const visibleItems = NAV_ITEMS.filter((item) => !item.superAdminOnly || isSuperAdmin);

  return (
    <div className="flex h-full flex-col bg-background">
      {/* Brand */}
      <div
        className={cn(
          'flex h-14 items-center gap-2.5 px-4',
          collapsed && 'justify-center px-2'
        )}
      >
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <CalendarRange className="h-4 w-4" />
        </div>
        {!collapsed && (
          <span className="truncate text-sm font-semibold tracking-tight text-foreground">
            Bot Bảo Dưỡng
          </span>
        )}
      </div>

      <Separator />

      {/* Navigation */}
      <nav className="flex-1 space-y-1 p-2.5" aria-label="Điều hướng chính">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const link = (
            <NavLink
              key={item.id}
              to={item.path}
              end={item.path === '/'}
              onClick={onNavigate}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors',
                  isActive
                    ? 'bg-primary/10 font-medium text-primary'
                    : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  collapsed && 'justify-center px-0'
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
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
    </div>
  );
}

export interface SidebarProps {
  collapsed: boolean;
}

export function Sidebar({ collapsed }: SidebarProps) {
  return (
    <aside
      className={cn(
        'hidden md:flex shrink-0 flex-col border-r bg-background transition-[width] duration-200 sticky top-0 h-screen',
        collapsed ? 'w-16' : 'w-60'
      )}
    >
      <SidebarContent collapsed={collapsed} />
    </aside>
  );
}
