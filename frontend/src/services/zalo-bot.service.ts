import { apiClient } from './api.client';
import type {
  BotTemplateExportPayload,
  BotTemplateItem,
  CreateZaloBotPayload,
  UpdateZaloBotPayload,
  ZaloBot,
  ZaloGroup,
  ZaloGroupType,
} from '@/types/zalo-bot.types';

export const zaloBotService = {
  async list(): Promise<ZaloBot[]> {
    const res = await apiClient.get<{ data: ZaloBot[] }>('/zalo-bots');
    return res.data.data;
  },

  async create(payload: CreateZaloBotPayload): Promise<ZaloBot> {
    const res = await apiClient.post<{ data: ZaloBot }>('/zalo-bots', payload);
    return res.data.data;
  },

  async update(id: string, payload: UpdateZaloBotPayload): Promise<ZaloBot> {
    const res = await apiClient.patch<{ data: ZaloBot }>(`/zalo-bots/${id}`, payload);
    return res.data.data;
  },

  async remove(id: string): Promise<void> {
    await apiClient.delete(`/zalo-bots/${id}`);
  },

  async testConnection(id: string): Promise<{
    ok: boolean;
    botInfo: { id: string; account_name: string; account_type: string; can_join_groups: boolean };
  }> {
    const res = await apiClient.post<{
      data: {
        ok: boolean;
        botInfo: { id: string; account_name: string; account_type: string; can_join_groups: boolean };
      };
    }>(`/zalo-bots/${id}/test-connection`, {});
    return res.data.data;
  },

  async listTemplates(botId: string): Promise<BotTemplateItem[]> {
    const res = await apiClient.get<{ data: BotTemplateItem[] }>(`/zalo-bots/${botId}/templates`);
    return res.data.data;
  },

  async updateTemplate(botId: string, key: string, content: string): Promise<BotTemplateItem> {
    const res = await apiClient.put<{ data: BotTemplateItem }>(
      `/zalo-bots/${botId}/templates/${key}`,
      { content }
    );
    return res.data.data;
  },

  async resetTemplates(botId: string, templateKey?: string): Promise<BotTemplateItem[]> {
    const res = await apiClient.post<{ data: BotTemplateItem[] }>(
      `/zalo-bots/${botId}/templates/reset`,
      templateKey ? { templateKey } : {}
    );
    return res.data.data;
  },

  async exportTemplates(botId: string): Promise<BotTemplateExportPayload> {
    const res = await apiClient.get<{ data: BotTemplateExportPayload }>(
      `/zalo-bots/${botId}/templates/export`
    );
    return res.data.data;
  },

  async importTemplates(botId: string, templates: Record<string, string>): Promise<BotTemplateItem[]> {
    const res = await apiClient.post<{ data: BotTemplateItem[] }>(
      `/zalo-bots/${botId}/templates/import`,
      { templates }
    );
    return res.data.data;
  },

  async previewTemplate(
    botId: string,
    templateKey: string,
    content?: string
  ): Promise<{ renderedText: string; length: number }> {
    const res = await apiClient.post<{ data: { renderedText: string; length: number } }>(
      `/zalo-bots/${botId}/templates/preview`,
      { templateKey, ...(content !== undefined ? { content } : {}) }
    );
    return res.data.data;
  },

  async listGroups(params?: { botId?: string; search?: string }): Promise<ZaloGroup[]> {
    const res = await apiClient.get<{ data: ZaloGroup[] }>('/zalo-groups', { params });
    return res.data.data;
  },

  async createGroup(payload: {
    zaloGroupId: string;
    name: string;
    botId?: string | null;
    groupType?: ZaloGroupType;
    isActive?: boolean;
  }): Promise<ZaloGroup> {
    const res = await apiClient.post<{ data: ZaloGroup }>('/zalo-groups', payload);
    return res.data.data;
  },

  async updateGroup(
    id: string,
    payload: { name?: string; botId?: string | null; groupType?: ZaloGroupType; isActive?: boolean }
  ): Promise<ZaloGroup> {
    const res = await apiClient.patch<{ data: ZaloGroup }>(`/zalo-groups/${id}`, payload);
    return res.data.data;
  },

  async removeGroup(id: string): Promise<void> {
    await apiClient.delete(`/zalo-groups/${id}`);
  },
};
