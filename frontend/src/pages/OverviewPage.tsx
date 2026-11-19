import { Users, Clock, CalendarCheck, CheckCircle2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { EmptyState } from '@/components/common/EmptyState';

interface StatItem {
  label: string;
  value: string;
  icon: typeof Users;
}

const OVERVIEW_STATS: StatItem[] = [
  { label: 'Tổng nhân sự', value: '—', icon: Users },
  { label: 'Đơn chờ duyệt', value: '—', icon: Clock },
  { label: 'Nghỉ hôm nay', value: '—', icon: CalendarCheck },
  { label: 'Đã duyệt tháng này', value: '—', icon: CheckCircle2 },
];

export function OverviewPage() {
  return (
    <div className="space-y-6">
      {/* Hàng thống kê tổng quan */}
      <section aria-label="Thống kê tổng quan" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {OVERVIEW_STATS.map((stat) => {
          const Icon = stat.icon;
          return (
            <Card key={stat.label}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {stat.label}
                </CardTitle>
                <Icon className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-2xl font-semibold tracking-tight">{stat.value}</div>
              </CardContent>
            </Card>
          );
        })}
      </section>

      {/* Yêu cầu gần đây & Tình hình hôm nay */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Danh sách yêu cầu nghỉ phép gần đây */}
        <section className="space-y-3 lg:col-span-2">
          <h2 className="text-sm font-semibold text-foreground">
            Yêu cầu nghỉ phép gần đây
          </h2>
          <div className="rounded-lg border bg-background">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Nhân viên</TableHead>
                  <TableHead>Loại nghỉ</TableHead>
                  <TableHead>Thời gian</TableHead>
                  <TableHead>Trạng thái</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody />
            </Table>
            <div className="p-4">
              <EmptyState
                className="border-0 py-8"
                title="Chưa có yêu cầu nghỉ phép"
                description="Dữ liệu sẽ hiển thị khi kết nối API danh sách đơn nghỉ."
              />
            </div>
          </div>
        </section>

        {/* Tình hình nghỉ phép hôm nay */}
        <section className="space-y-3">
          <h2 className="text-sm font-semibold text-foreground">
            Tình hình nghỉ hôm nay
          </h2>
          <div className="rounded-lg border bg-background p-4">
            <EmptyState
              className="border-0 py-10"
              icon={<CalendarCheck className="h-5 w-5" />}
              title="Chưa có dữ liệu hôm nay"
              description="Dữ liệu sẽ hiển thị khi kết nối API điểm danh."
            />
          </div>
        </section>
      </div>
    </div>
  );
}
