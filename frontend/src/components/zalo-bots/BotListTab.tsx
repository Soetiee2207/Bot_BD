import {
  Bot,
  CheckCircle2,
  Loader2,
  MessageSquareText,
  Pencil,
  PlugZap,
  Plus,
  Trash2,
} from 'lucide-react';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type { ZaloBot } from '@/types/zalo-bot.types';

export interface BotListTabProps {
  bots: ZaloBot[];
  loading: boolean;
  error: string | null;
  testingBotId: string | null;
  togglingBotId: string | null;
  onReload: () => void;
  onCreateBot: () => void;
  onEditBot: (bot: ZaloBot) => void;
  onTestConnection: (bot: ZaloBot) => void;
  onToggleActive: (bot: ZaloBot) => void;
  onDeleteBot: (bot: ZaloBot) => void;
  onOpenTemplates: (botId: string) => void;
}

export function BotListTab({
  bots,
  loading,
  error,
  testingBotId,
  togglingBotId,
  onReload,
  onCreateBot,
  onEditBot,
  onTestConnection,
  onToggleActive,
  onDeleteBot,
  onOpenTemplates,
}: BotListTabProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Quản lý các Bot Zalo của phòng Bảo Dưỡng. Mỗi bot chạy kết nối độc lập và sở hữu bộ tin nhắn riêng.
        </p>
        <Button onClick={onCreateBot}>
          <Plus className="h-4 w-4" />
          Thêm Bot Zalo
        </Button>
      </div>

      <div className="rounded-lg border bg-background">
        {loading && (
          <div className="p-4">
            <LoadingState rows={4} />
          </div>
        )}

        {!loading && error && (
          <div className="p-4">
            <ErrorState
              title="Không thể tải danh sách Bot Zalo"
              message={error}
              onRetry={onReload}
            />
          </div>
        )}

        {!loading && !error && bots.length === 0 && (
          <div className="p-4">
            <EmptyState
              className="border-0 py-12"
              icon={<Bot className="h-5 w-5" />}
              title="Chưa có Bot Zalo nào"
              description="Nhấn 'Thêm Bot Zalo' để kết nối bot cho phòng Bảo Dưỡng."
            />
          </div>
        )}

        {!loading && !error && bots.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Bot / Mã</TableHead>
                <TableHead>Phòng ban</TableHead>
                <TableHead>Danh xưng tin nhắn</TableHead>
                <TableHead>Chế độ & Trạng thái</TableHead>
                <TableHead>Nhóm / Token</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {bots.map((bot) => (
                <TableRow key={bot.id}>
                  <TableCell>
                    <div className="font-medium text-foreground">
                      {bot.name}{' '}
                      {bot.isDefault && (
                        <Badge variant="outline" className="ml-1 text-[10px]">
                          Mặc định
                        </Badge>
                      )}
                    </div>
                    <div className="font-mono text-xs text-muted-foreground">
                      code: {bot.code}
                      {bot.botName ? ` • @${bot.botName}` : ''}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="secondary">{bot.department}</Badge>
                    {bot.restrictToDepartment && (
                      <div className="mt-1 text-[11px] text-amber-600">
                        Chỉ nhận NV phòng {bot.department}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    <div className="font-medium text-foreground">{bot.senderTitle}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant={bot.isActive ? 'default' : 'secondary'}>
                        {bot.isActive ? 'Đang bật' : 'Đã tắt'}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        {bot.botScope === 'LEAVE'
                          ? 'Chỉ Nghỉ phép'
                          : bot.botScope === 'WORK_REPORT'
                            ? 'Chỉ Báo cáo CV'
                            : 'Nghỉ phép + BCCV'}
                      </Badge>
                      <Badge variant="outline" className="uppercase text-[10px]">
                        {bot.mode}
                      </Badge>
                      {bot.pollingRunning && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600">
                          <CheckCircle2 className="h-3 w-3" /> Polling
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">
                    <div>{bot.groupCount} nhóm</div>
                    <div className="font-mono text-muted-foreground">
                      {bot.botTokenMasked ?? '****'}
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={testingBotId === bot.id}
                        onClick={() => onTestConnection(bot)}
                      >
                        {testingBotId === bot.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <PlugZap className="h-3.5 w-3.5" />
                        )}
                        Test
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => onOpenTemplates(bot.id)}
                      >
                        <MessageSquareText className="h-3.5 w-3.5" />
                        Tin nhắn
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={togglingBotId === bot.id}
                        onClick={() => onToggleActive(bot)}
                      >
                        {bot.isActive ? 'Tắt' : 'Bật'}
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => onEditBot(bot)}>
                        <Pencil className="h-3.5 w-3.5" />
                        Sửa
                      </Button>
                      {!bot.isDefault && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:text-destructive"
                          onClick={() => onDeleteBot(bot)}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      )}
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
