export type ZaloChatType = 'PRIVATE' | 'GROUP';

export interface ZaloUser {
  id: string;
  is_bot?: boolean;
  display_name?: string;
}

export interface ZaloChat {
  id: string;
  chat_type: ZaloChatType | string;
}

export interface ZaloMessage {
  message_id: string;
  date?: number;
  message_type?: string;
  chat: ZaloChat;
  from: ZaloUser;
  text?: string;
}

export interface ZaloWebhookEvent {
  event_name: string;
  message?: ZaloMessage;
  [key: string]: unknown;
}

export interface ZaloGetMeResult {
  id: string;
  account_name: string;
  account_type: string;
  can_join_groups: boolean;
}

export interface ZaloSendMessageResult {
  message_id: string;
  date: number;
  message_type?: string;
}

export interface ZaloDeleteWebhookResult {
  url: string;
  updated_at: number;
}

export interface ZaloApiSuccess<T> {
  ok: true;
  result: T;
  error_code?: number;
}

export interface ZaloApiFailure {
  ok: false;
  error_code: number;
  description: string;
}

export type ZaloApiResponse<T> = ZaloApiSuccess<T> | ZaloApiFailure;

export interface ZaloSendMessageParams {
  chat_id: string;
  text: string;
  parse_mode?: 'markdown' | 'html';
  text_styles?: unknown[];
}

export interface ZaloClientPort {
  getMe(): Promise<ZaloGetMeResult>;
  getUpdates(params?: { timeout?: number }): Promise<ZaloWebhookEvent | null>;
  sendMessage(params: ZaloSendMessageParams): Promise<ZaloSendMessageResult>;
  setWebhook(params: { url: string; secret_token?: string }): Promise<boolean>;
  deleteWebhook(): Promise<ZaloDeleteWebhookResult>;
}
