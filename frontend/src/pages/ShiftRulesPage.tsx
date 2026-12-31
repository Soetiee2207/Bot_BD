import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  FlaskConical,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  UtensilsCrossed,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorState } from '@/components/common/ErrorState';
import { HrmSyncPanel } from '@/components/common/HrmSyncPanel';
import { LoadingState } from '@/components/common/LoadingState';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import { getScheduleCellClass } from '@/lib/grid-colors';
import {
  LEAVE_LEDGER_BUCKET_LABELS,
  LEAVE_LEDGER_BUCKETS,
  SHIFT_CATEGORIES,
  SHIFT_CATEGORY_LABELS,
  type LeaveLedgerBucket,
  type ShiftCategory,
} from '@/lib/shift-formula';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { shiftRuleService } from '@/services/shift-rule.service';
import { cn } from '@/lib/utils';
import type { Employee } from '@/types/employee.types';
import type {
  DepartmentShiftRule,
  ShiftRulesBundle,
  ShiftRuleSimulateResult,
} from '@/types/shift-rule.types';

interface RuleFormState {
  shiftCode: string;
  category: ShiftCategory;
  countsAsWork: boolean;
  workDaysWeight: string;
  countsAsLunch: boolean;
  countsAsDinner: boolean;
  timesheetSymbol: string;
  leaveLedgerBucket: string;
  description: string;
  sortOrder: string;
}

const EMPTY_FORM: RuleFormState = {
  shiftCode: '',
  category: 'WORK',
  countsAsWork: true,
  workDaysWeight: '1',
  countsAsLunch: false,
  countsAsDinner: false,
  timesheetSymbol: '+',
  leaveLedgerBucket: '',
  description: '',
  sortOrder: '80',
};

function TogglePill({
  checked,
  onClick,
  labelOn = 'Có',
  labelOff = 'Không',
  color = 'emerald',
}: {
  checked: boolean;
  onClick: () => void;
  labelOn?: string;
  labelOff?: string;
  color?: 'emerald' | 'amber' | 'violet' | 'slate';
}) {
  const activeClass = {
    emerald: 'bg-pink-500 text-white border-pink-500',
    amber: 'bg-amber-500 text-white border-amber-500',
    violet: 'bg-violet-600 text-white border-violet-600',
    slate: 'bg-slate-700 text-white border-slate-700',
  }[color];

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex h-6 min-w-[52px] items-center justify-center rounded-full border px-2 text-[10px] font-semibold transition-colors cursor-pointer',
        checked
          ? activeClass
          : 'border-slate-200 bg-slate-50 text-slate-400 hover:border-slate-300 hover:text-slate-600',
      )}
    >
      {checked ? labelOn : labelOff}
    </button>
  );
}

