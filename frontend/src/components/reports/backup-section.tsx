import { useCallback, useEffect, useState } from 'react';
import {
  Cloud,
  CloudOff,
  Database,
  Download,
  ExternalLink,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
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
import { backupService } from '@/services/backup.service';
import type { BackupStatusDto } from '@/types/timesheet.types';

function formatVnDateTime(iso: string | null): string {
  if (!iso) return 'Chưa có';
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

export function BackupSection() {
  const [status, setStatus] = useState<BackupStatusDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [runningBackup, setRunningBackup] = useState(false);
  const [runningCleanup, setRunningCleanup] = useState(false);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const data = await backupService.getStatus();
      setStatus(data);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const handleRunBackup = async () => {
    if (runningBackup) return;
    setRunningBackup(true);
    try {
      const info = await backupService.runBackupNow();
      toast.success(`Đã sao lưu thành công: ${info.fileName} (${formatFileSize(info.sizeBytes)})`);
      await fetchStatus();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setRunningBackup(false);
    }
  };

  const handleRunCleanup = async () => {
    if (runningCleanup) return;
    setRunningCleanup(true);
    try {
      const res = await backupService.runCleanupNow();
      const totalDeleted =
        res.deletedDailyReportFiles +
        res.deletedDailyPlanFiles +
        res.deletedYearlyScheduleFiles +
        res.deletedYearlyTimesheetFiles +
        res.deletedOldDbBackups;
      toast.success(
        totalDeleted > 0 || res.deletedDriveFiles > 0
          ? `Đã dọn ${totalDeleted} file cục bộ và ${res.deletedDriveFiles} file trên Google Drive.`
          : 'Không có file nào quá hạn cần xóa.'
      );
      await fetchStatus();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setRunningCleanup(false);
    }
  };

  const handleDownload = async (fileName: string) => {
    if (downloadingName) return;
    setDownloadingName(fileName);
    try {
      await backupService.downloadBackup(fileName);
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setDownloadingName(null);
    }
  };

  const hasGoogleDrive = Boolean(status?.googleDriveSyncDir || status?.googleDriveApiEnabled);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">
            Sao lưu dữ liệu &amp; Đồng bộ Google Drive
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {status?.googleDriveFolderUrl && (
            <Button variant="outline" size="sm" asChild>
              <a
                href={status.googleDriveFolderUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Mở Google Drive
              </a>
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={runningBackup || loading}
            onClick={() => void handleRunBackup()}
          >
            {runningBackup ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            Sao lưu ngay
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={runningCleanup || loading}
            onClick={() => void handleRunCleanup()}
          >
            {runningCleanup ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            Dọn file hết hạn
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={loading}
            onClick={() => void fetchStatus()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Làm mới
          </Button>
        </div>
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
              title="Không thể tải trạng thái sao lưu"
              message={errorMessage}
              onRetry={() => void fetchStatus()}
            />
          </div>
        )}

        {!loading && !errorMessage && status && (
          <div className="divide-y">
            {/* Summary cards */}
            <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-md border bg-muted/20 p-3 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Sao lưu CSDL hằng ngày</span>
                  <HardDrive className="h-3.5 w-3.5" />
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    variant="outline"
                    className={
                      status.enabled
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-amber-200 bg-amber-50 text-amber-700'
                    }
                  >
                    {status.enabled ? `Tự động ${status.dailyHour}:00` : 'Đang tắt'}
                  </Badge>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Lần gần nhất: {formatVnDateTime(status.lastBackupAt)}
                </div>
              </div>

              <div className="rounded-md border bg-muted/20 p-3 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Google Drive dự phòng</span>
                  {hasGoogleDrive ? (
                    <Cloud className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <CloudOff className="h-3.5 w-3.5 text-muted-foreground" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {status.googleDriveSyncDir && (
                    <Badge
                      variant="outline"
                      className="border-emerald-200 bg-emerald-50 text-emerald-700"
                    >
                      Drive Desktop Sync
                    </Badge>
                  )}
                  {status.googleDriveApiEnabled && (
                    <Badge
                      variant="outline"
                      className="border-sky-200 bg-sky-50 text-sky-700"
                    >
                      Drive API v3
                    </Badge>
                  )}
                  {!hasGoogleDrive && (
                    <Badge variant="secondary">Chưa cấu hình</Badge>
                  )}
                </div>
                <div className="truncate text-[11px] text-muted-foreground" title={status.googleDriveSyncDir ?? undefined}>
                  {status.googleDriveSyncDir
                    ? status.googleDriveSyncDir
                    : status.googleDriveApiEnabled
                      ? 'Đẩy trực tiếp qua Google Drive API'
                      : 'Cấu hình GOOGLE_DRIVE_SYNC_DIR hoặc API trong .env'}
                </div>
                {status.googleDriveFolderUrl && (
                  <a
                    href={status.googleDriveFolderUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline"
                  >
                    Xem toàn bộ file sao lưu trên Drive
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              <div className="rounded-md border bg-muted/20 p-3 space-y-1">
                <div className="text-xs text-muted-foreground">
                  Lịch làm việc &amp; Bảng chấm công
                </div>
                <div className="text-sm font-semibold text-foreground">Lưu đến hết năm</div>
                <div className="text-[11px] text-muted-foreground">
                  Dọn năm cũ sau {status.yearlyFileGraceDays} ngày sang năm mới
                </div>
              </div>

              <div className="rounded-md border bg-muted/20 p-3 space-y-1">
                <div className="text-xs text-muted-foreground">
                  Báo cáo ngày &amp; Kế hoạch ngày
                </div>
                <div className="text-sm font-semibold text-foreground">
                  Lưu {status.workReportFileRetentionDays} ngày
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {status.keepDriveOnCleanup
                    ? `Chỉ xóa file local > ${status.workReportFileRetentionDays} ngày (giữ lâu trên Drive)`
                    : `Tự động xóa file Excel > ${status.workReportFileRetentionDays} ngày (cả Drive)`}
                </div>
              </div>
            </div>

            {status.lastBackupError && (
              <div className="bg-destructive/10 px-4 py-2 text-xs text-destructive">
                Lỗi sao lưu gần nhất: {status.lastBackupError}
              </div>
            )}

            {/* Backups table */}
            {status.backups.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  className="border-0 py-6"
                  icon={<Database className="h-5 w-5" />}
                  title="Chưa có bản sao lưu cơ sở dữ liệu nào"
                  description="Nhấn 'Sao lưu ngay' để tạo bản sao lưu SQLite (WAL hot backup) đầu tiên."
                />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Tên file sao lưu</TableHead>
                    <TableHead>Ngày sao lưu</TableHead>
                    <TableHead>Thời điểm tạo</TableHead>
                    <TableHead>Dung lượng</TableHead>
                    <TableHead>Google Drive</TableHead>
                    <TableHead className="text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {status.backups.slice(0, 10).map((b) => (
                    <TableRow key={b.fileName}>
                      <TableCell className="font-mono text-xs font-medium">{b.fileName}</TableCell>
                      <TableCell className="text-xs">{b.backupDate}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatVnDateTime(b.createdAt)}
                      </TableCell>
                      <TableCell className="text-xs">{formatFileSize(b.sizeBytes)}</TableCell>
                      <TableCell>
                        {b.mirroredToDriveSyncDir || status.googleDriveApiEnabled ? (
                          <Badge
                            variant="outline"
                            className="border-emerald-200 bg-emerald-50 text-emerald-700"
                          >
                            Đã đồng bộ
                          </Badge>
                        ) : (
                          <span className="text-xs text-muted-foreground">Chỉ cục bộ</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={downloadingName === b.fileName}
                          onClick={() => void handleDownload(b.fileName)}
                        >
                          {downloadingName === b.fileName ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          Tải .db
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
