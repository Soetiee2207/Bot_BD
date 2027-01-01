import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { formatDdMmYyyy, getTodayVietnamDate } from '@/lib/date-vn';
import { fileToBase64 } from '@/lib/file-utils';
import { cn } from '@/lib/utils';
import { normalizeApiError } from '@/services/api.client';
import { weeklyMaintenanceService } from '@/services/weekly-maintenance.service';
import type {
  WeeklyMaintenanceCatalogItem,
  WeeklyMaintenanceState,
  WeeklyMaintenanceViewResponse,
} from '@/types/weekly-maintenance.types';

function addDaysIsoLocal(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function makeTempId(): string {
  return `wm-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const DRAFT_STORAGE_PREFIX = 'hrmb_wm_draft:';

const AI_PROGRESS_STEPS = [
  'Đang đọc báo cáo ngày trong tuần (T5 → T4)...',
  'Đang lọc từ khóa offline & gộp trùng các mục chưa khớp...',
  'Đang gửi các mục còn lại cho AI phân loại & gom nhóm...',
];

export function WeeklyMaintenanceTab() {
  const todayVn = useMemo(() => getTodayVietnamDate(), []);
  const [refDate, setRefDate] = useState<string>(todayVn);
  const [view, setView] = useState<WeeklyMaintenanceViewResponse | null>(null);
  const [draft, setDraft] = useState<WeeklyMaintenanceState | null>(null);
  const [dirty, setDirty] = useState(false);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [aiStepIdx, setAiStepIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [onlyActiveRows, setOnlyActiveRows] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => new Set());
  const [showAllUnmapped, setShowAllUnmapped] = useState(false);
  const [savedDraftAvailable, setSavedDraftAvailable] = useState<WeeklyMaintenanceState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const draftRef = useRef<WeeklyMaintenanceState | null>(null);
  const dirtyRef = useRef(false);
  const weekStartRef = useRef<string | null>(null);

  draftRef.current = draft;
  dirtyRef.current = dirty;
  weekStartRef.current = view?.weekRange.startDate ?? null;

  const fetchSeqRef = useRef(0);

  const fetchWeek = useCallback(async (targetDate: string, silent = false) => {
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
      setSavedDraftAvailable(null);
    }
    try {
      const res = await weeklyMaintenanceService.getView({ startDate: targetDate });
      if (seq !== fetchSeqRef.current) return;
      setView(res);
      setDraft(res.state);
      setDirty(false);
      if (!silent) {
        try {
          const raw = sessionStorage.getItem(`${DRAFT_STORAGE_PREFIX}${res.weekRange.startDate}`);
          if (raw) {
            setSavedDraftAvailable(JSON.parse(raw) as WeeklyMaintenanceState);
          }
        } catch {
          // ignore invalid draft cache
        }
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) {
        setErrorMessage(normalizeApiError(err).message);
        setView(null);
        setDraft(null);
      }
    } finally {
      if (!silent && seq === fetchSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchWeek(refDate);
  }, [fetchWeek, refDate]);

  useRealtimeRefresh(
    ['work_reports'],
    () => fetchWeek(refDate, true),
    { paused: dirty || saving || generating || uploading },
  );

  // Warn before closing tab with unsaved changes
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  // Snapshot draft to sessionStorage when session expires mid-edit
  useEffect(() => {
    const onExpired = () => {
      if (dirtyRef.current && draftRef.current && weekStartRef.current) {
        try {
          sessionStorage.setItem(
            `${DRAFT_STORAGE_PREFIX}${weekStartRef.current}`,
            JSON.stringify(draftRef.current),
          );
        } catch {
          // ignore quota errors
        }
      }
    };
    window.addEventListener('hrmb:session-expired', onExpired);
    return () => window.removeEventListener('hrmb:session-expired', onExpired);
  }, []);

  // Step-by-step status text while AI generation is running
  useEffect(() => {
    if (!generating) {
      setAiStepIdx(0);
      return;
    }
    const t1 = window.setTimeout(() => setAiStepIdx(1), 1500);
    const t2 = window.setTimeout(() => setAiStepIdx(2), 4000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [generating]);

  const handleShiftWeek = (deltaWeeks: number) => {
    if (dirty && !window.confirm('Bạn có thay đổi chưa lưu. Vẫn chuyển sang tuần khác?')) {
      return;
    }
    const base = view?.weekRange.startDate ?? refDate;
    setRefDate(addDaysIsoLocal(base, deltaWeeks * 7));
  };

  const restoreSavedDraft = () => {
    if (!savedDraftAvailable) return;
    setDraft(savedDraftAvailable);
    setDirty(true);
    setSavedDraftAvailable(null);
    if (view) sessionStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${view.weekRange.startDate}`);
    toast.success('Đã khôi phục bản nháp chưa lưu.');
  };

  const discardSavedDraft = () => {
    setSavedDraftAvailable(null);
    if (view) sessionStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${view.weekRange.startDate}`);
  };

  const assignUnmappedToRoutine = (unmappedIdx: number, rowId: string) => {
    if (!view || !rowId) return;
    const u = draft?.unmappedEntries[unmappedIdx];
    if (!u) return;
    const dayIdx = view.weekRange.days.findIndex((d) => d.date === u.reportDate);
    const dm = `${u.reportDate.slice(8, 10)}/${u.reportDate.slice(5, 7)}`;
    const snippet = `${dm}: ${u.content}`;
    setDraft((prev) => {
      if (!prev) return prev;
      const cur = prev.routineMarks[rowId] ?? { days: [0, 0, 0, 0, 0, 0, 0] as Array<0 | 1>, note: '' };
      const nextDays = [...cur.days] as Array<0 | 1>;
      if (dayIdx >= 0) nextDays[dayIdx] = 1;
      const nextNote = cur.note.includes(snippet)
        ? cur.note
        : cur.note
          ? `${cur.note}; ${snippet}`
          : snippet;
      return {
        ...prev,
        routineMarks: {
          ...prev.routineMarks,
          [rowId]: { ...cur, days: nextDays, note: nextNote },
        },
        unmappedEntries: prev.unmappedEntries.filter((_, i) => i !== unmappedIdx),
      };
    });
    setDirty(true);
    const targetItem = view.catalog.routineItems.find((i) => i.rowId === rowId);
    toast.success(`Đã gán vào "${targetItem?.taskName ?? rowId}".`);
  };

  const toggleSectionCollapse = (sectionName: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionName)) next.delete(sectionName);
      else next.add(sectionName);
      return next;
    });
  };

  const handleUploadTemplate = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      toast.error('Vui lòng chọn file Excel định dạng .xlsx.');
      return;
    }
    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const summary = await weeklyMaintenanceService.uploadTemplate({
        fileName: file.name,
        contentBase64,
      });
      toast.success(
        `Đã tải mẫu "${summary.originalFileName}" (${summary.routineCount} tác nghiệp thường quy, ${summary.fiveSCount} mục 5S).`,
      );
      await fetchWeek(refDate);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setUploading(false);
    }
  };

  const handleGenerate = async (mode: 'AUTO' | 'RULE') => {
    if (generating || !view) return;
    setGenerating(true);
    try {
      const res = await weeklyMaintenanceService.generate({
        startDate: view.weekRange.startDate,
        mode,
      });
      setView(res.view);
      setDraft(res.view.state);
      setDirty(false);
      if (res.mode === 'AI_OPENROUTER') {
        toast.success(`Đã tổng hợp tuần bằng AI (${res.modelUsed}).`);
      } else if (res.fallbackReason) {
        toast.info(res.fallbackReason);
      } else {
        toast.success('Đã tổng hợp tuần theo từ khóa từ báo cáo ngày.');
      }
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setGenerating(false);
    }
  };

  const handleSave = async () => {
    if (saving || !view || !draft) return;
    setSaving(true);
    try {
      const updated = await weeklyMaintenanceService.saveState({
        startDate: view.weekRange.startDate,
        state: draft,
      });
      setView(updated);
      setDraft(updated.state);
      setDirty(false);
      sessionStorage.removeItem(`${DRAFT_STORAGE_PREFIX}${view.weekRange.startDate}`);
      toast.success('Đã lưu Báo cáo tuần.');
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    if (exporting || !view) return;
    setExporting(true);
    try {
      if (dirty && draft) {
        await weeklyMaintenanceService.saveState({
          startDate: view.weekRange.startDate,
          state: draft,
        });
        setDirty(false);
      }
      await weeklyMaintenanceService.downloadExcel({ startDate: view.weekRange.startDate });
      toast.success(`Đã xuất file Excel ${view.weekRange.sheetName}.`);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setExporting(false);
    }
  };

  const toggleMark = (
    bucket: 'routineMarks' | 'fiveSMarks',
    rowId: string,
    dayIdx: number,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const cur = prev[bucket][rowId] ?? { days: [0, 0, 0, 0, 0, 0, 0], note: '' };
      const nextDays = [...cur.days] as Array<0 | 1>;
      nextDays[dayIdx] = nextDays[dayIdx] === 1 ? 0 : 1;
      return {
        ...prev,
        [bucket]: {
          ...prev[bucket],
          [rowId]: { ...cur, days: nextDays },
        },
      };
    });
    setDirty(true);
  };

  const updateNote = (bucket: 'routineMarks' | 'fiveSMarks', rowId: string, note: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const cur = prev[bucket][rowId] ?? { days: [0, 0, 0, 0, 0, 0, 0], note: '' };
      return {
        ...prev,
        [bucket]: {
          ...prev[bucket],
          [rowId]: { ...cur, note },
        },
      };
    });
    setDirty(true);
  };

  const addExtraTask = (initialName = '', initialNote = '', initialDays?: Array<0 | 1>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        extraTasks: [
          ...prev.extraTasks,
          {
            id: makeTempId(),
            taskName: initialName || 'Công việc phát sinh mới',
            days: initialDays ?? [0, 0, 0, 0, 0, 0, 0],
            assignee: view?.catalog.extraSection.defaultAssignee ?? '',
            note: initialNote,
          },
        ],
      };
    });
    setDirty(true);
  };

  const toggleExtraDay = (id: string, dayIdx: number) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        extraTasks: prev.extraTasks.map((t) => {
          if (t.id !== id) return t;
          const nextDays = [...t.days] as Array<0 | 1>;
          nextDays[dayIdx] = nextDays[dayIdx] === 1 ? 0 : 1;
          return { ...t, days: nextDays };
        }),
      };
    });
    setDirty(true);
  };

  const updateExtraField = (
    id: string,
    field: 'taskName' | 'assignee' | 'note',
    val: string,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        extraTasks: prev.extraTasks.map((t) => (t.id === id ? { ...t, [field]: val } : t)),
      };
    });
    setDirty(true);
  };

  const removeExtraTask = (id: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, extraTasks: prev.extraTasks.filter((t) => t.id !== id) };
    });
    setDirty(true);
  };

  const addNoteRow = (bucket: 'machineIssues' | 'trainings') => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [bucket]: [...prev[bucket], { id: makeTempId(), content: '', note: '' }],
      };
    });
    setDirty(true);
  };

  const updateNoteRow = (
    bucket: 'machineIssues' | 'trainings',
    id: string,
    field: 'content' | 'note',
    val: string,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        [bucket]: prev[bucket].map((r) => (r.id === id ? { ...r, [field]: val } : r)),
      };
    });
    setDirty(true);
  };

  const removeNoteRow = (bucket: 'machineIssues' | 'trainings', id: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return { ...prev, [bucket]: prev[bucket].filter((r) => r.id !== id) };
    });
    setDirty(true);
  };

  const groupedRoutine = useMemo(() => {
    if (!view || !draft) return [];
    const q = searchQuery.trim().toLowerCase();
    const groups = new Map<string, { assignee: string; items: WeeklyMaintenanceCatalogItem[] }>();
    for (const item of view.catalog.routineItems) {
      const mark = draft.routineMarks[item.rowId];
      const count = mark ? mark.days.reduce<number>((acc, v) => acc + v, 0) : 0;
      if (onlyActiveRows && count === 0 && !(mark?.note ?? '').trim()) continue;
      if (
        q &&
        !item.taskName.toLowerCase().includes(q) &&
        !item.sectionName.toLowerCase().includes(q) &&
        !(mark?.note ?? '').toLowerCase().includes(q)
      ) {
        continue;
      }
      const existing = groups.get(item.sectionName);
      if (existing) {
        existing.items.push(item);
      } else {
        groups.set(item.sectionName, { assignee: item.defaultAssignee, items: [item] });
      }
    }
    return [...groups.entries()];
  }, [view, draft, onlyActiveRows, searchQuery]);

  if (loading && !view) {
    return (
      <div className="rounded-lg border bg-background p-4">
        <LoadingState rows={8} />
      </div>
    );
  }

  if (!loading && errorMessage) {
    return (
      <div className="rounded-lg border bg-background p-4">
        <ErrorState
          title="Không thể tải Báo cáo tuần"
          message={errorMessage}
          onRetry={() => void fetchWeek(refDate)}
        />
      </div>
    );
  }

  if (!view || !draft) return null;

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx"
        className="hidden"
        onChange={(e) => void handleUploadTemplate(e)}
      />

      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-lg border bg-background p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-md border bg-background">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-r-none"
                onClick={() => handleShiftWeek(-1)}
                aria-label="Tuần trước"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <span className="px-3 text-xs font-semibold">
                {view.weekRange.sheetName}
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 rounded-l-none border-l"
                onClick={() => handleShiftWeek(1)}
                aria-label="Tuần sau"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <Badge variant="outline" className="text-[11px] font-normal">
              Chu kỳ T5 → T4 ({formatDdMmYyyy(view.weekRange.startDate)} –{' '}
              {formatDdMmYyyy(view.weekRange.endDate)})
            </Badge>

            <Badge
              variant="outline"
              className={cn(
                'text-[11px]',
                view.aiConfig.enabled
                  ? 'border-violet-300 bg-violet-50 text-violet-800'
                  : 'border-slate-300 bg-slate-50 text-slate-700',
              )}
            >
              {view.aiConfig.enabled
                ? `AI: ${view.aiConfig.model}`
                : 'Chế độ từ khóa offline (chưa gắn AI_API_KEY)'}
            </Badge>

            <Badge variant="secondary" className="text-[11px]">
              {view.dailyEntries.length} dòng báo cáo ngày trong tuần
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Tải mẫu BC Tuần.xlsx
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={generating || view.dailyEntries.length === 0}
              onClick={() => void handleGenerate('AUTO')}
            >
              {generating ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-violet-600" />
              )}
              {view.aiConfig.enabled ? 'AI Tổng hợp tuần' : 'Tổng hợp theo từ khóa'}
            </Button>

            <Button
              variant="outline"
              size="sm"
              disabled={saving || !dirty}
              onClick={() => void handleSave()}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {dirty ? 'Lưu thay đổi' : 'Đã lưu'}
            </Button>

            <Button size="sm" disabled={exporting} onClick={() => void handleExport()}>
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Xuất Excel BC Tuần
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Lọc tác nghiệp hoặc ghi chú..."
                className="h-8 w-56 pl-8 pr-7 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label="Xóa tìm kiếm"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <label className="flex cursor-pointer items-center gap-1.5 text-muted-foreground select-none">
              <input
                type="checkbox"
                checked={onlyActiveRows}
                onChange={(e) => setOnlyActiveRows(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300"
              />
              Chỉ hiện tác nghiệp có đánh dấu / ghi chú
            </label>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px]"
                onClick={() => setCollapsedSections(new Set())}
              >
                Mở tất cả
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[11px]"
                onClick={() => setCollapsedSections(new Set(groupedRoutine.map(([name]) => name)))}
              >
                Thu gọn
              </Button>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            {dirty && (
              <Badge variant="outline" className="border-amber-300 bg-amber-50 text-amber-800 text-[10px]">
                Có thay đổi chưa lưu
              </Badge>
            )}
            {view.generatedModel && (
              <Badge variant="outline" className="border-emerald-300 bg-emerald-50 text-emerald-800 text-[10px]">
                Đã tổng hợp bởi: {view.generatedModel}
              </Badge>
            )}
            {view.template ? (
              <span className="inline-flex items-center gap-1">
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                Mẫu: <strong className="text-foreground">{view.template.originalFileName}</strong>
              </span>
            ) : (
              <span className="text-amber-600">
                Đang dùng danh mục chuẩn mặc định (có thể tải file BC Tuần.xlsx để giữ nguyên 100% mẫu)
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Restore draft banner after session timeout */}
      {savedDraftAvailable && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <span>Phát hiện bản nháp chưa lưu trước khi hết phiên đăng nhập. Bạn có muốn khôi phục?</span>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" className="h-7 bg-white text-xs" onClick={restoreSavedDraft}>
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              Khôi phục bản nháp
            </Button>
            <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={discardSavedDraft}>
              Bỏ qua
            </Button>
          </div>
        </div>
      )}

      {/* AI Progress Status Bar */}
      {generating && (
        <div className="flex items-center gap-3 rounded-lg border border-violet-200 bg-violet-50/80 px-4 py-3 text-xs text-violet-900">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-violet-600" />
          <div className="flex-1">
            <div className="font-semibold">{AI_PROGRESS_STEPS[aiStepIdx]}</div>
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-violet-200/70">
              <div
                className="h-full rounded-full bg-violet-600 transition-all duration-700"
                style={{ width: aiStepIdx === 0 ? '25%' : aiStepIdx === 1 ? '55%' : '85%' }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Unmapped daily entries helper panel */}
      {draft.unmappedEntries.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/40">
          <CardHeader className="py-2.5 px-4 flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-xs font-semibold text-amber-900">
              Các dòng báo cáo ngày chưa tự ghép ({draft.unmappedEntries.length}) — chọn tác nghiệp hoặc đưa sang Mục A
            </CardTitle>
            {draft.unmappedEntries.length > 10 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] text-amber-900"
                onClick={() => setShowAllUnmapped((v) => !v)}
              >
                {showAllUnmapped ? 'Thu gọn' : `Xem tất cả (${draft.unmappedEntries.length})`}
              </Button>
            )}
          </CardHeader>
          <CardContent className="px-4 pb-3 space-y-1.5 text-xs">
            {(showAllUnmapped ? draft.unmappedEntries : draft.unmappedEntries.slice(0, 10)).map((u, idx) => (
              <div
                key={`${u.reportDate}-${idx}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded border bg-white px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-mono text-[11px] text-muted-foreground mr-2">
                    {u.reportDate.slice(8, 10)}/{u.reportDate.slice(5, 7)}
                  </span>
                  <span className="font-medium">{u.content}</span>
                  {u.completionPct && (
                    <Badge variant="outline" className="ml-2 text-[10px]">
                      {u.completionPct}
                    </Badge>
                  )}
                  {u.reason && (
                    <span className="ml-2 text-[10px] text-muted-foreground">({u.reason})</span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <select
                    defaultValue=""
                    aria-label="Gán vào tác nghiệp thường quy"
                    onChange={(e) => {
                      const val = e.target.value;
                      e.target.value = '';
                      if (val) assignUnmappedToRoutine(idx, val);
                    }}
                    className="h-7 max-w-[210px] rounded-md border border-slate-300 bg-white px-2 text-[11px] focus:outline-none focus:ring-1 focus:ring-primary"
                  >
                    <option value="">Gán vào mục thường quy...</option>
                    {view.catalog.routineItems.map((item) => (
                      <option key={item.rowId} value={item.rowId}>
                        {item.sectionName} — {item.taskName}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 px-2 text-[11px]"
                    onClick={() => {
                      const dayIdx = view.weekRange.days.findIndex((d) => d.date === u.reportDate);
                      const days: Array<0 | 1> = [0, 0, 0, 0, 0, 0, 0];
                      if (dayIdx >= 0) days[dayIdx] = 1;
                      addExtraTask(
                        u.content,
                        `${u.reportDate.slice(8, 10)}/${u.reportDate.slice(5, 7)}: ${u.content}`,
                        days,
                      );
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              unmappedEntries: prev.unmappedEntries.filter((_, i) => i !== idx),
                            }
                          : prev,
                      );
                    }}
                  >
                    <Plus className="h-3 w-3 mr-1" />
                    Mục A
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Main Weekly Matrix Table */}
      <div className="overflow-hidden rounded-lg border bg-background shadow-sm">
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-max min-w-full border-collapse text-[11px] text-slate-900">
            <thead className="sticky top-0 z-20">
              <tr className="bg-slate-100 font-bold">
                <th rowSpan={2} className="sticky left-0 z-30 w-10 border-b border-r border-slate-300 bg-slate-100 px-1.5 py-2 text-center">
                  STT
                </th>
                <th rowSpan={2} className="sticky left-10 z-30 min-w-[260px] border-b border-r border-slate-300 bg-slate-100 px-2 py-2 text-left shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">
                  CÁC TÁC NGHIỆP CHÍNH
                </th>
                {view.weekRange.days.map((d) => (
                  <th
                    key={d.date}
                    className="w-14 border-b border-r border-slate-300 bg-sky-50 px-1 py-1 text-center"
                  >
                    {String(d.day).padStart(2, '0')}/{String(d.month).padStart(2, '0')}
                  </th>
                ))}
                <th rowSpan={2} className="w-14 border-b border-r border-slate-300 bg-blue-50 px-1 py-1 text-center">
                  T.hiện
                </th>
                <th rowSpan={2} className="w-24 border-b border-r border-slate-300 bg-blue-50 px-1 py-1 text-center">
                  Kết quả
                </th>
                <th rowSpan={2} className="w-12 border-b border-r border-slate-300 bg-blue-50 px-1 py-1 text-center">
                  %
                </th>
                <th rowSpan={2} className="w-28 border-b border-r border-slate-300 bg-blue-50 px-1 py-1 text-center">
                  Phụ trách
                </th>
                <th rowSpan={2} className="min-w-[280px] border-b border-slate-300 bg-orange-50 px-2 py-1 text-left">
                  Ghi chú
                </th>
              </tr>
              <tr className="bg-blue-50/70 font-semibold text-slate-700">
                {view.weekRange.days.map((d) => (
                  <th
                    key={`wd-${d.date}`}
                    className={cn(
                      'border-b border-r border-slate-300 px-1 py-1 text-center text-[10px]',
                      d.weekdayLabel === 'CN' && 'bg-rose-50 text-rose-700',
                    )}
                  >
                    {d.weekdayLabel}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {/* Section A: Extra tasks */}
              <tr className="bg-amber-100/80 font-bold">
                <td className="border-b border-r border-slate-300 px-1.5 py-1.5 text-center">A</td>
                <td colSpan={12} className="border-b border-slate-300 px-2 py-1.5">
                  <div className="flex items-center justify-between">
                    <span>VIỆC NGOÀI THƯỜNG QUY</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px] bg-white"
                      onClick={() => addExtraTask()}
                    >
                      <Plus className="h-3 w-3 mr-1" />
                      Thêm việc ngoài thường quy
                    </Button>
                  </div>
                </td>
              </tr>
              {draft.extraTasks.map((task, idx) => {
                const xCount = task.days.reduce<number>((a, b) => a + b, 0);
                return (
                  <tr key={task.id} className="hover:bg-slate-50/60">
                    <td className="border-b border-r border-slate-200 px-1.5 py-1 text-center">
                      <div className="flex items-center justify-center gap-1">
                        <span>{idx + 1}</span>
                        <button
                          type="button"
                          onClick={() => removeExtraTask(task.id)}
                          className="text-slate-400 hover:text-red-600"
                          title="Xóa dòng"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </td>
                    <td className="border-b border-r border-slate-200 px-1.5 py-1">
                      <Input
                        value={task.taskName}
                        onChange={(e) => updateExtraField(task.id, 'taskName', e.target.value)}
                        className="h-7 text-xs"
                      />
                    </td>
                    {task.days.map((val, dIdx) => (
                      <td
                        key={`${task.id}-d-${dIdx}`}
                        onClick={() => toggleExtraDay(task.id, dIdx)}
                        className={cn(
                          'cursor-pointer border-b border-r border-slate-200 px-1 py-1 text-center font-bold select-none',
                          val === 1
                            ? 'bg-[#92D050] text-red-600'
                            : 'bg-white text-red-500/60 hover:bg-slate-100',
                        )}
                      >
                        {val === 1 ? 'X' : '0'}
                      </td>
                    ))}
                    <td className="border-b border-r border-slate-200 px-1 py-1 text-center tabular-nums">
                      {xCount > 0 ? xCount : '-'}
                    </td>
                    <td className="border-b border-r border-slate-200 px-1 py-1 text-center">
                      <span className={xCount > 0 ? 'font-medium text-blue-700' : 'text-slate-500'}>
                        {xCount > 0 ? 'Hoàn Thành' : 'Chưa thực hiện'}
                      </span>
                    </td>
                    <td className="border-b border-r border-slate-200 px-1 py-1 text-center tabular-nums">
                      {xCount > 0 ? '100%' : '0%'}
                    </td>
                    <td className="border-b border-r border-slate-200 px-1 py-1">
                      <Input
                        value={task.assignee}
                        onChange={(e) => updateExtraField(task.id, 'assignee', e.target.value)}
                        className="h-7 text-xs"
                        placeholder="Phụ trách..."
                      />
                    </td>
                    <td className="border-b border-slate-200 px-1 py-1">
                      <Input
                        value={task.note}
                        onChange={(e) => updateExtraField(task.id, 'note', e.target.value)}
                        className="h-7 text-xs"
                        placeholder="Ghi chú theo ngày..."
                      />
                    </td>
                  </tr>
                );
              })}

              {/* Section B: Routine groups */}
              <tr className="bg-[#92D050] font-bold">
                <td className="border-b border-r border-slate-300 px-1.5 py-1.5 text-center">B</td>
                <td colSpan={12} className="border-b border-slate-300 px-2 py-1.5">
                  VIỆC THƯỜNG QUY
                </td>
              </tr>

              {groupedRoutine.map(([sectionName, group]) => {
                const isCollapsed = collapsedSections.has(sectionName);
                const activeInGroup = group.items.filter((item) => {
                  const m = draft.routineMarks[item.rowId];
                  return m ? m.days.some((v) => v === 1) : false;
                }).length;
                return (
                <Fragment key={`grp-${sectionName}`}>
                  <tr
                    className="cursor-pointer bg-amber-200/80 font-bold hover:bg-amber-200"
                    onClick={() => toggleSectionCollapse(sectionName)}
                  >
                    <td className="sticky left-0 z-10 border-b border-r border-slate-300 bg-amber-200/95 px-1.5 py-1 text-center">
                      <ChevronDown
                        className={cn(
                          'mx-auto h-3.5 w-3.5 transition-transform',
                          isCollapsed && '-rotate-90',
                        )}
                      />
                    </td>
                    <td colSpan={10} className="border-b border-r border-slate-300 px-2 py-1">
                      <span>{sectionName}</span>
                      <span className="ml-2 font-normal text-[10px] text-slate-700">
                        ({activeInGroup}/{group.items.length} mục đã đánh dấu)
                      </span>
                    </td>
                    <td className="border-b border-r border-slate-300 px-1.5 py-1 text-center text-red-700">
                      {group.assignee}
                    </td>
                    <td className="border-b border-slate-300 px-1.5 py-1" />
                  </tr>
                  {!isCollapsed && group.items.map((item) => {
                    const mark = draft.routineMarks[item.rowId] ?? {
                      days: [0, 0, 0, 0, 0, 0, 0] as Array<0 | 1>,
                      note: '',
                    };
                    const xCount = mark.days.reduce<number>((a, b) => a + b, 0);
                    return (
                      <tr key={item.rowId} className="group hover:bg-slate-50">
                        <td className="sticky left-0 z-10 border-b border-r border-slate-200 bg-white px-1.5 py-1 text-center text-slate-600 group-hover:bg-slate-50">
                          {item.stt}
                        </td>
                        <td className="sticky left-10 z-10 border-b border-r border-slate-200 bg-white px-2 py-1 font-medium shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] group-hover:bg-slate-50">
                          {item.taskName}
                        </td>
                        {mark.days.map((val, dIdx) => (
                          <td
                            key={`${item.rowId}-d-${dIdx}`}
                            onClick={() => toggleMark('routineMarks', item.rowId, dIdx)}
                            className={cn(
                              'cursor-pointer border-b border-r border-slate-200 px-1 py-1 text-center font-bold select-none',
                              val === 1
                                ? 'bg-[#92D050] text-red-600'
                                : 'bg-white text-red-500/50 hover:bg-slate-100',
                            )}
                          >
                            {val === 1 ? 'X' : '0'}
                          </td>
                        ))}
                        <td className="border-b border-r border-slate-200 px-1 py-1 text-center tabular-nums">
                          {xCount > 0 ? xCount : '-'}
                        </td>
                        <td className="border-b border-r border-slate-200 px-1 py-1 text-center">
                          <span className={xCount > 0 ? 'font-medium text-blue-700' : 'text-slate-400'}>
                            {xCount > 0 ? item.resultWhenDone : 'Chưa thực hiện'}
                          </span>
                        </td>
                        <td className="border-b border-r border-slate-200 px-1 py-1 text-center tabular-nums">
                          {xCount > 0 ? '100%' : '0%'}
                        </td>
                        <td className="border-b border-r border-slate-200 px-1.5 py-1 text-center text-slate-600">
                          {mark.assignee || ''}
                        </td>
                        <td className="border-b border-slate-200 px-1 py-1">
                          <Input
                            value={mark.note}
                            onChange={(e) => updateNote('routineMarks', item.rowId, e.target.value)}
                            className="h-7 text-xs"
                            placeholder="Ghi chú..."
                          />
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
                );
              })}

              {/* Section V: 5S */}
              <tr className="bg-amber-100/80 font-bold">
                <td className="border-b border-r border-slate-300 px-1.5 py-1.5 text-center">V</td>
                <td colSpan={12} className="border-b border-slate-300 px-2 py-1.5">
                  THỰC HIỆN 5S
                </td>
              </tr>
              {view.catalog.fiveSItems.map((item) => {
                const mark = draft.fiveSMarks[item.rowId] ?? {
                  days: [0, 0, 0, 0, 0, 0, 0] as Array<0 | 1>,
                  note: '',
                  assignee: item.defaultAssignee,
                };
                const xCount = mark.days.reduce<number>((a, b) => a + b, 0);
                return (
                  <tr key={item.rowId} className="hover:bg-slate-50/70">
                    <td className="border-b border-r border-slate-200 px-1.5 py-1 text-center text-slate-600">
                      {item.stt}
                    </td>
                    <td className="border-b border-r border-slate-200 px-2 py-1 font-medium">
                      {item.taskName}
                    </td>
                    {mark.days.map((val, dIdx) => (
                      <td
                        key={`${item.rowId}-d-${dIdx}`}
                        onClick={() => toggleMark('fiveSMarks', item.rowId, dIdx)}
                        className={cn(
                          'cursor-pointer border-b border-r border-slate-200 px-1 py-1 text-center font-bold select-none',
                          val === 1
                            ? 'bg-[#92D050] text-red-600'
                            : 'bg-white text-red-500/50 hover:bg-slate-100',
                        )}
                      >
                        {val === 1 ? 'X' : '0'}
                      </td>
                    ))}
                    <td className="border-b border-r border-slate-200 px-1 py-1 text-center tabular-nums">
                      {xCount > 0 ? xCount : '-'}
                    </td>
                    <td className="border-b border-r border-slate-200 px-1 py-1 text-center">
                      <span className={xCount > 0 ? 'font-medium text-blue-700' : 'text-slate-400'}>
                        {xCount > 0 ? item.resultWhenDone : 'Chưa thực hiện'}
                      </span>
                    </td>
                    <td className="border-b border-r border-slate-200 px-1 py-1 text-center tabular-nums">
                      {xCount > 0 ? '100%' : '0%'}
                    </td>
                    <td className="border-b border-r border-slate-200 px-1.5 py-1 text-center text-slate-700">
                      {mark.assignee || item.defaultAssignee}
                    </td>
                    <td className="border-b border-slate-200 px-1 py-1">
                      <Input
                        value={mark.note}
                        onChange={(e) => updateNote('fiveSMarks', item.rowId, e.target.value)}
                        className="h-7 text-xs"
                        placeholder="Ghi chú..."
                      />
                    </td>
                  </tr>
                );
              })}

              {/* Section VI: Machine Issues */}
              <tr className="bg-amber-100/80 font-bold">
                <td className="border-b border-r border-slate-300 px-1.5 py-1.5 text-center">VI</td>
                <td colSpan={12} className="border-b border-slate-300 px-2 py-1.5">
                  <div className="flex items-center justify-between">
                    <span>VƯỚNG MẮC, SỰ CỐ MÁY</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px] bg-white"
                      onClick={() => addNoteRow('machineIssues')}
                    >
                      <Plus className="h-3 w-3 mr-1" />
                      Thêm sự cố
                    </Button>
                  </div>
                </td>
              </tr>
              {draft.machineIssues.map((row, idx) => (
                <tr key={row.id}>
                  <td className="border-b border-r border-slate-200 px-1.5 py-1 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <span>{idx + 1}</span>
                      <button
                        type="button"
                        onClick={() => removeNoteRow('machineIssues', row.id)}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                  <td colSpan={11} className="border-b border-r border-slate-200 px-1.5 py-1">
                    <Input
                      value={row.content}
                      onChange={(e) => updateNoteRow('machineIssues', row.id, 'content', e.target.value)}
                      className="h-7 text-xs"
                      placeholder="Mô tả vướng mắc / sự cố máy..."
                    />
                  </td>
                  <td className="border-b border-slate-200 px-1 py-1">
                    <Input
                      value={row.note ?? ''}
                      onChange={(e) => updateNoteRow('machineIssues', row.id, 'note', e.target.value)}
                      className="h-7 text-xs"
                      placeholder="Ghi chú..."
                    />
                  </td>
                </tr>
              ))}

              {/* Training */}
              <tr className="bg-amber-200/80 font-bold">
                <td className="border-b border-r border-slate-300 px-1.5 py-1.5 text-center">VI</td>
                <td colSpan={12} className="border-b border-slate-300 px-2 py-1.5">
                  <div className="flex items-center justify-between">
                    <span>ĐÀO TẠO</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-6 px-2 text-[11px] bg-white"
                      onClick={() => addNoteRow('trainings')}
                    >
                      <Plus className="h-3 w-3 mr-1" />
                      Thêm đào tạo
                    </Button>
                  </div>
                </td>
              </tr>
              {draft.trainings.map((row, idx) => (
                <tr key={row.id}>
                  <td className="border-b border-r border-slate-200 px-1.5 py-1 text-center">
                    <div className="flex items-center justify-center gap-1">
                      <span>{idx + 1}</span>
                      <button
                        type="button"
                        onClick={() => removeNoteRow('trainings', row.id)}
                        className="text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </td>
                  <td colSpan={11} className="border-b border-r border-slate-200 px-1.5 py-1">
                    <Input
                      value={row.content}
                      onChange={(e) => updateNoteRow('trainings', row.id, 'content', e.target.value)}
                      className="h-7 text-xs"
                      placeholder="Nội dung đào tạo..."
                    />
                  </td>
                  <td className="border-b border-slate-200 px-1 py-1">
                    <Input
                      value={row.note ?? ''}
                      onChange={(e) => updateNoteRow('trainings', row.id, 'note', e.target.value)}
                      className="h-7 text-xs"
                      placeholder="Ghi chú..."
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