export function ShiftRulesPage() {
  const { user } = useAuth();
  const department = user?.department ?? 'BD';

  const [bundle, setBundle] = useState<ShiftRulesBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [extraLunch, setExtraLunch] = useState('0');
  const [extraDinner, setExtraDinner] = useState('0');
  const [savingMeals, setSavingMeals] = useState(false);

  const [filterTab, setFilterTab] = useState<'all' | 'work' | 'off'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Rule modal
  const [formOpen, setFormOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<DepartmentShiftRule | null>(null);
  const [form, setForm] = useState<RuleFormState>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);

  // Simulator modal
  const [simOpen, setSimOpen] = useState(false);
  const [simCode, setSimCode] = useState('G4.5');
  const [simEmployeeId, setSimEmployeeId] = useState('none');
  const [simOtHours, setSimOtHours] = useState('0');
  const [simResult, setSimResult] = useState<ShiftRuleSimulateResult | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [employees, setEmployees] = useState<Employee[]>([]);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const data = await shiftRuleService.getBundle(department);
      setBundle(data);
      if (!silent) {
        setExtraLunch(String(data.config.extraLunchPerDay));
        setExtraDinner(String(data.config.extraDinnerPerDay));
      }
    } catch (err) {
      if (!silent) setErrorMessage(normalizeApiError(err).message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [department]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeRefresh(
    ['shift_rules'],
    () => loadData(true),
    { paused: formOpen || simOpen },
  );

  useEffect(() => {
    if (!simOpen || employees.length > 0) return;
    void employeeService
      .listAll({ isActive: 'true' })
      .then(setEmployees)
      .catch(() => {});
  }, [simOpen, employees.length]);

  const filteredRules = useMemo(() => {
    const all = bundle?.rules ?? [];
    const q = searchQuery.trim().toLowerCase();
    return all.filter((r) => {
      const isWork = r.category === 'WORK' || r.category === 'BUSINESS_TRIP';
      if (filterTab === 'work' && !isWork) return false;
      if (filterTab === 'off' && isWork) return false;
      if (!q) return true;
      return (
        r.shiftCode.toLowerCase().includes(q) ||
        (r.description ?? '').toLowerCase().includes(q) ||
        (r.timesheetSymbol ?? '').toLowerCase().includes(q)
      );
    });
  }, [bundle?.rules, filterTab, searchQuery]);

  const handleSaveMealConfig = async () => {
    setSavingMeals(true);
    try {
      const saved = await shiftRuleService.updateMealConfig({
        department,
        extraLunchPerDay: Math.max(0, Number(extraLunch) || 0),
        extraDinnerPerDay: Math.max(0, Number(extraDinner) || 0),
      });
      setBundle((curr) => (curr ? { ...curr, config: saved } : curr));
      toast.success('Đã lưu cấu hình suất ăn cố định!');
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSavingMeals(false);
    }
  };

  const handleInlineToggle = async (
    rule: DepartmentShiftRule,
    field: 'countsAsWork' | 'countsAsLunch' | 'countsAsDinner' | 'isActive',
  ) => {
    const nextVal = !rule[field];
    // 0ms optimistic UI
    setBundle((curr) => {
      if (!curr) return curr;
      return {
        ...curr,
        rules: curr.rules.map((r) => (r.id === rule.id ? { ...r, [field]: nextVal } : r)),
      };
    });
    try {
      await shiftRuleService.updateRule(rule.id, { [field]: nextVal });
      toast.success(`Đã cập nhật "${rule.shiftCode}".`);
    } catch (err) {
      // Revert on error
      setBundle((curr) => {
        if (!curr) return curr;
        return {
          ...curr,
          rules: curr.rules.map((r) => (r.id === rule.id ? rule : r)),
        };
      });
      toast.error(normalizeApiError(err).message);
    }
  };

  const openCreateModal = () => {
    setEditingRule(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  };

  const openEditModal = (rule: DepartmentShiftRule) => {
    setEditingRule(rule);
    setForm({
      shiftCode: rule.shiftCode,
      category: rule.category,
      countsAsWork: rule.countsAsWork,
      workDaysWeight: String(rule.workDaysWeight),
      countsAsLunch: rule.countsAsLunch,
      countsAsDinner: rule.countsAsDinner,
      timesheetSymbol: rule.timesheetSymbol ?? '',
      leaveLedgerBucket: rule.leaveLedgerBucket ?? '',
      description: rule.description ?? '',
      sortOrder: String(rule.sortOrder),
    });
    setFormOpen(true);
  };

  const handleSubmitForm = async () => {
    if (!form.shiftCode.trim()) {
      toast.error('Vui lòng nhập ký hiệu ca.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        department,
        shiftCode: form.shiftCode.trim(),
        category: form.category,
        countsAsWork: form.countsAsWork,
        workDaysWeight: Math.max(0, Number(form.workDaysWeight) || 0),
        countsAsLunch: form.countsAsLunch,
        countsAsDinner: form.countsAsDinner,
        timesheetSymbol: form.timesheetSymbol.trim() || null,
        leaveLedgerBucket: (form.leaveLedgerBucket || null) as LeaveLedgerBucket | null,
        description: form.description.trim() || null,
        sortOrder: Number(form.sortOrder) || 0,
      };
      if (editingRule) {
        await shiftRuleService.updateRule(editingRule.id, payload);
        toast.success(`Đã cập nhật mã ca "${payload.shiftCode}".`);
      } else {
        await shiftRuleService.createRule(payload);
        toast.success(`Đã thêm mã ca "${payload.shiftCode}".`);
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRule = async (rule: DepartmentShiftRule) => {
    if (!window.confirm(`Xóa quy tắc mã ca "${rule.shiftCode}"?`)) return;
    try {
      await shiftRuleService.deleteRule(rule.id);
      toast.success(`Đã xóa mã ca "${rule.shiftCode}".`);
      await loadData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleResetDefaults = async () => {
    if (
      !window.confirm(
        `Khôi phục toàn bộ quy tắc ca của bộ phận ${department} về chuẩn HRM_System (BP.Bảo dưỡng + 17 mã nghỉ)? Các chỉnh sửa tùy biến hiện tại sẽ được thay thế.`,
      )
    ) {
      return;
    }
    setLoading(true);
    try {
      const data = await shiftRuleService.resetDefaults(department);
      setBundle(data);
      toast.success('Đã khôi phục bộ công thức chuẩn HRM_System!');
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setLoading(false);
    }
  };

  const runSimulate = async () => {
    setSimLoading(true);
    try {
      const res = await shiftRuleService.simulate({
        department,
        shiftCode: simCode,
        employeeId: simEmployeeId === 'none' ? null : simEmployeeId,
        otHours: Math.max(0, Number(simOtHours) || 0),
      });
      setSimResult(res);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSimLoading(false);
    }
  };

  if (loading && !bundle) {
    return (
      <div className="rounded-lg border bg-white p-6">
        <LoadingState rows={8} />
      </div>
    );
  }

  if (errorMessage && !bundle) {
    return <ErrorState title="Không tải được công thức ca" message={errorMessage} onRetry={() => void loadData()} />;
  }

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-4 py-3 shadow-xs">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-pink-50 text-pink-600 border border-pink-200">
            <SlidersHorizontal className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Công thức ca, Công & Suất ăn — {bundle?.config.displayName ?? `BP. ${department}`}
            </h2>
            <p className="text-[11px] text-slate-500">
              Nguồn công thức duy nhất (SSOT) đồng nhất với HRM_System cho Lịch làm việc, Báo bếp, Bảng chấm công & Bảng phép năm.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => setSimOpen(true)}>
            <FlaskConical className="h-3.5 w-3.5 text-indigo-600" /> Thử nghiệm công thức
          </Button>
          <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => void handleResetDefaults()}>
            <RotateCcw className="h-3.5 w-3.5" /> Khôi phục chuẩn HRM
          </Button>
          <Button size="sm" className="h-8 text-xs gap-1.5 bg-gradient-to-r from-pink-500 via-rose-500 to-fuchsia-500 hover:opacity-95 text-white border-0" onClick={openCreateModal}>
            <Plus className="h-3.5 w-3.5" /> Thêm mã ca
          </Button>
        </div>
      </div>

      {/* HRM Sync status & manual trigger */}
      <HrmSyncPanel />

      {/* Meal Config & Stats Row */}
      <div className="grid gap-3 md:grid-cols-3">
        <Card className="md:col-span-2 shadow-xs">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-600">
              <UtensilsCrossed className="h-3.5 w-3.5 text-amber-600" />
              Cộng thêm suất ăn cố định mỗi ngày (ngoài nhân sự xếp ca)
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Cộng suất TRƯA / ngày</label>
                <Input
                  type="number"
                  min={0}
                  max={500}
                  value={extraLunch}
                  onChange={(e) => setExtraLunch(e.target.value)}
                  className="h-8 w-28 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">Cộng suất TỐI / ngày</label>
                <Input
                  type="number"
                  min={0}
                  max={500}
                  value={extraDinner}
                  onChange={(e) => setExtraDinner(e.target.value)}
                  className="h-8 w-28 text-xs tabular-nums"
                />
              </div>
              <Button
                size="sm"
                className="h-8 text-xs gap-1.5 bg-amber-600 hover:bg-amber-700 text-white"
                disabled={savingMeals}
                onClick={() => void handleSaveMealConfig()}
              >
                {savingMeals ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Lưu cấu hình cơm
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="shadow-xs">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Tổng quan quy tắc & miễn cơm
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3 grid grid-cols-2 gap-y-1.5 text-xs tabular-nums">
            <span className="text-slate-500">Ca đi làm:</span>
            <strong className="text-right text-emerald-700">{bundle?.stats.workRuleCount ?? 0} mã</strong>
            <span className="text-slate-500">Ca nghỉ/lễ:</span>
            <strong className="text-right text-rose-700">{bundle?.stats.offRuleCount ?? 0} mã</strong>
            <span className="text-slate-500">NV miễn trưa/tối:</span>
            <Link to="/employees" className="text-right font-semibold text-indigo-600 hover:underline">
              {bundle?.stats.excludedLunchEmployees ?? 0} / {bundle?.stats.excludedDinnerEmployees ?? 0} NV
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Rules Table Card */}
      <div className="overflow-hidden rounded-lg border bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 bg-slate-50/70">
          <Tabs value={filterTab} onValueChange={(v) => setFilterTab(v as 'all' | 'work' | 'off')}>
            <TabsList className="h-8">
              <TabsTrigger value="all" className="h-6 px-2.5 text-[11px]">Tất cả ({bundle?.rules.length ?? 0})</TabsTrigger>
              <TabsTrigger value="work" className="h-6 px-2.5 text-[11px]">Ca đi làm</TabsTrigger>
              <TabsTrigger value="off" className="h-6 px-2.5 text-[11px]">Ca nghỉ / Lễ</TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm mã ca, mô tả..."
              className="h-8 w-52 pl-7 text-xs bg-white"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50 text-[11px]">
                <TableHead className="w-24">Ký hiệu</TableHead>
                <TableHead className="w-32">Nhóm</TableHead>
                <TableHead className="w-20 text-center">Đi làm</TableHead>
                <TableHead className="w-20 text-center">Hệ số công</TableHead>
                <TableHead className="w-20 text-center">Ăn trưa</TableHead>
                <TableHead className="w-20 text-center">Ăn tối</TableHead>
                <TableHead className="w-24 text-center">→ Chấm công</TableHead>
                <TableHead className="w-24 text-center">→ Bảng phép</TableHead>
                <TableHead>Mô tả</TableHead>
                <TableHead className="w-20 text-center">Dùng</TableHead>
                <TableHead className="w-20 text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredRules.map((rule) => (
                <TableRow key={rule.id} className={cn('text-xs', !rule.isActive && 'opacity-50')}>
                  <TableCell className="py-1.5">
                    <span
                      className={cn(
                        'inline-flex items-center rounded border border-slate-200 px-2 py-0.5 font-mono text-[11px] font-bold',
                        getScheduleCellClass(rule.shiftCode),
                      )}
                    >
                      {rule.shiftCode}
                    </span>
                  </TableCell>
                  <TableCell className="py-1.5 text-[11px] text-slate-600">
                    {SHIFT_CATEGORY_LABELS[rule.category]}
                  </TableCell>
                  <TableCell className="py-1.5 text-center">
                    <TogglePill
                      checked={rule.countsAsWork}
                      color="emerald"
                      onClick={() => void handleInlineToggle(rule, 'countsAsWork')}
                    />
                  </TableCell>
                  <TableCell className="py-1.5 text-center font-semibold tabular-nums">
                    {rule.workDaysWeight.toFixed(1)}
                  </TableCell>
                  <TableCell className="py-1.5 text-center">
                    <TogglePill
                      checked={rule.countsAsLunch}
                      color="amber"
                      onClick={() => void handleInlineToggle(rule, 'countsAsLunch')}
                    />
                  </TableCell>
                  <TableCell className="py-1.5 text-center">
                    <TogglePill
                      checked={rule.countsAsDinner}
                      color="violet"
                      onClick={() => void handleInlineToggle(rule, 'countsAsDinner')}
                    />
                  </TableCell>
                  <TableCell className="py-1.5 text-center">
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {rule.timesheetSymbol || '—'}
                    </Badge>
                  </TableCell>
                  <TableCell className="py-1.5 text-center">
                    {rule.leaveLedgerBucket ? (
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {rule.leaveLedgerBucket}
                      </Badge>
                    ) : (
                      <span className="text-slate-300">—</span>
                    )}
                  </TableCell>
                  <TableCell className="py-1.5 text-[11px] text-slate-600">{rule.description || ''}</TableCell>
                  <TableCell className="py-1.5 text-center">
                    <TogglePill
                      checked={rule.isActive}
                      labelOn="Bật"
                      labelOff="Tắt"
                      color="slate"
                      onClick={() => void handleInlineToggle(rule, 'isActive')}
                    />
                  </TableCell>
                  <TableCell className="py-1.5 text-right">
                    <div className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(rule)}
                        className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                        title="Sửa chi tiết"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRule(rule)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                        title="Xóa mã ca"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* Add / Edit Rule Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{editingRule ? `Sửa mã ca "${editingRule.shiftCode}"` : 'Thêm mã ca mới'}</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 text-xs py-2">
            <div>
              <label className="mb-1 block font-medium">Ký hiệu ca *</label>
              <Input
                value={form.shiftCode}
                onChange={(e) => setForm((p) => ({ ...p, shiftCode: e.target.value }))}
                placeholder="VD: G4.5, 1/2A, NP..."
                className="h-8 text-xs font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Nhóm phân loại</label>
              <Select
                value={form.category}
                onValueChange={(v) => setForm((p) => ({ ...p, category: v as ShiftCategory }))}
              >
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {SHIFT_CATEGORIES.map((c) => (
                    <SelectItem key={c} value={c}>{SHIFT_CATEGORY_LABELS[c]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium">Hệ số công (0 – 2.0)</label>
              <Input
                type="number"
                step="0.5"
                min="0"
                max="3"
                value={form.workDaysWeight}
                onChange={(e) => setForm((p) => ({ ...p, workDaysWeight: e.target.value }))}
                className="h-8 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Thứ tự hiển thị</label>
              <Input
                type="number"
                value={form.sortOrder}
                onChange={(e) => setForm((p) => ({ ...p, sortOrder: e.target.value }))}
                className="h-8 text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Ký hiệu Chấm công</label>
              <Input
                value={form.timesheetSymbol}
                onChange={(e) => setForm((p) => ({ ...p, timesheetSymbol: e.target.value }))}
                placeholder="+, 1/2, P, 1/2P, L, O..."
                className="h-8 text-xs font-mono"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium">Cột Bảng phép năm</label>
              <Select
                value={form.leaveLedgerBucket || 'none'}
                onValueChange={(v) => setForm((p) => ({ ...p, leaveLedgerBucket: v === 'none' ? '' : v }))}
              >
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Không đếm vào bảng phép</SelectItem>
                  {LEAVE_LEDGER_BUCKETS.map((b) => (
                    <SelectItem key={b} value={b}>{LEAVE_LEDGER_BUCKET_LABELS[b]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="col-span-2">
              <label className="mb-1 block font-medium">Mô tả</label>
              <Input
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                placeholder="VD: Ca gãy 4h30 - 11h00"
                className="h-8 text-xs"
              />
            </div>
            <div className="col-span-2 flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.countsAsWork}
                  onChange={(e) => setForm((p) => ({ ...p, countsAsWork: e.target.checked }))}
                />
                Tính là đi làm
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.countsAsLunch}
                  onChange={(e) => setForm((p) => ({ ...p, countsAsLunch: e.target.checked }))}
                />
                Tính suất ăn trưa
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.countsAsDinner}
                  onChange={(e) => setForm((p) => ({ ...p, countsAsDinner: e.target.checked }))}
                />
                Tính suất ăn tối
              </label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setFormOpen(false)}>Hủy</Button>
            <Button size="sm" className="bg-gradient-to-r from-pink-500 to-fuchsia-500 hover:opacity-95 text-white border-0" disabled={submitting} onClick={() => void handleSubmitForm()}>
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />}
              {editingRule ? 'Cập nhật' : 'Thêm mới'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Formula Simulator Dialog */}
      <Dialog open={simOpen} onOpenChange={setSimOpen}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-indigo-600" />
              Thử nghiệm công thức ca (Simulator)
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs py-1">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="mb-1 block font-medium">Mã ca thử</label>
                <Input value={simCode} onChange={(e) => setSimCode(e.target.value)} className="h-8 font-mono text-xs" placeholder="G4.5, 1/2L-C..." />
              </div>
              <div>
                <label className="mb-1 block font-medium">Giờ tăng ca</label>
                <Input type="number" step="0.5" min="0" value={simOtHours} onChange={(e) => setSimOtHours(e.target.value)} className="h-8 text-xs" />
              </div>
              <div>
                <label className="mb-1 block font-medium">Nhân viên (test cơm)</label>
                <Select value={simEmployeeId} onValueChange={setSimEmployeeId}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Mặc định (có ăn cơm)</SelectItem>
                    {employees.map((e) => (
                      <SelectItem key={e.id} value={e.id}>
                        {e.employeeCode} — {e.fullName}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <Button size="sm" className="w-full bg-indigo-600 hover:bg-indigo-700 text-white" disabled={simLoading} onClick={() => void runSimulate()}>
              {simLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : null}
              Chạy thử công thức
            </Button>

            {simResult && (
              <div className="rounded-lg border border-indigo-100 bg-indigo-50/40 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-800">
                    Kết quả cho <code className="rounded bg-white px-1.5 py-0.5 border">{simResult.evaluation.normalizedCode || '(trống)'}</code>
                  </span>
                  <Badge variant="outline" className="text-[10px]">
                    {simResult.evaluation.matchedTier === 'DB_RULE'
                      ? `Tầng 1: Khớp DB (${simResult.evaluation.matchedRuleCode})`
                      : simResult.evaluation.matchedTier === 'SMART_FALLBACK'
                        ? 'Tầng 2: Smart Fallback'
                        : 'Ô trống'}
                  </Badge>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center tabular-nums">
                  <div className="rounded bg-white border p-2">
                    <div className="text-[10px] text-slate-500">Đi làm</div>
                    <div className={cn('font-bold', simResult.evaluation.isWorking ? 'text-emerald-700' : 'text-slate-400')}>
                      {simResult.evaluation.isWorking ? 'CÓ' : 'KHÔNG'}
                    </div>
                  </div>
                  <div className="rounded bg-white border p-2">
                    <div className="text-[10px] text-slate-500">Hệ số công</div>
                    <div className="font-bold text-slate-900">{simResult.evaluation.workUnits}</div>
                  </div>
                  <div className="rounded bg-white border p-2">
                    <div className="text-[10px] text-slate-500">Suất ăn (Trưa / Tối)</div>
                    <div className="font-bold">
                      <span className={simResult.evaluation.hasLunch ? 'text-amber-600' : 'text-slate-300'}>
                        {simResult.evaluation.hasLunch ? 'Trưa' : '—'}
                      </span>
                      {' / '}
                      <span className={simResult.evaluation.hasDinner ? 'text-violet-600' : 'text-slate-300'}>
                        {simResult.evaluation.hasDinner ? 'Tối' : '—'}
                      </span>
                    </div>
                  </div>
                  <div className="rounded bg-white border p-2">
                    <div className="text-[10px] text-slate-500">Ô Chấm công</div>
                    <div className="font-mono font-bold text-sky-700">{simResult.timesheet.symbol}</div>
                  </div>
                  <div className="rounded bg-white border p-2">
                    <div className="text-[10px] text-slate-500">Giá trị CC (L/P/H)</div>
                    <div className="font-mono text-[11px] font-semibold">
                      {simResult.timesheet.workValue}/{simResult.timesheet.leaveValue}/{simResult.timesheet.holidayValue}
                    </div>
                  </div>
                  <div className="rounded bg-white border p-2">
                    <div className="text-[10px] text-slate-500">Cột Bảng phép</div>
                    <div className="font-mono font-bold text-green-700">
                      {simResult.evaluation.leaveLedgerBucket
                        ? `${simResult.evaluation.leaveLedgerBucket} (${simResult.evaluation.leaveLedgerWeight})`
                        : '—'}
                    </div>
                  </div>
                </div>
                {simResult.evaluation.mealAdjustedBy === 'EMPLOYEE_FLAG' && (
                  <div className="text-[11px] text-amber-800">
                    * Suất ăn đã được điều chỉnh bởi cờ miễn cơm của nhân viên {simResult.employee?.fullName}.
                  </div>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
