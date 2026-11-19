import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, FileSpreadsheet, Loader2, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { normalizeApiError } from '@/services/api.client';
import { googleSheetsService } from '@/services/google-sheets.service';
import type { GoogleSheetsStatusSnapshot } from '@/types/google-sheets.types';

function formatVnDateTime(iso: string | null): string {
  if (!iso) return 'Chưa đồng bộ';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function getSyncBadge(snapshot: GoogleSheetsStatusSnapshot, syncing: boolean) {
  if (syncing || snapshot.status === 'RUNNING') {
    return <Badge variant="secondary">Đang xử lý</Badge>;
  }
  switch (snapshot.status) {
    case 'SUCCEEDED':
      return (
        <Badge variant="outline" className="border-emerald-200 bg-emerald-50 text-emerald-700">
          Thành công
        </Badge>
      );
    case 'FAILED':
      return <Badge variant="destructive">Thất bại</Badge>;
    case 'IDLE':
    default:
      return <Badge variant="outline">Chưa đồng bộ</Badge>;
  }
}

export function GoogleSheetsSyncBar() {
  const [snapshot, setSnapshot] = useState<GoogleSheetsStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const data = await googleSheetsService.getStatus();
      setSnapshot(data);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setLoadError(normalized.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const handleSync = async () => {
    if (syncing || !snapshot?.configured) return;
    setSyncing(true);
    try {
      const updated = await googleSheetsService.syncNow();
      setSnapshot(updated);
      toast.success('Đã đồng bộ dữ liệu sang Google Sheets.');
    } catch (error) {
      const normalized = normalizeApiError(error);
      toast.error(normalized.message);
      await fetchStatus();
    } finally {
      setSyncing(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-lg border bg-background px-4 py-3 text-xs text-muted-foreground">
        Đang kiểm tra trạng thái Google Sheets...
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-2.5 text-xs text-destructive">
        <span>Không thể kiểm tra trạng thái Google Sheets: {loadError}</span>
        <Button variant="ghost" size="sm" onClick={() => void fetchStatus()}>
          Thử lại
        </Button>
      </div>
    );
  }

  if (!snapshot) return null;

  return (
    <div className="rounded-lg border bg-background px-4 py-3 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <FileSpreadsheet className="h-4 w-4 text-primary" />
            <span>Google Sheets</span>
          </div>
          <Badge variant={snapshot.configured ? 'outline' : 'secondary'}>
            {snapshot.configured ? 'Đã cấu hình' : 'Chưa bật đồng bộ'}
          </Badge>
          {getSyncBadge(snapshot, syncing)}
          <span className="text-muted-foreground">
            Lần cuối: <strong className="font-medium text-foreground">{formatVnDateTime(snapshot.lastSyncedAt)}</strong>
          </span>
        </div>

        <Button
          size="sm"
          variant="outline"
          disabled={!snapshot.configured || syncing || snapshot.status === 'RUNNING'}
          onClick={() => void handleSync()}
        >
          {syncing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          {syncing ? 'Đang đồng bộ...' : 'Đồng bộ ngay'}
        </Button>
      </div>

      {snapshot.status === 'FAILED' && snapshot.lastError && (
        <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{snapshot.lastError}</span>
        </div>
      )}
    </div>
  );
}
