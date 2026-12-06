import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Check, Clock, Pencil, Plus, RefreshCw, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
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
import { Input } from '@/components/ui/input';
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
import { getTodayVietnamDate } from '@/lib/date-vn';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { overtimeService } from '@/services/overtime.service';
import type { Employee } from '@/types/employee.types';
import type { OvertimeRecordItem } from '@/types/overtime.types';

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function matchesEmployeeQuery(emp: Employee, rawQuery: string): boolean {
  const q = normalizeSearchText(rawQuery);
  if (!q) return true;
  const hay = normalizeSearchText(`${emp.employeeCode} ${emp.fullName} ${emp.teamName ?? ''}`);
  return q.split(/\s+/).every((token) => hay.includes(token));
}

function calculateOvertimeDuration(
  startTime: string,
  endTime: string,
): { hours: number; overnight: boolean } | null {
  const re = /^(\d{2}):(\d{2})$/;
  const m1 = re.exec(startTime.trim());
  const m2 = re.exec(endTime.trim());
  if (!m1 || !m2) return null;
  const sh = Number(m1[1]);
  const sm = Number(m1[2]);
  const eh = Number(m2[1]);
  const em = Number(m2[2]);
  if (sh < 0 || sh > 23 || sm < 0 || sm > 59 || em < 0 || em > 59) return null;
  if (eh < 0 || eh > 24 || (eh === 24 && em > 0)) return null;
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin === endMin) return null;
  const overnight = endMin < startMin;
  const diffMin = overnight ? 24 * 60 - startMin + endMin : endMin - startMin;
  const hours = Math.round((diffMin / 60) * 100) / 100;
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return null;
  return { hours, overnight };
}

