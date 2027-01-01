import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, MessageSquareText, Users } from 'lucide-react';
import { toast } from 'sonner';
import { BotFormDialog } from '@/components/zalo-bots/BotFormDialog';
import { BotListTab } from '@/components/zalo-bots/BotListTab';
import { BotTemplatesTab } from '@/components/zalo-bots/BotTemplatesTab';
import { ZaloGroupFormDialog } from '@/components/zalo-bots/ZaloGroupFormDialog';
import { ZaloGroupsTab } from '@/components/zalo-bots/ZaloGroupsTab';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { normalizeApiError } from '@/services/api.client';
import { zaloBotService } from '@/services/zalo-bot.service';
import type { ZaloBot, ZaloGroup } from '@/types/zalo-bot.types';

export function ZaloBotsPage() {
  const [activeTab, setActiveTab] = useState<'bots' | 'templates' | 'groups'>('bots');

  const [bots, setBots] = useState<ZaloBot[]>([]);
  const [botsLoading, setBotsLoading] = useState(true);
  const [botsError, setBotsError] = useState<string | null>(null);
  const [testingBotId, setTestingBotId] = useState<string | null>(null);
  const [togglingBotId, setTogglingBotId] = useState<string | null>(null);
  const [botModalOpen, setBotModalOpen] = useState(false);
  const [editingBot, setEditingBot] = useState<ZaloBot | null>(null);

  const [selectedBotId, setSelectedBotId] = useState<string>('');

  const [groups, setGroups] = useState<ZaloGroup[]>([]);
  const [groupsLoading, setGroupsLoading] = useState(false);
  const [groupBotFilter, setGroupBotFilter] = useState<string>('all');
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<ZaloGroup | null>(null);

  const botsSeqRef = useRef(0);
  const groupsSeqRef = useRef(0);

  const loadBots = useCallback(async (silent = false) => {
    const seq = ++botsSeqRef.current;
    if (!silent) {
      setBotsLoading(true);
      setBotsError(null);
    }
    try {
      const list = await zaloBotService.list();
      if (seq !== botsSeqRef.current) return;
      setBots(list);
      setSelectedBotId((prev) => {
        if (prev && list.some((b) => b.id === prev)) return prev;
        return list[0]?.id ?? '';
      });
    } catch (err) {
      if (seq !== botsSeqRef.current) return;
      if (!silent) setBotsError(normalizeApiError(err).message);
    } finally {
      if (!silent && seq === botsSeqRef.current) setBotsLoading(false);
    }
  }, []);

  const loadGroups = useCallback(async (silent = false) => {
    const seq = ++groupsSeqRef.current;
    if (!silent) setGroupsLoading(true);
    try {
      const list = await zaloBotService.listGroups(
        groupBotFilter !== 'all' ? { botId: groupBotFilter } : undefined,
      );
      if (seq !== groupsSeqRef.current) return;
      setGroups(list);
    } catch (err) {
      if (seq !== groupsSeqRef.current) return;
      if (!silent) toast.error(normalizeApiError(err).message);
    } finally {
      if (!silent && seq === groupsSeqRef.current) setGroupsLoading(false);
    }
  }, [groupBotFilter]);

  useEffect(() => {
    void loadBots();
  }, [loadBots]);

  useEffect(() => {
    if (activeTab === 'groups') {
      void loadGroups();
    }
  }, [activeTab, loadGroups]);

  useRealtimeRefresh(
    ['zalo'],
    () => {
      void loadBots(true);
      if (activeTab === 'groups') {
        void loadGroups(true);
      }
    },
    { paused: botModalOpen || groupModalOpen },
  );

  const handleToggleBotActive = async (bot: ZaloBot) => {
    setTogglingBotId(bot.id);
    try {
      await zaloBotService.update(bot.id, { isActive: !bot.isActive });
      toast.success(!bot.isActive ? `Đã bật bot ${bot.name}.` : `Đã tạm dừng bot ${bot.name}.`);
      await loadBots();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setTogglingBotId(null);
    }
  };

  const handleTestConnection = async (bot: ZaloBot) => {
    setTestingBotId(bot.id);
    try {
      const res = await zaloBotService.testConnection(bot.id);
      toast.success(`Kết nối thành công: ${res.botInfo.account_name} (ID: ${res.botInfo.id})`);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setTestingBotId(null);
    }
  };

  const handleDeleteBot = async (bot: ZaloBot) => {
    if (!window.confirm(`Xác nhận xóa bot "${bot.name}" (${bot.code})?`)) return;
    try {
      await zaloBotService.remove(bot.id);
      toast.success(`Đã xóa bot ${bot.name}.`);
      await loadBots();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleToggleGroupActive = async (group: ZaloGroup) => {
    try {
      await zaloBotService.updateGroup(group.id, { isActive: !group.isActive });
      toast.success(
        group.isActive
          ? `Đã tạm tắt lắng nghe nhóm "${group.name}".`
          : `Đã bật lắng nghe nhóm "${group.name}".`,
      );
      await loadGroups();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleDeleteGroup = async (group: ZaloGroup) => {
    if (!window.confirm(`Xác nhận xóa nhóm Zalo "${group.name}" (${group.zaloGroupId})?`)) return;
    try {
      await zaloBotService.removeGroup(group.id);
      toast.success(`Đã xóa nhóm "${group.name}".`);
      await loadGroups();
      await loadBots();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  return (
    <div className="space-y-4">
      <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as typeof activeTab)}>
        <TabsList>
          <TabsTrigger value="bots">
            <Bot className="mr-1.5 h-4 w-4" />
            Danh sách Bot ({bots.length})
          </TabsTrigger>
          <TabsTrigger value="templates">
            <MessageSquareText className="mr-1.5 h-4 w-4" />
            Bộ tin nhắn theo Bot
          </TabsTrigger>
          <TabsTrigger value="groups">
            <Users className="mr-1.5 h-4 w-4" />
            Nhóm Zalo
          </TabsTrigger>
        </TabsList>

        <TabsContent value="bots">
          <BotListTab
            bots={bots}
            loading={botsLoading}
            error={botsError}
            testingBotId={testingBotId}
            togglingBotId={togglingBotId}
            onReload={() => void loadBots()}
            onCreateBot={() => {
              setEditingBot(null);
              setBotModalOpen(true);
            }}
            onEditBot={(bot) => {
              setEditingBot(bot);
              setBotModalOpen(true);
            }}
            onTestConnection={(bot) => void handleTestConnection(bot)}
            onToggleActive={(bot) => void handleToggleBotActive(bot)}
            onDeleteBot={(bot) => void handleDeleteBot(bot)}
            onOpenTemplates={(botId) => {
              setSelectedBotId(botId);
              setActiveTab('templates');
            }}
          />
        </TabsContent>

        <TabsContent value="templates">
          <BotTemplatesTab
            active={activeTab === 'templates'}
            bots={bots}
            selectedBotId={selectedBotId}
            onSelectBotId={setSelectedBotId}
          />
        </TabsContent>

        <TabsContent value="groups">
          <ZaloGroupsTab
            bots={bots}
            groups={groups}
            loading={groupsLoading}
            botFilter={groupBotFilter}
            onBotFilterChange={setGroupBotFilter}
            onCreateGroup={() => {
              setEditingGroup(null);
              setGroupModalOpen(true);
            }}
            onEditGroup={(group) => {
              setEditingGroup(group);
              setGroupModalOpen(true);
            }}
            onToggleGroupActive={(group) => void handleToggleGroupActive(group)}
            onDeleteGroup={(group) => void handleDeleteGroup(group)}
          />
        </TabsContent>
      </Tabs>

      <BotFormDialog
        open={botModalOpen}
        editingBot={editingBot}
        onOpenChange={setBotModalOpen}
        onSaved={loadBots}
      />

      <ZaloGroupFormDialog
        open={groupModalOpen}
        editingGroup={editingGroup}
        bots={bots}
        onOpenChange={setGroupModalOpen}
        onSaved={async () => {
          await loadGroups();
          await loadBots();
        }}
      />
    </div>
  );
}
