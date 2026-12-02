export type ZaloBotMode = 'disabled' | 'polling' | 'webhook';
export type ZaloBotScope = 'LEAVE' | 'WORK_REPORT' | 'BOTH';

export interface ZaloBot {
  id: string;
  code: string;
  name: string;
  department: string;
  botName: string | null;
  mode: ZaloBotMode;
  botScope: ZaloBotScope;
  isActive: boolean;
  isDefault: boolean;
  botTokenMasked: string | null;
  hasWebhookSecret: boolean;
  webhookPath: string;
  autoRegisterGroups: boolean;
  restrictToDepartment: boolean;
  senderTitle: string;
  footerText: string;
  groupCount: number;
  pollingRunning: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateZaloBotPayload {
  code: string;
  name: string;
  department: string;
  botName?: string | null;
  mode?: ZaloBotMode;
  botScope?: ZaloBotScope;
  isActive?: boolean;
  botToken: string;
  webhookSecret?: string | null;
  autoRegisterGroups?: boolean;
  restrictToDepartment?: boolean;
  senderTitle?: string;
  footerText?: string;
}

export interface UpdateZaloBotPayload {
  code?: string;
  name?: string;
  department?: string;
  botName?: string | null;
  mode?: ZaloBotMode;
  botScope?: ZaloBotScope;
  isActive?: boolean;
  botToken?: string;
  webhookSecret?: string | null;
  autoRegisterGroups?: boolean;
  restrictToDepartment?: boolean;
  senderTitle?: string;
  footerText?: string;
}

export interface BotTemplateItem {
  key: string;
  label: string;
  group: string;
  description: string;
  availableVariables: string[];
  content: string;
  defaultContent: string;
  isCustomized: boolean;
  updatedAt: string | null;
}

export interface BotTemplateExportPayload {
  version: number;
  botCode: string;
  department: string;
  senderTitle: string;
  footerText: string;
  exportedAt: string;
  templates: Record<string, string>;
}

export type ZaloGroupType = 'LEAVE' | 'WORK_REPORT' | 'BOTH';

export interface ZaloGroup {
  id: string;
  zaloGroupId: string;
  name: string;
  botId: string | null;
  botName: string | null;
  botDepartment: string | null;
  botCode: string | null;
  groupType: ZaloGroupType;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}
