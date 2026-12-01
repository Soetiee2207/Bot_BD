import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, History, Pencil, Plus, SlidersHorizontal } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { LeaveBalanceAdjustDialog } from '@/components/employees/leave-balance-adjust-dialog';
import { LeaveBalanceYearDialog } from '@/components/employees/leave-balance-year-dialog';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { overtimeService } from '@/services/overtime.service';
import { formatDateTimeVn as formatDateTime } from '@/lib/date-vn';
import type { Employee } from '@/types/employee.types';
import type {
  LeaveBalanceSummary,
  LeaveTransactionType,
} from '@/types/leave-balance.types';
import type { EmployeeCompHourDetail } from '@/types/overtime.types';

export interface EmployeeDetailDialogProps {
  employeeId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: (employee: Employee) => void;
}

function getTransactionTypeMeta(type: LeaveTransactionType): {
  label: string;
  variant: 'default' | 'secondary' | 'destructive' | 'outline';
} {
  switch (type) {
    case 'OPENING_BALANCE':
      return { label: 'Đầu kỳ', variant: 'outline' };
    case 'CARRY_OVER':
      return { label: 'Cộng phép tồn', variant: 'default' };
    case 'ADJUSTMENT':
      return { label: 'Điều chỉnh', variant: 'secondary' };
    case 'DEDUCT_ANNUAL':
      return { label: 'Sử dụng phép', variant: 'destructive' };
  }
}

