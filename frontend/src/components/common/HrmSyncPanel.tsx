import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Send, CheckCircle2, AlertTriangle, Link2Off } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DateInputVn } from '@/components/ui/date-input-vn';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { apiClient } from '@/services/api.client';
import { useAuth } from '@/hooks/use-auth';
import { getTodayVietnamDate } from '@/lib/date-vn';

interface HrmSyncStatus {
  enabled: boolean;
  configured: boolean;
  baseUrl: string | null;
  departmentCode: string;
  outbox: {
    PENDING: number;
    PROCESSING: number;
    SENT: number;
    FAILED: number;
    DEAD_LETTER: number;
  };
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function HrmSyncPanel() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const today = getTodayVietnamDate();

  const [status, setStatus] = useState<HrmSyncStatus | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [fromDate, setFromDate] = useState(() => addDays(today, -14));
  const [toDate, setToDate] = useState(() => addDays(today, 30));

  const loadSeqRef = useRef(0);

  const loadStatus = useCallback(async (silent = false) => {
    const seq = ++loadSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const res = await apiClient.get<{ data: HrmSyncStatus }>('/integrations/hrm/status');
      if (seq !== loadSeqRef.current) return;
      setStatus(res.data.data);
      if (silent) setErrorMessage(null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (!silent) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Không tải được trạng thái đồng bộ HRM.',
        );
      }
    } finally {
      if (!silent && seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  useRealtimeRefresh(
    ['leave_requests', 'overtime', 'work_schedules', 'timesheets', 'employees', 'leave_ledger', 'shift_rules'],
    () => loadStatus(true),
    { paused: syncing || flushing, debounceMs: 1000 },
  );

  const handleFlush = async () => {
    setFlushing(true);
    try {
      const res = await apiClient.post<{ data: { sent: number; failed: number; remaining: number } }>(
        '/integrations/hrm/flush',
      );
      const { sent, failed } = res.data.data;
      toast.success(`Đã đẩy bù ${sent} sự kiện${failed > 0 ? ` (${failed} lỗi)` : ''}.`);
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Không thể đẩy bù hàng đợi.');
    } finally {
      setFlushing(false);
    }
  };

  const handleReconcile = async () => {
    if (!fromDate || !toDate || fromDate > toDate) {
      toast.error('Khoảng ngày đối soát không hợp lệ.');
      return;
    }
    setSyncing(true);
    try {
      const res = await apiClient.post<{
        data: {
          shiftRulesApplied: number;
          employeesApplied: number;
          locksApplied: number;
          schedulesApplied: number;
          timesheetsApplied: number;
          overtimeApplied: number;
          leaveRequestsApplied: number;
          leaveConfigsApplied: number;
          skippedLocked: number;
        };
      }>('/integrations/hrm/reconcile', { from: fromDate, to: toDate });
      const d = res.data.data;
      toast.success(
        `Đối soát hoàn tất: ${d.shiftRulesApplied} mã ca, ${d.employeesApplied} nhân sự, ${d.locksApplied} khóa, ${d.schedulesApplied} lịch, ${d.timesheetsApplied} công, ${d.overtimeApplied} tăng ca, ${d.leaveRequestsApplied} đơn nghỉ, ${d.leaveConfigsApplied} cấu hình phép${d.skippedLocked > 0 ? ` (bỏ qua ${d.skippedLocked} mục đang khóa)` : ''}.`,
      );
      await loadStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Đối soát thất bại.');
    } finally {
      setSyncing(false);
    }
  };

  if (!status) {
    if (!errorMessage) return null;
    return (
      <Card className="bg-amber-50/70 border-amber-200 shadow-xs">
        <CardContent className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>Không kiểm tra được trạng thái đồng bộ HRM ↔ Bot BD: {errorMessage}</span>
          </div>
          <Button variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => void loadStatus()}>
            Thử lại
          </Button>
        </CardContent>
      </Card>
    );
  }

  const hasErrors = status.outbox.FAILED > 0 || status.outbox.DEAD_LETTER > 0;

  return (
    <Card className="bg-white shadow-xs">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 py-3 px-4 border-b">
        <div className="flex items-center gap-2">
          <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-700">
            Đồng bộ HRM ↔ Bot BD
          </CardTitle>
          {status.enabled ? (
            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 gap-1 text-[10px]">
              <CheckCircle2 className="h-3 w-3" /> Đang bật
            </Badge>
          ) : (
            <Badge variant="outline" className="text-slate-500 gap-1 text-[10px]">
              <Link2Off className="h-3 w-3" /> Chưa bật
            </Badge>
          )}
          {hasErrors && (
            <Badge className="bg-amber-50 text-amber-700 border-amber-200 gap-1 text-[10px]">
              <AlertTriangle className="h-3 w-3" /> Có lỗi hàng đợi
            </Badge>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs"
          onClick={() => void loadStatus()}
          disabled={loading}
        >
          <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} />
          Làm mới
        </Button>
      </CardHeader>
      <CardContent className="p-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <div>
            Chờ gửi: <strong className="tabular-nums text-slate-900">{status.outbox.PENDING}</strong>
          </div>
          <div>
            Đã gửi: <strong className="tabular-nums text-emerald-700">{status.outbox.SENT}</strong>
          </div>
          <div>
            Lỗi: <strong className="tabular-nums text-amber-700">{status.outbox.FAILED}</strong>
          </div>
          <div>
            Dead-letter:{' '}
            <strong className="tabular-nums text-rose-700">{status.outbox.DEAD_LETTER}</strong>
          </div>
        </div>

        {isSuperAdmin && !status.enabled && (
          <p className="text-xs text-amber-700">
            Cần bật biến môi trường <code>HRM_SYNC_ENABLED=true</code> (và cấu hình{' '}
            <code>HRM_SYNC_BASE_URL</code>, <code>HRM_SYNC_SECRET</code>) trên server để đồng bộ.
          </p>
        )}

        {isSuperAdmin && status.enabled && (
          <div className="flex flex-wrap items-center gap-2">
            <DateInputVn
              value={fromDate}
              onChange={setFromDate}
              className="h-8 w-36"
              aria-label="Từ ngày"
            />
            <span className="text-xs text-slate-400">→</span>
            <DateInputVn
              value={toDate}
              onChange={setToDate}
              className="h-8 w-36"
              aria-label="Đến ngày"
            />
            <Button
              variant="outline"
              size="sm"
              className="h-8 text-xs gap-1"
              onClick={() => void handleFlush()}
              disabled={flushing}
            >
              <Send className="h-3.5 w-3.5" />
              {flushing ? 'Đang đẩy...' : 'Đẩy bù'}
            </Button>
            <Button
              size="sm"
              className="h-8 text-xs gap-1 bg-pink-600 hover:bg-pink-700 text-white"
              onClick={() => void handleReconcile()}
              disabled={syncing}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Đang đối soát...' : 'Đồng bộ & Đối soát ngay'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
