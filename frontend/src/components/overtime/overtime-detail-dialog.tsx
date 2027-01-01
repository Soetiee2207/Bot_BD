import { useEffect, useState } from 'react';
import { Check, Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Separator } from '@/components/ui/separator';
import { OvertimeStatusBadge } from '@/components/overtime/overtime-status-badge';
import { formatDateTimeVn, formatDdMmYyyy } from '@/lib/date-vn';
import { normalizeApiError } from '@/services/api.client';
import { overtimeService } from '@/services/overtime.service';
import type { EmployeeCompHourDetail, OvertimeRecordItem } from '@/types/overtime.types';

export interface OvertimeDetailDialogProps {
  record: OvertimeRecordItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApproved?: (recordId: string) => void;
  onRequestReject?: (record: OvertimeRecordItem) => void;
}

export function OvertimeDetailDialog({
  record,
  open,
  onOpenChange,
  onApproved,
  onRequestReject,
}: OvertimeDetailDialogProps) {
  const [compDetail, setCompDetail] = useState<EmployeeCompHourDetail | null>(null);
  const [loadingComp, setLoadingComp] = useState(false);
  const [approving, setApproving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!open || !record?.employeeId) {
      setCompDetail(null);
      setLoadingComp(false);
      return;
    }

    setLoadingComp(true);
    void overtimeService
      .getEmployeeDetail(record.employeeId)
      .then((data) => {
        if (!cancelled) setCompDetail(data);
      })
      .catch(() => {
        if (!cancelled) setCompDetail(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingComp(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, record?.employeeId]);

  const handleApprove = async () => {
    if (!record || approving) return;
    setApproving(true);
    try {
      await overtimeService.approve(record.id);
      toast.success('Đã duyệt bản ghi tăng ca và cộng giờ nghỉ bù.');
      onOpenChange(false);
      onApproved?.(record.id);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setApproving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Chi tiết bản ghi tăng ca</DialogTitle>
        </DialogHeader>

        {record && (
          <div className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Nhân viên</span>
              <span className="font-medium">
                {record.employee
                  ? `${record.employee.employeeCode} - ${record.employee.fullName}`
                  : record.employeeId}
              </span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Tổ / Chức vụ</span>
              <span className="text-xs">
                {[record.employee?.teamName, record.employee?.position].filter(Boolean).join(' • ') ||
                  '—'}
              </span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Trạng thái</span>
              <OvertimeStatusBadge status={record.status} />
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Ngày & Khung giờ</span>
              <span className="font-medium">
                {formatDdMmYyyy(record.workDate)}
                {record.startTime && record.endTime
                  ? ` (${record.startTime} - ${record.endTime})`
                  : ''}
              </span>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Số giờ tăng ca</span>
              <Badge variant="default">+{record.hours}h</Badge>
            </div>
            <Separator />
            <div className="space-y-1">
              <span className="text-xs text-muted-foreground">Nội dung công việc</span>
              <p className="rounded-md bg-muted/60 p-2.5 text-xs text-foreground">
                {record.workDescription}
              </p>
            </div>
            <Separator />
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Nguồn & Thời điểm gửi</span>
              <span className="text-xs">
                <Badge variant="outline" className="mr-1.5">
                  {record.source}
                </Badge>
                {formatDateTimeVn(record.createdAt)}
              </span>
            </div>

            {(record.decidedAt || record.decidedBy || record.rejectionReason) && (
              <>
                <Separator />
                <div className="space-y-1.5 rounded-md border p-3 text-xs">
                  <div className="font-medium text-foreground">Thông tin xử lý</div>
                  {record.decidedByName && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Người xử lý</span>
                      <span className="font-medium">{record.decidedByName}</span>
                    </div>
                  )}
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Thời điểm xử lý</span>
                    <span>{formatDateTimeVn(record.decidedAt)}</span>
                  </div>
                  {record.rejectionReason && (
                    <div className="space-y-1">
                      <span className="text-muted-foreground">Lý do từ chối</span>
                      <p className="text-destructive">{record.rejectionReason}</p>
                    </div>
                  )}
                </div>
              </>
            )}

            <Separator />
            <div className="rounded-md border p-3 text-xs space-y-2">
              <div className="font-medium text-foreground">Quỹ giờ nghỉ bù của nhân viên</div>
              {loadingComp ? (
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  Đang tải số dư...
                </div>
              ) : compDetail ? (
                <div className="grid grid-cols-3 gap-2">
                  <div className="rounded bg-muted/50 p-2">
                    <div className="text-[11px] text-muted-foreground">Hiện có</div>
                    <div className="font-semibold text-foreground">
                      {compDetail.summary.availableHours}h
                    </div>
                  </div>
                  <div className="rounded bg-muted/50 p-2">
                    <div className="text-[11px] text-muted-foreground">Đang giữ (xnb)</div>
                    <div className="font-semibold text-amber-700">
                      {compDetail.summary.pendingHours}h
                    </div>
                  </div>
                  <div className="rounded bg-muted/50 p-2">
                    <div className="text-[11px] text-muted-foreground">Khả dụng</div>
                    <div className="font-semibold text-emerald-700">
                      {compDetail.summary.usableHours}h
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-muted-foreground">Không có dữ liệu quỹ giờ nghỉ bù.</div>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="pt-2">
          <Button variant="outline" disabled={approving} onClick={() => onOpenChange(false)}>
            Đóng
          </Button>
          {record?.status === 'PENDING' && (
            <>
              <Button
                variant="outline"
                className="text-destructive hover:text-destructive"
                disabled={approving}
                onClick={() => {
                  onOpenChange(false);
                  onRequestReject?.(record);
                }}
              >
                <X className="h-4 w-4" />
                Từ chối
              </Button>
              <Button disabled={approving} onClick={() => void handleApprove()}>
                {approving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                {approving ? 'Đang duyệt...' : 'Duyệt tăng ca'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