export function OvertimePage() {
  const [records, setRecords] = useState<OvertimeRecordItem[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Add overtime modal
  const [addOpen, setAddOpen] = useState(false);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [empFilter, setEmpFilter] = useState('');
  const [codesText, setCodesText] = useState('');
  const [workDate, setWorkDate] = useState(getTodayVietnamDate());
  const [startTime, setStartTime] = useState('17:00');
  const [endTime, setEndTime] = useState('21:00');
  const [workDesc, setWorkDesc] = useState('');
  const [saving, setSaving] = useState(false);

  // Edit overtime modal
  const [editingRec, setEditingRec] = useState<OvertimeRecordItem | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editHours, setEditHours] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  const addDuration = useMemo(
    () => calculateOvertimeDuration(startTime, endTime),
    [startTime, endTime],
  );
  const editDuration = useMemo(
    () =>
      editStartTime && editEndTime
        ? calculateOvertimeDuration(editStartTime, editEndTime)
        : null,
    [editStartTime, editEndTime],
  );

  // Adjust comp hours modal
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustEmpId, setAdjustEmpId] = useState('');
  const [adjustEmpFilter, setAdjustEmpFilter] = useState('');
  const [deltaHours, setDeltaHours] = useState('1');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  const selectedAdjustEmp = useMemo(
    () => employees.find((e) => e.id === adjustEmpId) ?? null,
    [employees, adjustEmpId],
  );
  const filteredAdjustEmployees = useMemo(
    () => employees.filter((emp) => matchesEmployeeQuery(emp, adjustEmpFilter)),
    [employees, adjustEmpFilter],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [otRes, empRes] = await Promise.all([
        overtimeService.list({
          from: fromDate || undefined,
          to: toDate || undefined,
          limit: 100,
        }),
        employeeService.listAll({ isActive: 'true' }),
      ]);
      setRecords(otRes.data);
      setEmployees(empRes);
      if (empRes.length > 0) {
        setAdjustEmpId((prev) => prev || empRes[0]!.id);
      }
    } catch (err) {
      setErrorMessage(normalizeApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [fromDate, toDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const toggleSelectedEmployee = (employeeCode: string) => {
    setSelectedCodes((prev) =>
      prev.includes(employeeCode) ? prev.filter((c) => c !== employeeCode) : [...prev, employeeCode],
    );
  };

  const handleCreateOvertime = async (e: FormEvent) => {
    e.preventDefault();
    const typedRefs = codesText
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const employeeCodes = [...new Set([...selectedCodes, ...typedRefs])];
    const computed = calculateOvertimeDuration(startTime, endTime);
    if (employeeCodes.length === 0 || !workDate || !computed || !workDesc.trim()) {
      toast.error('Vui lòng chọn hoặc nhập tên/mã nhân viên, ngày, khung giờ hợp lệ và công việc.');
      return;
    }

    setSaving(true);
    try {
      await overtimeService.create({
        employeeCodes,
        workDate,
        startTime,
        endTime,
        workDescription: workDesc.trim(),
      });
      toast.success(`Đã ghi nhận tăng ca (${startTime}-${endTime}, +${computed.hours}h) và cộng giờ nghỉ bù.`);
      setAddOpen(false);
      setSelectedCodes([]);
      setEmpFilter('');
      setCodesText('');
      setWorkDesc('');
      await loadData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    const num = Number(deltaHours.replace(',', '.'));
    if (!adjustEmpId || !Number.isFinite(num) || num === 0 || !adjustReason.trim()) {
      toast.error('Vui lòng chọn nhân viên, nhập số giờ khác 0 và lý do.');
      return;
    }
    setAdjusting(true);
    try {
      await overtimeService.adjustEmployee(adjustEmpId, {
        deltaHours: num,
        reason: adjustReason.trim(),
      });
      toast.success('Đã điều chỉnh quỹ giờ nghỉ bù.');
      setAdjustOpen(false);
      setAdjustEmpFilter('');
      setAdjustReason('');
      await loadData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setAdjusting(false);
    }
  };

  const openEditModal = (rec: OvertimeRecordItem) => {
    setEditingRec(rec);
    setEditDate(rec.workDate);
    setEditStartTime(rec.startTime ?? '');
    setEditEndTime(rec.endTime ?? '');
    setEditHours(String(rec.hours));
    setEditDesc(rec.workDescription);
  };

  const handleUpdateOvertime = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingRec) return;
    const hasStart = editStartTime.trim().length > 0;
    const hasEnd = editEndTime.trim().length > 0;
    if (hasStart !== hasEnd) {
      toast.error('Vui lòng nhập đầy đủ cả giờ bắt đầu và giờ kết thúc.');
      return;
    }

    let payload: {
      workDate: string;
      startTime?: string | null;
      endTime?: string | null;
      hours?: number;
      workDescription: string;
    };

    if (hasStart && hasEnd) {
      const computed = calculateOvertimeDuration(editStartTime, editEndTime);
      if (!editDate || !computed || !editDesc.trim()) {
        toast.error('Vui lòng nhập đầy đủ ngày, khung giờ hợp lệ và nội dung công việc.');
        return;
      }
      payload = {
        workDate: editDate,
        startTime: editStartTime,
        endTime: editEndTime,
        workDescription: editDesc.trim(),
      };
    } else {
      const numHours = Number(editHours.replace(',', '.'));
      if (!editDate || !Number.isFinite(numHours) || numHours <= 0 || !editDesc.trim()) {
        toast.error('Vui lòng nhập đầy đủ ngày, khung giờ hoặc số giờ (> 0) và nội dung công việc.');
        return;
      }
      payload = {
        workDate: editDate,
        startTime: null,
        endTime: null,
        hours: numHours,
        workDescription: editDesc.trim(),
      };
    }

    setEditSaving(true);
    try {
      await overtimeService.update(editingRec.id, payload);
      toast.success('Đã cập nhật bản ghi tăng ca.');
      setEditingRec(null);
      await loadData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeleteOvertime = async (rec: OvertimeRecordItem) => {
    const label = rec.employee ? `${rec.employee.employeeCode} - ${rec.employee.fullName}` : rec.employeeId;
    const rangeText = rec.startTime && rec.endTime ? ` (${rec.startTime}-${rec.endTime})` : '';
    if (
      !window.confirm(
        `Xác nhận xóa bản ghi tăng ca +${rec.hours}h${rangeText} ngày ${rec.workDate} của ${label}?`,
      )
    ) {
      return;
    }
    try {
      await overtimeService.delete(rec.id);
      toast.success('Đã xóa bản ghi tăng ca và cập nhật quỹ giờ nghỉ bù.');
      await loadData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-40 bg-background"
            aria-label="Từ ngày"
          />
          <span className="text-xs text-muted-foreground">→</span>
          <Input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-40 bg-background"
            aria-label="Đến ngày"
          />
          <Button variant="outline" size="sm" onClick={() => void loadData()} disabled={loading}>
            <RefreshCw className="h-3.5 w-3.5" />
            Lọc
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setAdjustOpen(true)}>
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Điều chỉnh giờ nghỉ bù
          </Button>
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Ghi nhận tăng ca (tc)
          </Button>
        </div>
      </div>

      <div className="rounded-lg border bg-background">
        {loading ? (
          <div className="p-4">
            <LoadingState rows={5} />
          </div>
        ) : errorMessage ? (
          <div className="p-4">
            <ErrorState title="Không tải được lịch sử tăng ca" message={errorMessage} onRetry={() => void loadData()} />
          </div>
        ) : records.length === 0 ? (
          <EmptyState
            className="border-0 py-12"
            icon={<Clock className="h-5 w-5" />}
            title="Chưa có bản ghi tăng ca nào"
            description='Nhân sự có quyền dk có thể nhắn "tc [Tên 1, Tên 2] [Ngày] [Từ giờ-Đến giờ] [Công việc]" (vd: tc Lưu Văn Công 28/11 17:00-21:00 Sửa máy) trên Zalo hoặc thêm trực tiếp tại đây.'
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Ngày tăng ca</TableHead>
                <TableHead>Mã NV</TableHead>
                <TableHead>Họ và tên</TableHead>
                <TableHead>Tổ</TableHead>
                <TableHead>Khung giờ</TableHead>
                <TableHead>Số giờ</TableHead>
                <TableHead>Nội dung công việc</TableHead>
                <TableHead>Nguồn</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.map((rec) => (
                <TableRow key={rec.id}>
                  <TableCell className="text-xs font-medium">{rec.workDate}</TableCell>
                  <TableCell className="font-medium">{rec.employee?.employeeCode ?? '—'}</TableCell>
                  <TableCell>{rec.employee?.fullName ?? rec.employeeId}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {rec.employee?.teamName || '—'}
                  </TableCell>
                  <TableCell className="text-xs font-medium whitespace-nowrap">
                    {rec.startTime && rec.endTime ? `${rec.startTime} - ${rec.endTime}` : '—'}
                  </TableCell>
                  <TableCell>
                    <Badge variant="default">+{rec.hours}h</Badge>
                  </TableCell>
                  <TableCell className="text-sm">{rec.workDescription}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{rec.source}</Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => openEditModal(rec)}
                        aria-label={`Sửa tăng ca ${rec.id}`}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Sửa
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => void handleDeleteOvertime(rec)}
                        aria-label={`Xóa tăng ca ${rec.id}`}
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

      {/* ADD OVERTIME MODAL */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ghi nhận Tăng ca (cộng giờ nghỉ bù)</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateOvertime(e)} className="space-y-3">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium">
                  Chọn nhân viên ({selectedCodes.length} đã chọn) *
                </label>
                {selectedCodes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCodes([])}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    Bỏ chọn tất cả
                  </button>
                )}
              </div>
              <Input
                value={empFilter}
                onChange={(e) => setEmpFilter(e.target.value)}
                placeholder="Tìm nhanh theo tên, tổ hoặc mã NV..."
              />
              <div className="max-h-40 overflow-y-auto rounded-md border p-2 space-y-1">
                {employees
                  .filter((emp) => matchesEmployeeQuery(emp, empFilter))
                  .map((emp) => {
                    const checked = selectedCodes.includes(emp.employeeCode);
                    return (
                      <label
                        key={emp.id}
                        className="flex items-center gap-2 rounded px-1.5 py-1 text-xs cursor-pointer hover:bg-muted/50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelectedEmployee(emp.employeeCode)}
                          className="h-3.5 w-3.5"
                        />
                        <span className="font-medium">{emp.fullName}</span>
                        <span className="text-muted-foreground">
                          ({emp.employeeCode}
                          {emp.teamName ? ` • ${emp.teamName}` : ''})
                        </span>
                      </label>
                    );
                  })}
              </div>
              <Input
                value={codesText}
                onChange={(e) => setCodesText(e.target.value)}
                placeholder="Hoặc gõ thêm Tên / Mã NV cách nhau dấu phẩy (vd: Lưu Văn Công, Hoàng Văn Thiết)"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium">Ngày tăng ca *</label>
                <Input
                  type="date"
                  value={workDate}
                  onChange={(e) => setWorkDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Từ giờ *</label>
                <Input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Đến giờ *</label>
                <Input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-md border bg-muted/40 px-3 py-2 text-xs">
              <span className="text-muted-foreground">Thời gian tăng ca (tự động tính):</span>
              {addDuration ? (
                <span className="font-semibold text-primary">
                  +{addDuration.hours}h{addDuration.overnight ? ' (qua đêm)' : ''}
                </span>
              ) : (
                <span className="text-destructive">Giờ kết thúc phải khác giờ bắt đầu</span>
              )}
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Công việc thực hiện *</label>
              <Input
                value={workDesc}
                onChange={(e) => setWorkDesc(e.target.value)}
                placeholder="vd: Sửa máy cắt green hố 7"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Đang lưu...' : 'Lưu tăng ca'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ADJUST COMP HOURS MODAL */}
      <Dialog
        open={adjustOpen}
        onOpenChange={(open) => {
          setAdjustOpen(open);
          if (!open) setAdjustEmpFilter('');
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Điều chỉnh quỹ giờ nghỉ bù</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleAdjust(e)} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium">Nhân viên *</label>
                {selectedAdjustEmp && (
                  <span className="text-xs font-medium text-primary truncate">
                    Đang chọn: {selectedAdjustEmp.employeeCode} - {selectedAdjustEmp.fullName} (
                    {selectedAdjustEmp.compHoursAvailable ?? 0}h)
                  </span>
                )}
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={adjustEmpFilter}
                  onChange={(e) => {
                    const next = e.target.value;
                    setAdjustEmpFilter(next);
                    const matches = employees.filter((emp) => matchesEmployeeQuery(emp, next));
                    if (matches.length === 1) {
                      setAdjustEmpId(matches[0]!.id);
                    }
                  }}
                  placeholder="Nhập tên, mã NV hoặc tổ để tìm nhanh (không dấu được)..."
                  className="pl-8"
                  autoFocus
                />
              </div>
              <div className="max-h-44 overflow-y-auto rounded-md border p-1 space-y-0.5">
                {filteredAdjustEmployees.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                    Không tìm thấy nhân viên phù hợp.
                  </p>
                ) : (
                  filteredAdjustEmployees.map((emp) => {
                    const isSelected = emp.id === adjustEmpId;
                    return (
                      <button
                        key={emp.id}
                        type="button"
                        onClick={() => setAdjustEmpId(emp.id)}
                        className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-primary/10 font-medium text-primary'
                            : 'hover:bg-muted/60 text-foreground'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Check className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'opacity-100' : 'opacity-0'}`} />
                          <span className="truncate">
                            {emp.employeeCode} - {emp.fullName}
                            {emp.teamName ? ` (${emp.teamName})` : ''}
                          </span>
                        </span>
                        <span className="ml-2 shrink-0 text-muted-foreground">
                          Hiện còn: {emp.compHoursAvailable ?? 0}h
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Số giờ điều chỉnh (+ tăng / - giảm) *</label>
              <Input
                value={deltaHours}
                onChange={(e) => setDeltaHours(e.target.value)}
                placeholder="vd: 2 hoặc -1.5"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Lý do điều chỉnh *</label>
              <Input
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="vd: Nhập số dư giờ nghỉ bù đầu kỳ"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjustOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" disabled={adjusting}>
                {adjusting ? 'Đang lưu...' : 'Xác nhận'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* EDIT OVERTIME MODAL */}
      <Dialog open={Boolean(editingRec)} onOpenChange={(o) => !o && setEditingRec(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Sửa bản ghi tăng ca ({editingRec?.employee?.employeeCode} - {editingRec?.employee?.fullName})
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleUpdateOvertime(e)} className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium">Ngày tăng ca *</label>
                <Input
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Từ giờ</label>
                <Input
                  type="time"
                  value={editStartTime}
                  onChange={(e) => setEditStartTime(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Đến giờ</label>
                <Input
                  type="time"
                  value={editEndTime}
                  onChange={(e) => setEditEndTime(e.target.value)}
                />
              </div>
            </div>
            {editStartTime || editEndTime ? (
              <div className="flex items-center justify-between rounded-md border bg-muted/40 px-3 py-2 text-xs">
                <span className="text-muted-foreground">Thời gian tăng ca (tự động tính):</span>
                {editDuration ? (
                  <span className="font-semibold text-primary">
                    +{editDuration.hours}h{editDuration.overnight ? ' (qua đêm)' : ''}
                  </span>
                ) : (
                  <span className="text-destructive">Cần nhập đủ Từ giờ và Đến giờ khác nhau</span>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                <label className="block text-xs font-medium">Số giờ tăng ca (bản ghi cũ) *</label>
                <Input
                  value={editHours}
                  onChange={(e) => setEditHours(e.target.value)}
                  required
                />
              </div>
            )}
            <div className="space-y-1">
              <label className="block text-xs font-medium">Công việc thực hiện *</label>
              <Input
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingRec(null)}>
                Hủy
              </Button>
              <Button type="submit" disabled={editSaving}>
                {editSaving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
