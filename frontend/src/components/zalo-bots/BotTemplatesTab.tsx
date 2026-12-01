import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  Download,
  Loader2,
  MessageSquareText,
  RotateCcw,
  Save,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/common/EmptyState';
import { LoadingState } from '@/components/common/LoadingState';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { downloadBlob } from '@/lib/file-utils';
import { normalizeApiError } from '@/services/api.client';
import { zaloBotService } from '@/services/zalo-bot.service';
import type { BotTemplateExportPayload, BotTemplateItem, ZaloBot } from '@/types/zalo-bot.types';

const TEMPLATE_GROUP_LABELS: Record<string, string> = {
  onboarding: 'Chào & Đăng ký',
  leave_intake: 'Tiếp nhận đơn nghỉ',
  leave_manage: 'Đổi / Hủy / Tra cứu',
  approval: 'Thông báo duyệt đơn',
  errors: 'Thông báo lỗi',
};

export interface BotTemplatesTabProps {
  active: boolean;
  bots: ZaloBot[];
  selectedBotId: string;
  onSelectBotId: (botId: string) => void;
}

export function BotTemplatesTab({
  active,
  bots,
  selectedBotId,
  onSelectBotId,
}: BotTemplatesTabProps) {
  const [templates, setTemplates] = useState<BotTemplateItem[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>('leave_created_pending');
  const [draftContent, setDraftContent] = useState('');
  const [previewText, setPreviewText] = useState('');
  const [previewLength, setPreviewLength] = useState(0);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [templateSaving, setTemplateSaving] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const loadTemplates = useCallback(async (botId: string) => {
    if (!botId) {
      setTemplates([]);
      return;
    }
    setTemplatesLoading(true);
    try {
      const list = await zaloBotService.listTemplates(botId);
      setTemplates(list);
      setSelectedKey((prev) => (list.some((t) => t.key === prev) ? prev : list[0]?.key ?? 'intro'));
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setTemplatesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (active && selectedBotId) {
      void loadTemplates(selectedBotId);
    }
  }, [active, selectedBotId, loadTemplates]);

  const currentTemplate = useMemo(
    () => templates.find((t) => t.key === selectedKey) ?? null,
    [templates, selectedKey],
  );

  useEffect(() => {
    setDraftContent(currentTemplate ? currentTemplate.content : '');
  }, [currentTemplate]);

  useEffect(() => {
    if (!selectedBotId || !selectedKey || !active) return;
    const timer = setTimeout(() => {
      setPreviewLoading(true);
      void zaloBotService
        .previewTemplate(selectedBotId, selectedKey, draftContent)
        .then((res) => {
          setPreviewText(res.renderedText);
          setPreviewLength(res.length);
        })
        .catch(() => {
          // Non-critical preview error
        })
        .finally(() => setPreviewLoading(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [selectedBotId, selectedKey, draftContent, active]);

  const handleInsertVariable = (varName: string) => {
    const token = `{{${varName}}}`;
    const el = textareaRef.current;
    if (!el) {
      setDraftContent((prev) => `${prev}${token}`);
      return;
    }
    const start = el.selectionStart ?? draftContent.length;
    const end = el.selectionEnd ?? draftContent.length;
    const next = `${draftContent.slice(0, start)}${token}${draftContent.slice(end)}`;
    setDraftContent(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleSaveTemplate = async () => {
    if (!selectedBotId || !currentTemplate) return;
    setTemplateSaving(true);
    try {
      const updated = await zaloBotService.updateTemplate(
        selectedBotId,
        currentTemplate.key,
        draftContent,
      );
      setTemplates((prev) => prev.map((t) => (t.key === updated.key ? updated : t)));
      toast.success(`Đã lưu mẫu "${updated.label}".`);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setTemplateSaving(false);
    }
  };

  const handleResetTemplate = async (singleKey?: string) => {
    if (!selectedBotId) return;
    const msg = singleKey
      ? 'Khôi phục mẫu tin nhắn này về mặc định?'
      : `Khôi phục TOÀN BỘ ${templates.length} mẫu tin nhắn của bot này về mặc định?`;
    if (!window.confirm(msg)) return;
    try {
      const nextList = await zaloBotService.resetTemplates(selectedBotId, singleKey);
      setTemplates(nextList);
      toast.success('Đã khôi phục mẫu tin nhắn mặc định.');
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleExportTemplates = async () => {
    if (!selectedBotId) return;
    try {
      const payload = await zaloBotService.exportTemplates(selectedBotId);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      downloadBlob(blob, `bot-templates-${payload.botCode}.json`);
      toast.success('Đã tải xuống tệp JSON mẫu tin nhắn.');
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleImportTemplatesFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedBotId) return;
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as Partial<BotTemplateExportPayload> | Record<string, string>;
      const templatesMap =
        parsed && typeof parsed === 'object' && 'templates' in parsed && parsed.templates
          ? (parsed.templates as Record<string, string>)
          : (parsed as Record<string, string>);
      const nextList = await zaloBotService.importTemplates(selectedBotId, templatesMap);
      setTemplates(nextList);
      toast.success('Đã nhập tệp mẫu tin nhắn thành công.');
    } catch (err) {
      toast.error(err instanceof SyntaxError ? 'File JSON không hợp lệ.' : normalizeApiError(err).message);
    }
  };

  const selectedBot = bots.find((b) => b.id === selectedBotId) ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium">Chọn Bot:</span>
          <Select value={selectedBotId} onValueChange={onSelectBotId}>
            <SelectTrigger className="w-64">
              <SelectValue placeholder="Chọn bot phòng ban..." />
            </SelectTrigger>
            <SelectContent>
              {bots.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name} ({b.department})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selectedBot && (
            <span className="text-xs text-muted-foreground">
              Danh xưng: <strong>{selectedBot.senderTitle}</strong>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => void handleImportTemplatesFile(e)}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={!selectedBotId}
            onClick={() => void handleExportTemplates()}
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!selectedBotId}
            onClick={() => importInputRef.current?.click()}
          >
            <Upload className="h-3.5 w-3.5" />
            Import JSON
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!selectedBotId}
            onClick={() => void handleResetTemplate()}
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Khôi phục tất cả
          </Button>
        </div>
      </div>

      {!selectedBotId ? (
        <EmptyState
          icon={<MessageSquareText className="h-5 w-5" />}
          title="Chưa chọn Bot"
          description="Hãy tạo ít nhất một Bot Zalo ở tab Danh sách Bot để chỉnh sửa bộ tin nhắn."
        />
      ) : templatesLoading ? (
        <LoadingState rows={6} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="space-y-1.5 rounded-lg border bg-background p-2 lg:col-span-4">
            {templates.map((tpl) => {
              const isSelected = tpl.key === selectedKey;
              return (
                <button
                  key={tpl.key}
                  type="button"
                  onClick={() => setSelectedKey(tpl.key)}
                  className={`w-full rounded-md px-3 py-2 text-left transition-colors ${
                    isSelected
                      ? 'bg-primary/10 text-primary'
                      : 'hover:bg-accent text-foreground'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-medium">{tpl.label}</span>
                    <Badge
                      variant={tpl.isCustomized ? 'default' : 'secondary'}
                      className="shrink-0 text-[10px]"
                    >
                      {tpl.isCustomized ? 'Đã sửa' : 'Mặc định'}
                    </Badge>
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">
                    {TEMPLATE_GROUP_LABELS[tpl.group] ?? tpl.group} • {tpl.key}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="space-y-4 lg:col-span-8">
            {currentTemplate && (
              <>
                <Card>
                  <CardHeader className="pb-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <CardTitle className="text-base">{currentTemplate.label}</CardTitle>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {currentTemplate.description}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {currentTemplate.isCustomized && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleResetTemplate(currentTemplate.key)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Về mặc định
                          </Button>
                        )}
                        <Button
                          size="sm"
                          disabled={templateSaving || draftContent.trim().length === 0}
                          onClick={() => void handleSaveTemplate()}
                        >
                          {templateSaving ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Save className="h-3.5 w-3.5" />
                          )}
                          Lưu mẫu này
                        </Button>
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-muted-foreground">
                        Chèn biến:
                      </span>
                      {currentTemplate.availableVariables.map((v) => (
                        <Button
                          key={v}
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 font-mono text-[11px]"
                          onClick={() => handleInsertVariable(v)}
                        >
                          {`{{${v}}}`}
                        </Button>
                      ))}
                    </div>

                    <textarea
                      ref={textareaRef}
                      rows={9}
                      value={draftContent}
                      onChange={(e) => setDraftContent(e.target.value)}
                      className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />

                    <div className="flex items-center justify-between text-xs text-muted-foreground">
                      <span>Ký tự mẫu thô: {draftContent.length}/2000</span>
                      <span>Xem trước sau khi điền biến: {previewLength}/2000</span>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-center justify-between text-sm">
                      <span>Xem trước tin nhắn trên Zalo (Live Preview)</span>
                      {previewLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="whitespace-pre-wrap rounded-lg border bg-muted/40 p-3 text-xs leading-relaxed text-foreground">
                      {previewText || 'Đang tạo bản xem trước...'}
                    </div>
                  </CardContent>
                </Card>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
