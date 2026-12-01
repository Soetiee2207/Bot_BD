import { Pencil, Plus, Power, Trash2, Users } from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import type { ZaloBot, ZaloGroup } from '@/types/zalo-bot.types';

export interface ZaloGroupsTabProps {
  bots: ZaloBot[];
  groups: ZaloGroup[];
  loading: boolean;
  botFilter: string;
  onBotFilterChange: (value: string) => void;
  onCreateGroup: () => void;
  onEditGroup: (group: ZaloGroup) => void;
  onToggleGroupActive: (group: ZaloGroup) => void;
  onDeleteGroup: (group: ZaloGroup) => void;
}

export function ZaloGroupsTab({
  bots,
  groups,
  loading,
  botFilter,
  onBotFilterChange,
  onCreateGroup,
  onEditGroup,
  onToggleGroupActive,
  onDeleteGroup,
}: ZaloGroupsTabProps) {
  return (
    <div className="space-y-4">
      <div className="rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
        <strong>Phân loại nhóm:</strong> <strong>Nhóm Lịch Nghỉ</strong> chỉ nhận xin nghỉ, đổi ca, tăng ca (<span className="font-mono">xnt, xnp, xnb, xnbl, xnl, xnts, dc, tc...</span>).{' '}
        <strong>Nhóm Làm Việc</strong> chỉ nhận báo cáo / kế hoạch ngày (<span className="font-mono">baocaongay, baocaongaybs, kehoachngay</span>).
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Select value={botFilter} onValueChange={onBotFilterChange}>
            <SelectTrigger className="w-60 bg-background">
              <SelectValue placeholder="Lọc theo Bot" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả Bot</SelectItem>
              {bots.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name} ({b.department})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <Button onClick={onCreateGroup}>
          <Plus className="h-4 w-4" />
          Thêm Nhóm Zalo
        </Button>
      </div>

      <div className="rounded-lg border bg-background">
        {loading ? (
          <div className="p-4">
            <LoadingState rows={4} />
          </div>
        ) : groups.length === 0 ? (
          <div className="p-4">
            <EmptyState
              className="border-0 py-10"
              icon={<Users className="h-5 w-5" />}
              title="Chưa có nhóm Zalo nào"
              description="Khi nhân viên gọi @Bot trong nhóm hoặc thêm thủ công tại đây, nhóm sẽ xuất hiện trong danh sách."
            />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Tên nhóm</TableHead>
                <TableHead>Zalo Group ID</TableHead>
                <TableHead>Loại nhóm</TableHead>
                <TableHead>Bot quản lý</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((grp) => (
                <TableRow key={grp.id}>
                  <TableCell className="font-medium">{grp.name}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {grp.zaloGroupId}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">
                      {grp.groupType === 'WORK_REPORT'
                        ? 'Nhóm Làm Việc'
                        : grp.groupType === 'BOTH'
                          ? 'Cả hai'
                          : 'Nhóm Lịch Nghỉ'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {grp.botName ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm">{grp.botName}</span>
                        {grp.botDepartment && (
                          <Badge variant="secondary">{grp.botDepartment}</Badge>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">Chưa gán bot</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={grp.isActive ? 'default' : 'secondary'}>
                      {grp.isActive ? 'Đang lắng nghe' : 'Tạm tắt'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onToggleGroupActive(grp)}
                      >
                        <Power className="h-3.5 w-3.5" />
                        {grp.isActive ? 'Tắt' : 'Bật'}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onEditGroup(grp)}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Sửa
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => onDeleteGroup(grp)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Xóa
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