export function EmployeeDetailDialog({
  employeeId,
  open,
  onOpenChange,
  onEdit,
}: EmployeeDetailDialogProps) {
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [compDetail, setCompDetail] = useState<EmployeeCompHourDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedYear, setSelectedYear] = useState<number | null>(null);

  const [yearDialogOpen, setYearDialogOpen] = useState(false);
  const [editingBalance, setEditingBalance] = useState<LeaveBalanceSummary | null>(null);
  const [adjustDialogOpen, setAdjustDialogOpen] = useState(false);

  const loadDetail = useCallback(async (id: string) => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [data, comp] = await Promise.all([
        employeeService.getById(id),
        overtimeService.getEmployeeDetail(id).catch(() => null),
      ]);
      setEmployee(data);
      setCompDetail(comp);
      const years = (data.balances ?? []).map((b) => b.year).sort((a, b) => b - a);
      setSelectedYear((prev) => {
        if (prev !== null && years.includes(prev)) return prev;
        return years[0] ?? null;
      });
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
      setEmployee(null);
      setCompDetail(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open && employeeId) {
      void loadDetail(employeeId);
    }
  }, [open, employeeId, loadDetail]);

  const sortedBalances = useMemo(() => {
    return [...(employee?.balances ?? [])].sort((a, b) => b.year - a.year);
  }, [employee?.balances]);

  const activeBalance = useMemo(() => {
    if (sortedBalances.length === 0) return null;
    if (selectedYear !== null) {
      return sortedBalances.find((b) => b.year === selectedYear) ?? sortedBalances[0];
    }
    return sortedBalances[0];
  }, [sortedBalances, selectedYear]);

  const filteredTransactions = useMemo(() => {
    const all = employee?.transactions ?? [];
    if (activeBalance === null) return all;
    return all.filter((tx) => tx.year === activeBalance.year);
  }, [employee?.transactions, activeBalance]);

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {employee
                ? `${employee.fullName} (${employee.employeeCode})`
                : 'Chi tiết nhân viên'}
            </DialogTitle>
          </DialogHeader>

          {loading && <LoadingState rows={5} className="py-4" />}

          {!loading && errorMessage && (
            <ErrorState
              title="Không tải được thông tin"
              message={errorMessage}
              onRetry={employeeId ? () => void loadDetail(employeeId) : undefined}
            />
          )}

          {!loading && !errorMessage && employee && (
            <Tabs defaultValue="balance" className="w-full">
              <TabsList className="grid w-full grid-cols-3">
                <TabsTrigger value="info">Thông tin chung</TabsTrigger>
                <TabsTrigger value="balance">Quỹ phép &amp; Nghỉ bù</TabsTrigger>
                <TabsTrigger value="transactions">Lịch sử giao dịch</TabsTrigger>
              </TabsList>

              {/* Tab 1: Thông tin chung */}
              <TabsContent value="info" className="space-y-3 pt-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Mã nhân viên</span>
                  <span className="font-medium">{employee.employeeCode}</span>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Họ và tên</span>
                  <span className="font-medium">{employee.fullName}</span>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Phòng ban</span>
                  <span className="font-medium">{employee.department || '—'}</span>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Chức vụ</span>
                  <span className="font-medium">{employee.position || '—'}</span>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Tổ chuyên môn</span>
                  <span className="font-medium">{employee.teamName || '—'}</span>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Quyền dk</span>
                  <Badge variant={employee.canRegisterZalo ? 'default' : 'secondary'}>
                    {employee.canRegisterZalo ? 'Được phép' : 'Không'}
                  </Badge>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Quỹ giờ nghỉ bù</span>
                  <span className="font-semibold text-primary">
                    {employee.compHoursAvailable ?? 0}h
                    {(employee.compHoursPending ?? 0) > 0
                      ? ` (đang chờ duyệt ${employee.compHoursPending}h)`
                      : ''}
                  </span>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Số điện thoại</span>
                  <span>{employee.phone || '—'}</span>
                </div>
                <Separator />
                <div className="flex items-start justify-between gap-4">
                  <span className="shrink-0 text-xs text-muted-foreground">Zalo User ID</span>
                  {employee.zaloLinks && employee.zaloLinks.length > 0 ? (
                    <div className="flex flex-col items-end gap-1">
                      {employee.zaloLinks.map((link) => (
                        <div
                          key={`${link.botId ?? 'default'}-${link.zaloUserId}`}
                          className="flex flex-wrap items-center justify-end gap-1.5"
                        >
                          <Badge variant="outline" className="text-[11px] font-normal">
                            {link.botName ?? link.botCode ?? 'Mặc định'}
                          </Badge>
                          <span className="font-mono text-xs">{link.zaloUserId}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <span className="font-mono text-xs">{employee.zaloUserId || '—'}</span>
                  )}
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Trạng thái</span>
                  <Badge variant={employee.isActive ? 'default' : 'secondary'}>
                    {employee.isActive ? 'Đang hoạt động' : 'Ngừng hoạt động'}
                  </Badge>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Ngày tạo</span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(employee.createdAt)}
                  </span>
                </div>
                <Separator />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">Cập nhật lần cuối</span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(employee.updatedAt)}
                  </span>
                </div>
              </TabsContent>

              {/* Tab 2: Quỹ phép năm */}
              <TabsContent value="balance" className="space-y-4 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {sortedBalances.length > 0 ? (
                    <Select
                      value={String(activeBalance?.year ?? '')}
                      onValueChange={(val) => setSelectedYear(Number(val))}
                    >
                      <SelectTrigger className="w-36" aria-label="Chọn năm quỹ phép">
                        <SelectValue placeholder="Chọn năm" />
                      </SelectTrigger>
                      <SelectContent>
                        {sortedBalances.map((b) => (
                          <SelectItem key={b.year} value={String(b.year)}>
                            Năm {b.year}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <span className="text-xs text-muted-foreground">Chưa cấu hình năm phép</span>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setEditingBalance(null);
                        setYearDialogOpen(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Thêm năm
                    </Button>
                    {activeBalance && (
                      <>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setEditingBalance(activeBalance);
                            setYearDialogOpen(true);
                          }}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Sửa hạn mức
                        </Button>
                        <Button size="sm" onClick={() => setAdjustDialogOpen(true)}>
                          <SlidersHorizontal className="h-3.5 w-3.5" />
                          Điều chỉnh phép
                        </Button>
                      </>
                    )}
                  </div>
                </div>

                {!activeBalance ? (
                  <EmptyState
                    icon={<CalendarDays className="h-5 w-5" />}
                    title="Chưa có dữ liệu quỹ phép"
                    description="Nhân viên này chưa được thiết lập hạn mức phép năm."
                  />
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <div className="rounded-md border p-3">
                        <div className="text-xs text-muted-foreground">Năm áp dụng</div>
                        <div className="mt-1 text-lg font-semibold">{activeBalance.year}</div>
                      </div>
                      <div className="rounded-md border p-3">
                        <div className="text-xs text-muted-foreground">Hạn mức phép năm</div>
                        <div className="mt-1 text-lg font-semibold">
                          {activeBalance.annualLimitDays} ngày
                        </div>
                      </div>
                      <div className="rounded-md border p-3">
                        <div className="text-xs text-muted-foreground">Định mức phép tháng</div>
                        <div className="mt-1 text-lg font-semibold">
                          {activeBalance.monthlyLimitDays} ngày
                        </div>
                      </div>
                      <div className="rounded-md border p-3">
                        <div className="text-xs text-muted-foreground">Phép tồn chuyển tiếp</div>
                        <div className="mt-1 text-lg font-semibold">
                          {activeBalance.carriedOverDays} ngày
                        </div>
                      </div>
                      <div className="rounded-md border p-3">
                        <div className="text-xs text-muted-foreground">Đã sử dụng</div>
                        <div className="mt-1 text-lg font-semibold">
                          {activeBalance.usedAnnualDays} ngày
                        </div>
                      </div>
                      <div className="rounded-md border border-primary/30 bg-primary/5 p-3">
                        <div className="text-xs font-medium text-primary">Còn lại</div>
                        <div className="mt-1 text-lg font-semibold text-primary">
                          {activeBalance.remainingAnnualDays} ngày
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-4 rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
                      <span>
                        Nghỉ tuần đã dùng:{' '}
                        <strong className="text-foreground">
                          {activeBalance.usedWeeklySessions} buổi
                        </strong>
                      </span>
                      <span>
                        Nghỉ không lương:{' '}
                        <strong className="text-foreground">
                          {activeBalance.usedUnpaidDays} ngày
                        </strong>
                      </span>
                      <span>
                        Nghỉ bù đã dùng:{' '}
                        <strong className="text-foreground">
                          {activeBalance.usedCompensatoryDays} ngày
                        </strong>
                      </span>
                    </div>
                  </div>
                )}

                <Separator />

                {/* Quỹ giờ nghỉ bù (tăng ca / xnb) */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-foreground">
                    Quỹ giờ nghỉ bù (tăng ca / xnb)
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-md border p-3">
                      <div className="text-xs text-muted-foreground">Hiện có</div>
                      <div className="mt-1 text-lg font-semibold">
                        {compDetail?.summary.availableHours ?? employee.compHoursAvailable ?? 0} giờ
                      </div>
                    </div>
                    <div className="rounded-md border p-3">
                      <div className="text-xs text-muted-foreground">Đang chờ duyệt (xnb)</div>
                      <div className="mt-1 text-lg font-semibold text-amber-700">
                        {compDetail?.summary.pendingHours ?? employee.compHoursPending ?? 0} giờ
                      </div>
                    </div>
                    <div className="rounded-md border border-emerald-500/40 bg-emerald-50/70 p-3">
                      <div className="text-xs font-medium text-emerald-800">Còn khả dụng</div>
                      <div className="mt-1 text-lg font-semibold text-emerald-700">
                        {compDetail?.summary.usableHours ??
                          Math.max(
                            0,
                            (employee.compHoursAvailable ?? 0) - (employee.compHoursPending ?? 0),
                          )}{' '}
                        giờ
                      </div>
                    </div>
                  </div>
                </div>
              </TabsContent>

              {/* Tab 3: Lịch sử giao dịch */}
              <TabsContent value="transactions" className="space-y-3 pt-2">
                {sortedBalances.length > 0 && (
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">
                      Sổ cái giao dịch phép năm {activeBalance?.year ?? ''}
                    </span>
                    <Select
                      value={String(activeBalance?.year ?? '')}
                      onValueChange={(val) => setSelectedYear(Number(val))}
                    >
                      <SelectTrigger className="w-32" aria-label="Lọc giao dịch theo năm">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {sortedBalances.map((b) => (
                          <SelectItem key={b.year} value={String(b.year)}>
                            Năm {b.year}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {filteredTransactions.length === 0 ? (
                  <EmptyState
                    icon={<History className="h-5 w-5" />}
                    title="Chưa có giao dịch phép"
                    description="Chưa phát sinh giao dịch cộng phép, sử dụng phép hoặc điều chỉnh trong năm này."
                  />
                ) : (
                  <div className="rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow className="hover:bg-transparent">
                          <TableHead>Ngày giao dịch</TableHead>
                          <TableHead>Loại</TableHead>
                          <TableHead>Thay đổi</TableHead>
                          <TableHead>Số dư sau</TableHead>
                          <TableHead>Nội dung / Lý do</TableHead>
                          <TableHead>Đơn nghỉ</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredTransactions.map((tx) => {
                          const meta = getTransactionTypeMeta(tx.transactionType);
                          return (
                            <TableRow key={tx.id}>
                              <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                                {formatDateTime(tx.createdAt)}
                              </TableCell>
                              <TableCell>
                                <Badge variant={meta.variant}>{meta.label}</Badge>
                              </TableCell>
                              <TableCell
                                className={
                                  tx.amountDays > 0
                                    ? 'font-medium text-primary'
                                    : 'font-medium text-destructive'
                                }
                              >
                                {tx.amountDays > 0 ? `+${tx.amountDays}` : tx.amountDays} ngày
                              </TableCell>
                              <TableCell className="text-xs font-medium">
                                {tx.balanceAfterDays} ngày
                              </TableCell>
                              <TableCell className="max-w-[200px] truncate text-xs">
                                {tx.notes || '—'}
                              </TableCell>
                              <TableCell className="font-mono text-xs text-muted-foreground">
                                {tx.leaveRequestId ? tx.leaveRequestId.slice(0, 8) : '—'}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}

                <Separator className="my-2" />
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">
                      Sổ cái giao dịch giờ nghỉ bù (Còn khả dụng:{' '}
                      {compDetail?.summary.usableHours ??
                        Math.max(
                          0,
                          (employee.compHoursAvailable ?? 0) - (employee.compHoursPending ?? 0),
                        )}
                      h)
                    </span>
                  </div>
                  {!compDetail || compDetail.transactions.length === 0 ? (
                    <div className="rounded-md border px-3 py-4 text-center text-xs text-muted-foreground">
                      Chưa phát sinh giao dịch tăng ca hoặc nghỉ bù giờ nào.
                    </div>
                  ) : (
                    <div className="rounded-md border">
                      <Table>
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead>Thời gian</TableHead>
                            <TableHead>Thay đổi</TableHead>
                            <TableHead>Nội dung / Lý do</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {compDetail.transactions.map((ctx) => (
                            <TableRow key={ctx.id}>
                              <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                                {formatDateTime(ctx.createdAt)}
                              </TableCell>
                              <TableCell
                                className={
                                  ctx.deltaHours > 0
                                    ? 'font-medium text-emerald-700'
                                    : 'font-medium text-destructive'
                                }
                              >
                                {ctx.deltaHours > 0 ? `+${ctx.deltaHours}h` : `${ctx.deltaHours}h`}
                              </TableCell>
                              <TableCell className="text-xs">{ctx.reason}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>
              </TabsContent>
            </Tabs>
          )}

          <DialogFooter className="pt-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Đóng
            </Button>
            {!loading && employee && (
              <Button
                onClick={() => {
                  onOpenChange(false);
                  onEdit(employee);
                }}
              >
                <Pencil className="h-3.5 w-3.5" />
                Chỉnh sửa nhân viên
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {employee && (
        <>
          <LeaveBalanceYearDialog
            open={yearDialogOpen}
            employeeId={employee.id}
            editingBalance={editingBalance}
            onOpenChange={setYearDialogOpen}
            onSaved={(summary) => {
              setSelectedYear(summary.year);
              void loadDetail(employee.id);
            }}
          />

          <LeaveBalanceAdjustDialog
            open={adjustDialogOpen}
            employeeId={employee.id}
            summary={activeBalance}
            onOpenChange={setAdjustDialogOpen}
            onAdjusted={() => void loadDetail(employee.id)}
          />
        </>
      )}
    </>
  );
}
