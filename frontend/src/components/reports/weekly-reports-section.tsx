import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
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
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { normalizeApiError } from '@/services/api.client';
import { weeklyReportService } from '@/services/weekly-report.service';
import type { WeeklyReportItem } from '@/types/weekly-report.types';

function formatVnDateTime(iso: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

function formatFileSize(bytes: number): string {
  if (bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

function getStatusBadge(status: WeeklyReportItem['status']) {
  switch (status) {
    case 'COMPLETED':
      return (
        <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
          Đã tạo
        </Badge>
      );
    case 'GENERATING':
      return <Badge variant="secondary">Đang tạo</Badge>;
    case 'FAILED':
      return <Badge variant="destructive">Thất bại</Badge>;
  }
}

export function WeeklyReportsSection() {
  const [reports, setReports] = useState<WeeklyReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const fetchReports = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const data = await weeklyReportService.list();
      setReports(data);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchReports();
  }, [fetchReports]);

  const handleDownload = async (item: WeeklyReportItem) => {
    if (downloadingId || item.status !== 'COMPLETED') return;
    setDownloadingId(item.id);
    try {
      await weeklyReportService.download(item.id, item.fileName);
    } catch (error) {
      const normalized = normalizeApiError(error);
      toast.error(normalized.message);
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <FileSpreadsheet className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">
            Báo cáo lịch nghỉ hàng tuần
          </h2>
        </div>
        <Button
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => void fetchReports()}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Làm mới
        </Button>
      </div>

      <div className="rounded-lg border bg-background">
        {loading && (
          <div className="p-4">
            <LoadingState rows={3} />
          </div>
        )}

        {!loading && errorMessage && (
          <div className="p-4">
            <ErrorState
              title="Không thể tải danh sách báo cáo tuần"
              message={errorMessage}
              onRetry={() => void fetchReports()}
            />
          </div>
        )}

        {!loading && !errorMessage && reports.length === 0 && (
          <div className="p-4">
            <EmptyState
              className="border-0 py-8"
              icon={<FileSpreadsheet className="h-5 w-5" />}
              title="Chưa có báo cáo tuần nào"
              description="Báo cáo Excel được tạo tự động vào 16:00 thứ Sáu hàng tuần (giờ Việt Nam)."
            />
          </div>
        )}

        {!loading && !errorMessage && reports.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Tuần báo cáo</TableHead>
                <TableHead>Khoảng thời gian</TableHead>
                <TableHead>Ngày giờ tạo</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead>Dung lượng</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reports.map((item) => (
                <TableRow key={item.id}>
                  <TableCell className="font-medium">{item.weekKey}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {item.weekStart} → {item.weekEnd}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {formatVnDateTime(item.generatedAt ?? item.createdAt)}
                  </TableCell>
                  <TableCell>
                    <div className="space-y-1">
                      {getStatusBadge(item.status)}
                      {item.status === 'FAILED' && item.errorMessage && (
                        <p className="text-xs text-destructive">{item.errorMessage}</p>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">{formatFileSize(item.fileSizeBytes)}</TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={item.status !== 'COMPLETED' || downloadingId === item.id}
                      onClick={() => void handleDownload(item)}
                    >
                      {downloadingId === item.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Tải Excel
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  );
}
