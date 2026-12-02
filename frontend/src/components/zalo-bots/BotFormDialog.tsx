import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { normalizeApiError } from '@/services/api.client';
import { zaloBotService } from '@/services/zalo-bot.service';
import type { ZaloBot, ZaloBotMode, ZaloBotScope } from '@/types/zalo-bot.types';

export interface BotFormDialogProps {
  open: boolean;
  editingBot: ZaloBot | null;
  onOpenChange: (open: boolean) => void;
  onSaved: () => Promise<void> | void;
}

export function BotFormDialog({ open, editingBot, onOpenChange, onSaved }: BotFormDialogProps) {
  const [botCode, setBotCode] = useState('');
  const [botDisplayName, setBotDisplayName] = useState('');
  const [botDepartment, setBotDepartment] = useState('BD');
  const [botMentionName, setBotMentionName] = useState('');
  const [botMode, setBotMode] = useState<ZaloBotMode>('polling');
  const [botScope, setBotScope] = useState<ZaloBotScope>('BOTH');
  const [botToken, setBotToken] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [webhookSecret, setWebhookSecret] = useState('');
  const [senderTitle, setSenderTitle] = useState('');
  const [footerText, setFooterText] = useState('');
  const [autoRegisterGroups, setAutoRegisterGroups] = useState(true);
  const [restrictToDepartment, setRestrictToDepartment] = useState(false);
  const [botIsActive, setBotIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingBot) {
      setBotCode(editingBot.code);
      setBotDisplayName(editingBot.name);
      setBotDepartment(editingBot.department);
      setBotMentionName(editingBot.botName ?? '');
      setBotMode(editingBot.mode);
      setBotScope(editingBot.botScope ?? 'BOTH');
      setBotToken('');
      setShowBotToken(false);
      setWebhookSecret('');
      setSenderTitle(editingBot.senderTitle);
      setFooterText(editingBot.footerText);
      setAutoRegisterGroups(editingBot.autoRegisterGroups);
      setRestrictToDepartment(editingBot.restrictToDepartment);
      setBotIsActive(editingBot.isActive);
    } else {
      setBotCode('');
      setBotDisplayName('');
      setBotDepartment('BD');
      setBotMentionName('');
      setBotMode('polling');
      setBotScope('LEAVE');
      setBotToken('');
      setShowBotToken(false);
      setWebhookSecret('');
      setSenderTitle('');
      setFooterText('');
      setAutoRegisterGroups(true);
      setRestrictToDepartment(false);
      setBotIsActive(true);
    }
    setFormError(null);
  }, [open, editingBot]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!botCode.trim() || !botDisplayName.trim() || !botDepartment.trim()) {
      setFormError('Mã bot, Tên bot và Phòng ban là bắt buộc.');
      return;
    }
    if (!editingBot && botToken.trim().length < 10) {
      setFormError('Vui lòng nhập Bot Token hợp lệ (tối thiểu 10 ký tự).');
      return;
    }

    setSaving(true);
    try {
      const effectiveSender = senderTitle.trim() || `Phòng ${botDepartment.trim()}`;
      const effectiveFooter = footerText.trim() || `Trân trọng,\n${effectiveSender}.`;
      const basePayload = {
        code: botCode.trim().toLowerCase(),
        name: botDisplayName.trim(),
        department: botDepartment.trim(),
        botName: botMentionName.trim() || null,
        mode: botMode,
        botScope,
        isActive: botIsActive,
        ...(webhookSecret.trim() ? { webhookSecret: webhookSecret.trim() } : {}),
        autoRegisterGroups,
        restrictToDepartment,
        senderTitle: effectiveSender,
        footerText: effectiveFooter,
      };

      if (editingBot) {
        await zaloBotService.update(editingBot.id, {
          ...basePayload,
          ...(botToken.trim() ? { botToken: botToken.trim() } : {}),
        });
        toast.success('Đã cập nhật cấu hình Bot Zalo.');
      } else {
        await zaloBotService.create({
          ...basePayload,
          botToken: botToken.trim(),
        });
        toast.success('Đã tạo Bot Zalo mới và khởi chạy.');
      }
      onOpenChange(false);
      await onSaved();
    } catch (err) {
      const msg = normalizeApiError(err).message;
      setFormError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {editingBot ? `Cấu hình Bot: ${editingBot.name}` : 'Thêm Bot Zalo Mới'}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
          {formError && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-xs font-medium">
                Mã Bot (slug) <span className="text-destructive">*</span>
              </label>
              <Input
                value={botCode}
                onChange={(e) => setBotCode(e.target.value)}
                placeholder="vd: baoduong"
                disabled={saving}
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">
                Phòng ban phụ trách <span className="text-destructive">*</span>
              </label>
              <Input
                value={botDepartment}
                onChange={(e) => setBotDepartment(e.target.value)}
                placeholder="vd: BD"
                disabled={saving}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-xs font-medium">
                Tên hiển thị Bot <span className="text-destructive">*</span>
              </label>
              <Input
                value={botDisplayName}
                onChange={(e) => setBotDisplayName(e.target.value)}
                placeholder="vd: Bot Nghỉ phép - Phòng BD"
                disabled={saving}
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Tên @mention trên Zalo</label>
              <Input
                value={botMentionName}
                onChange={(e) => setBotMentionName(e.target.value)}
                placeholder="vd: Bot BD"
                disabled={saving}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-xs font-medium">Danh xưng trong tin nhắn</label>
              <Input
                value={senderTitle}
                onChange={(e) => setSenderTitle(e.target.value)}
                placeholder={botDepartment ? `Phòng ${botDepartment}` : 'vd: Phòng BD'}
                disabled={saving}
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Chế độ kết nối</label>
              <Select
                value={botMode}
                onValueChange={(v) => setBotMode(v as ZaloBotMode)}
                disabled={saving}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="polling">Polling (Khuyên dùng hiện tại)</SelectItem>
                  <SelectItem value="webhook">Webhook (Dùng khi có HTTPS)</SelectItem>
                  <SelectItem value="disabled">Disabled (Tạm ngưng)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium">Phạm vi chức năng Bot</label>
            <Select
              value={botScope}
              onValueChange={(v) => setBotScope(v as ZaloBotScope)}
              disabled={saving}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="LEAVE">
                  Bot Nghỉ phép (chỉ nhận & hiển thị lệnh xin nghỉ, sửa/hủy, tăng ca, tra cứu)
                </SelectItem>
                <SelectItem value="WORK_REPORT">
                  Bot Báo cáo công việc (chỉ nhận & hiển thị baocaongay, kehoachngay)
                </SelectItem>
                <SelectItem value="BOTH">
                  Cả hai (Nghỉ phép + Báo cáo công việc)
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium">
              Bot Token Zalo {!editingBot && <span className="text-destructive">*</span>}
            </label>
            <div className="relative">
              <Input
                type={showBotToken ? 'text' : 'password'}
                value={botToken}
                onChange={(e) => setBotToken(e.target.value)}
                placeholder={
                  editingBot
                    ? `Để trống nếu giữ nguyên token (${editingBot.botTokenMasked ?? '****'})`
                    : 'Nhập token từ Zalo Bot Platform'
                }
                className="pr-9"
                disabled={saving}
              />
              <button
                type="button"
                onClick={() => setShowBotToken((s) => !s)}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
              >
                {showBotToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {botMode === 'webhook' && (
            <div className="space-y-1">
              <label className="block text-xs font-medium">
                Webhook Secret Token (8–256 ký tự)
              </label>
              <Input
                type="password"
                value={webhookSecret}
                onChange={(e) => setWebhookSecret(e.target.value)}
                placeholder={
                  editingBot?.hasWebhookSecret
                    ? 'Để trống nếu giữ secret cũ'
                    : 'Nhập X-Bot-Api-Secret-Token'
                }
                disabled={saving}
              />
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-xs font-medium">Chữ ký cuối tin nhắn</label>
            <textarea
              rows={2}
              value={footerText}
              onChange={(e) => setFooterText(e.target.value)}
              placeholder={`Trân trọng,\n${senderTitle || (botDepartment ? `Phòng ${botDepartment}` : 'Phòng ban')}.`}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              disabled={saving}
            />
          </div>

          <div className="flex flex-col gap-2 pt-1 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={autoRegisterGroups}
                onChange={(e) => setAutoRegisterGroups(e.target.checked)}
              />
              Tự động ghi nhận nhóm Zalo mới khi bot được gọi trong nhóm
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={restrictToDepartment}
                onChange={(e) => setRestrictToDepartment(e.target.checked)}
              />
              Chỉ tiếp nhận đơn của nhân viên thuộc đúng phòng ban này
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={botIsActive}
                onChange={(e) => setBotIsActive(e.target.checked)}
              />
              Kích hoạt Bot
            </label>
          </div>

          <DialogFooter className="pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={saving}
            >
              Hủy
            </Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {editingBot ? 'Lưu cấu hình' : 'Tạo Bot'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
