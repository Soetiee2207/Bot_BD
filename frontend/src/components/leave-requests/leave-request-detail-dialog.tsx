import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import {
  formatLeaveDuration,
  LeaveRequestStatusBadge,
} from '@/components/leave-requests/leave-request-status-badge';
import { normalizeApiError } from '@/services/api.client';
import { leaveRequestService } from '@/services/leave-request.service';
import { formatDateTimeVn as formatDateTime } from '@/lib/date-vn';
import type { LeaveRequestDetail } from '@/types/leave-request.types';

export interface LeaveRequestDetailDialogProps {
  requestId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUpdated?: () => void;
}

export function LeaveRequestDetailDialog({
  requestId,
  open,
  onOpenChange,
  onUpdated,
}: LeaveRequestDetailDialogProps) {
  const [detail, setDetail] = useState<LeaveRequestDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [confirmMode, setConfirmMode] = useState<'approve' | 'reject' | 'cancel' | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [processingAction, setProcessingAction] = useState<'approve' | 'reject' | 'cancel' | null>(null);
  const inFlightRef = useRef(false);

  const loadDetail = useCallback(async (id: string) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const data = await leaveRequestService.getById(id);
      setDetail(data);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
      setDetail(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && requestId) {
      setConfirmMode(null);
      setRejectionReason('');
      setCancelReason('');
      setActionError(null);
      void loadDetail(requestId);
    }
  }, [open, requestId, loadDetail]);

  const canDecide =
    detail !== null && (detail.status === 'PENDING' || detail.status === 'SUBMITTED');
  const canCancel =
    detail !== null && (detail.status === 'APPROVED' || detail.status === 'PENDING' || detail.status === 'SUBMITTED');

  const handleApprove = async () => {
    if (!detail || inFlightRef.current) return;
    inFlightRef.current = true;
    setProcessingAction('approve');
    setActionError(null);

    try {
      await leaveRequestService.approve(detail.id);
      toast.success('Đã duyệt đơn xin nghỉ.');
      setConfirmMode(null);
      await loadDetail(detail.id);
      onUpdated?.();
    } catch (error) {
      const normalized = normalizeApiError(error);
      setActionError(normalized.message);
      toast.error(normalized.message);
      if (normalized.status === 409) {
        setConfirmMode(null);
        await loadDetail(detail.id);
        onUpdated?.();
      }
    } finally {
      inFlightRef.current = false;
      setProcessingAction(null);
    }
  };

  const handleReject = async () => {
    if (!detail || inFlightRef.current) return;
    const trimmedReason = rejectionReason.trim();
    if (!trimmedReason) {
      setActionError('Lý do từ chối là bắt buộc.');
      return;
    }

    inFlightRef.current = true;
    setProcessingAction('reject');
    setActionError(null);

    try {
      await leaveRequestService.reject(detail.id, trimmedReason);
      toast.success('Đã từ chối đơn xin nghỉ.');
      setConfirmMode(null);
      setRejectionReason('');
      await loadDetail(detail.id);
      onUpdated?.();
    } catch (error) {
      const normalized = normalizeApiError(error);
      setActionError(normalized.message);
      toast.error(normalized.message);
      if (normalized.status === 409) {
        setConfirmMode(null);
        await loadDetail(detail.id);
        onUpdated?.();
      }
    } finally {
      inFlightRef.current = false;
      setProcessingAction(null);
    }
  };

  const handleCancel = async () => {
    if (!detail || inFlightRef.current) return;
    inFlightRef.current = true;
    setProcessingAction('cancel');
    setActionError(null);

    try {
      await leaveRequestService.cancel(detail.id, cancelReason.trim() || undefined);
      toast.success('Đã hủy đơn xin nghỉ và lưu vào tab "Đã hủy".');
      setConfirmMode(null);
      setCancelReason('');
      await loadDetail(detail.id);
      onUpdated?.();
    } catch (error) {
      const normalized = normalizeApiError(error);
      setActionError(normalized.message);
      toast.error(normalized.message);
    } finally {
      inFlightRef.current = false;
      setProcessingAction(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Chi tiết đơn xin nghỉ</DialogTitle>
        </DialogHeader>

        {loading && <LoadingState rows={5} className="py-4" />}

        {!loading && errorMessage && (
          <ErrorState
            title="Không tải được chi tiết đơn"
            message={errorMessage}
            onRetry={requestId ? () => void loadDetail(requestId) : undefined}
          />
        )}

        {!loading && !errorMessage && detail && (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Mã yêu cầu</span>
              <span className="font-mono text-xs">{detail.id}</span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Nhân viên</span>
              <span className="font-medium">
                {detail.employee
                  ? `${detail.employee.fullName} (${detail.employee.employeeCode})`
                  : detail.employeeId}
              </span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Chức vụ</span>
              <span>{detail.employee?.position || '—'}</span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Trạng thái</span>
              <LeaveRequestStatusBadge status={detail.status} />
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Loại nghỉ</span>
              <span className="font-medium">{detail.leaveTypeLabel}</span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Thời gian nghỉ</span>
              <span>
                {detail.startDate === detail.endDate
                  ? detail.startDate
                  : `${detail.startDate} → ${detail.endDate}`}
              </span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Buổi nghỉ & Số lượng</span>
              <span>
                {detail.sessionLabel} ({formatLeaveDuration(detail)})
              </span>
            </div>
            <Separator />
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Lý do</span>
              <p className="rounded-md bg-muted/60 p-2.5 text-xs text-foreground">
                {detail.reason || '—'}
              </p>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Thời điểm gửi</span>
              <span className="text-xs">{formatDateTime(detail.createdAt)}</span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Nguồn gửi</span>
              <span className="text-xs font-medium">{detail.source}</span>
            </div>
            {detail.zaloGroupId && (
              <>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Nhóm Zalo</span>
                  <span className="font-mono text-xs">{detail.zaloGroupId}</span>
                </div>
              </>
            )}
            {detail.rawMessage && (
              <>
                <Separator />
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Tin nhắn gốc</span>
                  <p className="rounded-md bg-muted/60 p-2.5 font-mono text-xs text-muted-foreground break-words">
                    {detail.rawMessage}
                  </p>
                </div>
              </>
            )}

            {(detail.decidedAt || detail.decidedBy || detail.rejectionReason || detail.cancelledAt || detail.cancelReason) && (
              <>
                <Separator />
                <div className="space-y-2 rounded-md border p-3">
                  <div className="text-xs font-medium text-foreground">Thông tin xử lý</div>
                  {detail.decidedAt && (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Thời điểm xử lý</span>
                      <span>{formatDateTime(detail.decidedAt)}</span>
                    </div>
                  )}
                  {(detail.decidedByName || detail.decidedBy) && (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Người xử lý</span>
                      <span className="font-medium">{detail.decidedByName || detail.decidedBy}</span>
                    </div>
                  )}
                  {detail.rejectionReason && (
                    <div className="space-y-1 text-xs">
                      <span className="text-muted-foreground">Lý do từ chối</span>
                      <p className="text-destructive">{detail.rejectionReason}</p>
                    </div>
                  )}
                  {detail.status === 'CANCELLED' && (
                    <div className="space-y-1.5 border-t pt-2 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Thời điểm hủy</span>
                        <span>{formatDateTime(detail.cancelledAt)}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">Người hủy</span>
                        <span className="font-medium">
                          {detail.cancelledByName || detail.cancelledBy || 'Nhân viên (Zalo)'}
                        </span>
                      </div>
                      {detail.cancelReason && (
                        <div>
                          <span className="text-muted-foreground">Lý do hủy</span>
                          <p className="mt-0.5 text-slate-700">{detail.cancelReason}</p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}

            {detail.transactions && detail.transactions.length > 0 && (
              <>
                <Separator />
                <div className="space-y-2 rounded-md border p-3">
                  <div className="text-xs font-medium text-foreground">
                    Biến động quỹ phép liên quan
                  </div>
                  {detail.transactions.map((tx) => (
                    <div key={tx.id} className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">
                        Năm {tx.year} ({tx.transactionType})
                      </span>
                      <span className="font-medium text-destructive">
                        {tx.amountDays} ngày (Còn {tx.balanceAfterDays} ngày)
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {/* Inline error for approve/reject */}
            {actionError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            {/* Confirmation Panel */}
            {canDecide && confirmMode === 'approve' && (
              <div className="rounded-md border border-primary/30 bg-primary/5 p-3 space-y-2">
                <p className="text-xs font-medium text-foreground">
                  Xác nhận duyệt đơn nghỉ phép này?
                </p>
                {detail.leaveType === 'ANNUAL' && (
                  <p className="text-xs text-muted-foreground">
                    Quỹ phép năm sẽ được trừ tương ứng bởi hệ thống sau khi duyệt.
                  </p>
                )}
                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={processingAction !== null}
                    onClick={() => {
                      setConfirmMode(null);
                      setActionError(null);
                    }}
                  >
                    Hủy
                  </Button>
                  <Button
                    size="sm"
                    disabled={processingAction !== null}
                    onClick={() => void handleApprove()}
                  >
                    {processingAction === 'approve' && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {processingAction === 'approve' ? 'Đang duyệt...' : 'Xác nhận duyệt'}
                  </Button>
                </div>
              </div>
            )}

            {canDecide && confirmMode === 'reject' && (
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3 space-y-2">
                <label
                  htmlFor="rejectionReason"
                  className="block text-xs font-medium text-foreground"
                >
                  Lý do từ chối <span className="text-destructive">*</span>
                </label>
                <Input
                  id="rejectionReason"
                  value={rejectionReason}
                  onChange={(e) => setRejectionReason(e.target.value)}
                  placeholder="Nhập lý do từ chối đơn..."
                  maxLength={1000}
                  disabled={processingAction !== null}
                />
                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={processingAction !== null}
                    onClick={() => {
                      setConfirmMode(null);
                      setActionError(null);
                    }}
                  >
                    Hủy
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={processingAction !== null || !rejectionReason.trim()}
                    onClick={() => void handleReject()}
                  >
                    {processingAction === 'reject' && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {processingAction === 'reject' ? 'Đang xử lý...' : 'Xác nhận từ chối'}
                  </Button>
                </div>
              </div>
            )}
            {canCancel && confirmMode === 'cancel' && (
              <div className="rounded-md border border-slate-300 bg-slate-50 p-3 space-y-2">
                <label
                  htmlFor="cancelReason"
                  className="block text-xs font-medium text-foreground"
                >
                  Lý do hủy đơn (tùy chọn)
                </label>
                <Input
                  id="cancelReason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Nhập lý do hủy đơn (sẽ hoàn phép/giờ bù nếu đã duyệt)..."
                  maxLength={500}
                  disabled={processingAction !== null}
                />
                <div className="flex justify-end gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={processingAction !== null}
                    onClick={() => {
                      setConfirmMode(null);
                      setActionError(null);
                    }}
                  >
                    Đóng
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={processingAction !== null}
                    onClick={() => void handleCancel()}
                  >
                    {processingAction === 'cancel' && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {processingAction === 'cancel' ? 'Đang hủy...' : 'Xác nhận hủy đơn'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="pt-2">
          <Button
            variant="outline"
            disabled={processingAction !== null}
            onClick={() => onOpenChange(false)}
          >
            Đóng
          </Button>
          {!loading && !errorMessage && canCancel && detail?.status === 'APPROVED' && confirmMode === null && (
            <Button
              variant="outline"
              className="text-rose-600 hover:text-rose-700"
              disabled={processingAction !== null}
              onClick={() => {
                setActionError(null);
                setConfirmMode('cancel');
              }}
            >
              <X className="h-4 w-4" />
              Hủy đơn
            </Button>
          )}
          {!loading && !errorMessage && canDecide && confirmMode === null && (
            <>
              <Button
                variant="outline"
                className="text-destructive hover:text-destructive"
                disabled={processingAction !== null}
                onClick={() => {
                  setActionError(null);
                  setConfirmMode('reject');
                }}
              >
                <X className="h-4 w-4" />
                Từ chối
              </Button>
              <Button
                disabled={processingAction !== null}
                onClick={() => {
                  setActionError(null);
                  setConfirmMode('approve');
                }}
              >
                <Check className="h-4 w-4" />
                Duyệt đơn
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
