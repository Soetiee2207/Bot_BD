import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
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
import type { ZaloBot, ZaloGroup, ZaloGroupType } from '@/types/zalo-bot.types';

export interface ZaloGroupFormDialogProps {
  open: boolean;
  editingGroup: ZaloGroup | null;
  bots: ZaloBot[];
  onOpenChange: (open: boolean) => void;
  onSaved: () => Promise<void> | void;
}

export function ZaloGroupFormDialog({
  open,
  editingGroup,
  bots,
  onOpenChange,
  onSaved,
}: ZaloGroupFormDialogProps) {
  const [groupZaloId, setGroupZaloId] = useState('');
  const [groupName, setGroupName] = useState('');
  const [groupBotId, setGroupBotId] = useState<string>('none');
  const [groupType, setGroupType] = useState<ZaloGroupType>('LEAVE');
  const [groupIsActive, setGroupIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    if (editingGroup) {
      setGroupZaloId(editingGroup.zaloGroupId);
      setGroupName(editingGroup.name);
      setGroupBotId(editingGroup.botId ?? 'none');
      setGroupType(editingGroup.groupType ?? 'LEAVE');
      setGroupIsActive(editingGroup.isActive);
    } else {
      setGroupZaloId('');
      setGroupName('');
      setGroupBotId(bots[0]?.id ?? 'none');
      setGroupType('LEAVE');
      setGroupIsActive(true);
    }
    setFormError(null);
  }, [open, editingGroup, bots]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!groupName.trim() || (!editingGroup && !groupZaloId.trim())) {
      setFormError('Vui lòng nhập đầy đủ ID nhóm và tên nhóm.');
      return;
    }

    setSaving(true);
    try {
      const resolvedBotId = groupBotId === 'none' ? null : groupBotId;
      if (editingGroup) {
        await zaloBotService.updateGroup(editingGroup.id, {
          name: groupName.trim(),
          botId: resolvedBotId,
          groupType,
          isActive: groupIsActive,
        });
        toast.success('Đã cập nhật nhóm Zalo.');
      } else {
        await zaloBotService.createGroup({
          zaloGroupId: groupZaloId.trim(),
          name: groupName.trim(),
          botId: resolvedBotId,
          groupType,
          isActive: groupIsActive,
        });
        toast.success('Đã thêm nhóm Zalo mới.');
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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{editingGroup ? 'Chỉnh sửa Nhóm Zalo' : 'Thêm Nhóm Zalo'}</DialogTitle>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" noValidate>
          {formError && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-xs font-medium">Zalo Group ID</label>
            <Input
              value={groupZaloId}
              onChange={(e) => setGroupZaloId(e.target.value)}
              disabled={Boolean(editingGroup) || saving}
              placeholder="ID nhóm trên Zalo"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium">Tên nhóm gợi nhớ</label>
            <Input
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              disabled={saving}
              placeholder="vd: Nhóm Nghỉ phép Phòng BD"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium">Bot quản lý (1 nhóm = 1 bot)</label>
            <Select value={groupBotId} onValueChange={setGroupBotId} disabled={saving}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Chưa gán bot</SelectItem>
                {bots.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name} ({b.department})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-medium">Loại nhóm (Chức năng)</label>
            <Select
              value={groupType}
              onValueChange={(v) => setGroupType(v as ZaloGroupType)}
              disabled={saving}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="LEAVE">Nhóm Lịch Nghỉ (xnt, xnp, xnb, xnbl, xnl, tc...)</SelectItem>
                <SelectItem value="WORK_REPORT">Nhóm Làm Việc (baocaongay, baocaongaybs, kehoachngay)</SelectItem>
                <SelectItem value="BOTH">Cả hai (Lịch Nghỉ + Làm Việc)</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={groupIsActive}
              onChange={(e) => setGroupIsActive(e.target.checked)}
            />
            Cho phép bot lắng nghe trong nhóm này
          </label>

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
              Lưu nhóm
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
