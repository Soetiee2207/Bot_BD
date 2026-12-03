import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ClipboardList,
  Download,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  Trash2,
  Upload,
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  DailyPlanSpreadsheet,
  DailyReportSpreadsheet,
} from '@/components/work-reports/WorkReportSpreadsheets';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { getTodayVietnamDate } from '@/lib/date-vn';
import { downloadBlob as triggerBlobDownload, fileToBase64 } from '@/lib/file-utils';
import { normalizeApiError } from '@/services/api.client';
import { workReportService } from '@/services/work-report.service';
import {
  WORK_REPORT_TEAM_LABELS,
  type DailyWorkPlanItem,
  type DailyWorkReportEntry,
  type DailyWorkViewResponse,
  type WorkReportEntryType,
  type WorkReportTeamKey,
  type WorkReportTemplateKind,
} from '@/types/work-report.types';

const TEAM_KEYS: WorkReportTeamKey[] = ['TO_MAY', 'TO_CANH_QUAN', 'TO_BVTV', 'TO_PHUN_TUOI'];

export function WorkReportsPage() {
  const todayVn = useMemo(() => getTodayVietnamDate(), []);
  const [selectedDate, setSelectedDate] = useState(todayVn);
  const [activeTab, setActiveTab] = useState<'report' | 'plan' | 'templates'>('report');
  const [data, setData] = useState<DailyWorkViewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<WorkReportTemplateKind | null>(null);
  const [uploadingKind, setUploadingKind] = useState<WorkReportTemplateKind | null>(null);

  const reportFileRef = useRef<HTMLInputElement | null>(null);
  const planFileRef = useRef<HTMLInputElement | null>(null);

  // Entry dialog state
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<DailyWorkReportEntry | null>(null);
  const [entryTeam, setEntryTeam] = useState<WorkReportTeamKey>('TO_MAY');
  const [entryType, setEntryType] = useState<WorkReportEntryType>('DONE');
  const [entryContent, setEntryContent] = useState('');
  const [entryNote, setEntryNote] = useState('');
  const [entryPct, setEntryPct] = useState('100%');
  const [entrySaving, setEntrySaving] = useState(false);

  // Plan item dialog state
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<DailyWorkPlanItem | null>(null);
  const [planTeam, setPlanTeam] = useState<WorkReportTeamKey>('TO_MAY');
  const [planEmpName, setPlanEmpName] = useState('');
  const [planShift, setPlanShift] = useState('4h30–9h30 và 14h30–17h30');
  const [planTask1, setPlanTask1] = useState('');
  const [planTask2, setPlanTask2] = useState('');
  const [planTask3, setPlanTask3] = useState('');
  const [planNote, setPlanNote] = useState('');
  const [planSaving, setPlanSaving] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await workReportService.getDaily(selectedDate);
      if (!res.nextDayPlan && res.nextDate) {
        const nextRes = await workReportService.getDaily(res.nextDate);
        res.nextDayPlan = {
          date: nextRes.date,
          report: nextRes.report,
          planItems: nextRes.planItems ?? [],
          approvedLeaves: nextRes.approvedLeaves ?? [],
          layout: nextRes.nextDayPlan?.layout,
        };
        res.nextDateHeadcounts = res.nextDateHeadcounts ?? nextRes.headcounts;
      }
      setData(res);
    } catch (err) {
      setErrorMessage(normalizeApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [selectedDate]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const handleDownload = async (kind: WorkReportTemplateKind) => {
    setDownloading(kind);
    const targetDate = kind === 'DAILY_PLAN' ? (data?.nextDate ?? selectedDate) : selectedDate;
    try {
      const blob = await workReportService.downloadExcel(targetDate, kind);
      const fileName =
        kind === 'DAILY_REPORT'
          ? `BC_cong_viec_ngay_${targetDate}.xlsx`
          : `KeHoach_cong_viec_ngay_${targetDate}.xlsx`;
      triggerBlobDownload(blob, fileName);
      toast.success('Đã xuất và tải xuống file Excel bản copy.');
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setDownloading(null);
    }
  };

  const handleUploadTemplate = async (
    kind: WorkReportTemplateKind,
    e: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingKind(kind);
    try {
      const contentBase64 = await fileToBase64(file);
      await workReportService.uploadTemplate({
        templateKind: kind,
        fileName: file.name,
        contentBase64,
      });
      toast.success(
        kind === 'DAILY_REPORT'
          ? 'Đã tải lên file mẫu gốc Báo cáo công việc ngày.'
          : 'Đã tải lên file mẫu gốc Kế hoạch công việc ngày.',
      );
      await fetchData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setUploadingKind(null);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await workReportService.deleteTemplate(id);
      toast.success('Đã xóa file mẫu cũ.');
      await fetchData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const openCreateEntry = (teamKey: WorkReportTeamKey, type: WorkReportEntryType) => {
    setEditingEntry(null);
    setEntryTeam(teamKey);
    setEntryType(type);
    setEntryContent('');
    setEntryNote('');
    setEntryPct(type === 'DONE' ? '100%' : '');
    setEntryModalOpen(true);
  };

  const openEditEntry = (entry: DailyWorkReportEntry) => {
    setEditingEntry(entry);
    setEntryTeam(entry.teamKey);
    setEntryType(entry.entryType);
    setEntryContent(entry.content);
    setEntryNote(entry.adjustmentNote ?? '');
    setEntryPct(entry.completionPct ?? '');
    setEntryModalOpen(true);
  };

  const handleSaveEntry = async (e: FormEvent) => {
    e.preventDefault();
    if (!entryContent.trim()) {
      toast.error('Vui lòng nhập nội dung công việc.');
      return;
    }
    setEntrySaving(true);
    try {
      if (editingEntry) {
        await workReportService.updateEntry(editingEntry.id, {
          teamKey: entryTeam,
          entryType,
          content: entryContent.trim(),
          adjustmentNote: entryNote.trim() || null,
          completionPct: entryPct.trim() || null,
        });
        toast.success('Đã cập nhật công việc.');
      } else {
        await workReportService.createEntry({
          reportDate: selectedDate,
          teamKey: entryTeam,
          entryType,
          content: entryContent.trim(),
          adjustmentNote: entryNote.trim() || null,
          completionPct: entryPct.trim() || null,
        });
        toast.success('Đã thêm công việc và cập nhật Excel.');
      }
      setEntryModalOpen(false);
      await fetchData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setEntrySaving(false);
    }
  };

  const handleDeleteEntry = async (id: string) => {
    try {
      await workReportService.deleteEntry(id);
      toast.success('Đã xóa dòng báo cáo.');
      await fetchData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const openCreatePlan = () => {
    setEditingPlan(null);
    setPlanTeam('TO_MAY');
    setPlanEmpName('');
    setPlanShift('4h30–9h30 và 14h30–17h30');
    setPlanTask1('');
    setPlanTask2('');
    setPlanTask3('');
    setPlanNote('');
    setPlanModalOpen(true);
  };

  const openEditPlan = (item: DailyWorkPlanItem) => {
    setEditingPlan(item);
    setPlanTeam(item.teamKey);
    setPlanEmpName(item.employeeDisplayName);
    setPlanShift(item.shiftTime ?? '4h30–9h30 và 14h30–17h30');
    setPlanTask1(item.task1 ?? '');
    setPlanTask2(item.task2 ?? '');
    setPlanTask3(item.task3 ?? '');
    setPlanNote(item.note ?? '');
    setPlanModalOpen(true);
  };

  const handleSavePlan = async (e: FormEvent) => {
    e.preventDefault();
    if (!planEmpName.trim()) {
      toast.error('Vui lòng nhập tên hoặc mã nhân viên.');
      return;
    }
    setPlanSaving(true);
    try {
      if (editingPlan) {
        await workReportService.updatePlanItem(editingPlan.id, {
          teamKey: planTeam,
          employeeDisplayName: planEmpName.trim(),
          shiftTime: planShift.trim() || null,
          task1: planTask1.trim() || null,
          task2: planTask2.trim() || null,
          task3: planTask3.trim() || null,
          note: planNote.trim() || null,
        });
        toast.success('Đã cập nhật dòng kế hoạch.');
      } else {
        const targetPlanDate = data?.nextDate ?? selectedDate;
        await workReportService.createPlanItem({
          planDate: targetPlanDate,
          teamKey: planTeam,
          employeeDisplayName: planEmpName.trim(),
          shiftTime: planShift.trim() || null,
          task1: planTask1.trim() || null,
          task2: planTask2.trim() || null,
          task3: planTask3.trim() || null,
          note: planNote.trim() || null,
        });
        toast.success('Đã thêm dòng kế hoạch ngày mai và cập nhật Excel.');
      }
      setPlanModalOpen(false);
      await fetchData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setPlanSaving(false);
    }
  };

  const handleDeletePlan = async (id: string) => {
    try {
      await workReportService.deletePlanItem(id);
      toast.success('Đã xóa dòng kế hoạch.');
      await fetchData();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Ngày báo cáo:</span>
          <Input
            type="date"
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            className="w-40 bg-background"
          />
          {data && (
            <Badge variant="outline" className="text-xs font-medium">
              Kế hoạch ngày kế tiếp: {data.nextDate.slice(8, 10)}/{data.nextDate.slice(5, 7)}/
              {data.nextDate.slice(0, 4)}
            </Badge>
          )}
          <Button variant="outline" size="sm" onClick={() => void fetchData()} disabled={loading}>
            <RefreshCw className="h-3.5 w-3.5" />
            Làm mới
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={downloading !== null}
            onClick={() => void handleDownload('DAILY_REPORT')}
          >
            <Download className="h-3.5 w-3.5" />
            {downloading === 'DAILY_REPORT'
              ? 'Đang xuất...'
              : `Tải Excel Báo cáo ${selectedDate.slice(8, 10)}/${selectedDate.slice(5, 7)}`}
          </Button>
          <Button
            size="sm"
            disabled={downloading !== null}
            onClick={() => void handleDownload('DAILY_PLAN')}
          >
            <Download className="h-3.5 w-3.5" />
            {downloading === 'DAILY_PLAN'
              ? 'Đang xuất...'
              : `Tải Excel Kế hoạch ${(data?.nextDate ?? selectedDate).slice(8, 10)}/${(data?.nextDate ?? selectedDate).slice(5, 7)}`}
          </Button>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
        <TabsList>
          <TabsTrigger value="report">
            <ClipboardList className="mr-1.5 h-4 w-4" />
            Báo cáo ngày {selectedDate.slice(8, 10)}/{selectedDate.slice(5, 7)}
          </TabsTrigger>
          <TabsTrigger value="plan">
            <FileSpreadsheet className="mr-1.5 h-4 w-4" />
            Kế hoạch ngày {(data?.nextDate ?? selectedDate).slice(8, 10)}/{(data?.nextDate ?? selectedDate).slice(5, 7)}
          </TabsTrigger>
          <TabsTrigger value="templates">
            <Upload className="mr-1.5 h-4 w-4" />
            File Excel mẫu gốc (Base)
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: DAILY WORK REPORT (Excel Spreadsheet View) */}
        <TabsContent value="report" className="space-y-4">
          {loading ? (
            <LoadingState rows={6} />
          ) : errorMessage ? (
            <ErrorState
              title="Không tải được báo cáo"
              message={errorMessage}
              onRetry={() => void fetchData()}
            />
          ) : data ? (
            <DailyReportSpreadsheet
              data={data}
              onAddEntry={openCreateEntry}
              onQuickCreateEntry={async (teamKey, entryType, content) => {
                try {
                  await workReportService.createEntry({
                    reportDate: data.date,
                    teamKey,
                    entryType,
                    content,
                    completionPct: entryType === 'DONE' ? '100%' : null,
                  });
                  toast.success('Đã thêm dòng mới và cập nhật Excel.');
                  await fetchData();
                } catch (err) {
                  toast.error(normalizeApiError(err).message);
                }
              }}
              onEditEntry={openEditEntry}
              onQuickUpdateEntry={async (entry, patch) => {
                try {
                  await workReportService.updateEntry(entry.id, patch);
                  toast.success('Đã cập nhật ô báo cáo và đồng bộ Excel.');
                  await fetchData();
                } catch (err) {
                  toast.error(normalizeApiError(err).message);
                }
              }}
              onDeleteEntry={(id) => void handleDeleteEntry(id)}
            />
          ) : null}
        </TabsContent>

        {/* TAB 2: DAILY WORK PLAN (Tomorrow D+1 Excel Spreadsheet View) */}
        <TabsContent value="plan" className="space-y-4">
          {loading ? (
            <LoadingState rows={6} />
          ) : errorMessage ? (
            <ErrorState
              title="Không tải được kế hoạch"
              message={errorMessage}
              onRetry={() => void fetchData()}
            />
          ) : data ? (
            <DailyPlanSpreadsheet
              reportDate={data.date}
              planDate={data.nextDayPlan?.date ?? data.nextDate}
              planItems={data.nextDayPlan?.planItems ?? []}
              approvedLeaves={data.nextDayPlan?.approvedLeaves ?? []}
              layout={data.nextDayPlan?.layout}
              onAddPlanModal={openCreatePlan}
              onQuickCreatePlan={async (payload) => {
                try {
                  await workReportService.createPlanItem(payload);
                  toast.success('Đã lưu kế hoạch ngày mai và cập nhật Excel.');
                  await fetchData();
                } catch (err) {
                  toast.error(normalizeApiError(err).message);
                }
              }}
              onEditPlan={openEditPlan}
              onQuickUpdatePlan={async (item, patch) => {
                try {
                  await workReportService.updatePlanItem(item.id, patch);
                  toast.success('Đã cập nhật ô kế hoạch và đồng bộ Excel.');
                  await fetchData();
                } catch (err) {
                  toast.error(normalizeApiError(err).message);
                }
              }}
              onDeletePlan={(id) => void handleDeletePlan(id)}
            />
          ) : null}
        </TabsContent>

        {/* TAB 3: BASE TEMPLATES */}
        <TabsContent value="templates" className="space-y-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">1. Mẫu gốc Báo cáo công việc hằng ngày</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs text-muted-foreground">
                <p>File base giữ nguyên không bị xóa/ghi đè. Hệ thống copy ra bản phụ theo từng ngày.</p>
                <input
                  ref={reportFileRef}
                  type="file"
                  accept=".xlsx"
                  className="hidden"
                  onChange={(e) => void handleUploadTemplate('DAILY_REPORT', e)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={uploadingKind !== null}
                  onClick={() => reportFileRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingKind === 'DAILY_REPORT' ? 'Đang tải...' : 'Tải lên mẫu Báo cáo ngày (.xlsx)'}
                </Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">2. Mẫu gốc Kế hoạch công việc hằng ngày</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-xs text-muted-foreground">
                <p>File base giữ nguyên không bị xóa/ghi đè. Tự điền trạng thái nghỉ của nhân viên khi xuất.</p>
                <input
                  ref={planFileRef}
                  type="file"
                  accept=".xlsx"
                  className="hidden"
                  onChange={(e) => void handleUploadTemplate('DAILY_PLAN', e)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={uploadingKind !== null}
                  onClick={() => planFileRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingKind === 'DAILY_PLAN' ? 'Đang tải...' : 'Tải lên mẫu Kế hoạch ngày (.xlsx)'}
                </Button>
              </CardContent>
            </Card>
          </div>

          <div className="rounded-lg border bg-background">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Loại mẫu</TableHead>
                  <TableHead>Tên hiển thị</TableHead>
                  <TableHead>Tên file gốc</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(data?.templates ?? []).length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-6 text-center text-xs text-muted-foreground">
                      Chưa tải lên file mẫu gốc nào (hệ thống sẽ dùng bố cục chuẩn tích hợp sẵn khi xuất Excel).
                    </TableCell>
                  </TableRow>
                ) : (
                  (data?.templates ?? []).map((tpl) => (
                    <TableRow key={tpl.id}>
                      <TableCell className="text-xs font-medium">
                        {tpl.templateKind === 'DAILY_REPORT' ? 'Báo cáo ngày' : 'Kế hoạch ngày'}
                      </TableCell>
                      <TableCell>{tpl.name}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {tpl.originalFileName}
                      </TableCell>
                      <TableCell>
                        <Badge variant={tpl.isActive ? 'default' : 'secondary'}>
                          {tpl.isActive ? 'Mẫu gốc đang dùng' : 'Lưu trữ'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        {tpl.isActive ? (
                          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                            <Lock className="h-3.5 w-3.5" />
                            Không thể xóa
                          </span>
                        ) : (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive"
                            onClick={() => void handleDeleteTemplate(tpl.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Xóa
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

      {/* ENTRY MODAL */}
      <Dialog open={entryModalOpen} onOpenChange={setEntryModalOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingEntry ? 'Chỉnh sửa công việc' : 'Thêm công việc mới'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveEntry(e)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium">Tổ</label>
                <Select value={entryTeam} onValueChange={(v) => setEntryTeam(v as WorkReportTeamKey)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TEAM_KEYS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {WORK_REPORT_TEAM_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Mục</label>
                <Select value={entryType} onValueChange={(v) => setEntryType(v as WorkReportEntryType)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="DONE">Báo cáo trong ngày</SelectItem>
                    <SelectItem value="NEXT_PLAN">Kế hoạch ngày kế tiếp</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Nội dung công việc *</label>
              <Input
                value={entryContent}
                onChange={(e) => setEntryContent(e.target.value)}
                placeholder="vd: Cắt green 18 hố"
                required
              />
            </div>
            {entryType === 'DONE' && (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium">% Hoàn thành</label>
                  <Input
                    value={entryPct}
                    onChange={(e) => setEntryPct(e.target.value)}
                    placeholder="vd: 100%"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium">Đ.chỉnh / Phát sinh</label>
                  <Input
                    value={entryNote}
                    onChange={(e) => setEntryNote(e.target.value)}
                    placeholder="Ghi chú thêm (nếu có)"
                  />
                </div>
              </div>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEntryModalOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" disabled={entrySaving}>
                {entrySaving ? 'Đang lưu...' : 'Lưu'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* PLAN MODAL */}
      <Dialog open={planModalOpen} onOpenChange={setPlanModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {editingPlan ? 'Sửa kế hoạch nhân viên' : 'Thêm phân công kế hoạch ngày'}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleSavePlan(e)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium">Tổ</label>
                <Select value={planTeam} onValueChange={(v) => setPlanTeam(v as WorkReportTeamKey)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TEAM_KEYS.map((k) => (
                      <SelectItem key={k} value={k}>
                        {WORK_REPORT_TEAM_LABELS[k]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Khung giờ làm việc</label>
                <Input value={planShift} onChange={(e) => setPlanShift(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Nhân viên (Mã NV - Họ tên) *</label>
              <Input
                value={planEmpName}
                onChange={(e) => setPlanEmpName(e.target.value)}
                placeholder="vd: 3012 - Nguyễn Văn A"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Công việc 1</label>
              <Input value={planTask1} onChange={(e) => setPlanTask1(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Công việc 2</label>
              <Input value={planTask2} onChange={(e) => setPlanTask2(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Công việc 3</label>
              <Input value={planTask3} onChange={(e) => setPlanTask3(e.target.value)} />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Ghi chú</label>
              <Input value={planNote} onChange={(e) => setPlanNote(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPlanModalOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" disabled={planSaving}>
                {planSaving ? 'Đang lưu...' : 'Lưu'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
