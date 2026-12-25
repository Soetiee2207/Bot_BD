import type { AppConfig } from '../config/env.js';
import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import type { ZaloBot } from '../domain/entities.js';
import type { ZaloBotManager } from '../integrations/zalo/zalo.bot-manager.js';
import { redactBotToken } from '../integrations/zalo/zalo.client.js';
import {
  BOT_TEMPLATE_DEFINITIONS,
  BOT_TEMPLATE_KEYS,
  getDefaultTemplateContent,
  type BotTemplateKey,
  type BotTemplateRenderer,
} from '../integrations/zalo/zalo.templates.js';
import type { ZaloGetMeResult } from '../integrations/zalo/zalo.types.js';
import type { BotTemplateRepository } from '../repositories/bot-template.repository.js';
import type { ZaloBotRepository } from '../repositories/zalo-bot.repository.js';
import { decryptSecret, deriveEncryptionKey, encryptSecret, maskSecret } from '../security/crypto.js';
import type { Clock } from '../shared/clock.js';
import { ConflictError, NotFoundError, ValidationError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { parseOrThrow } from '../validators/common.js';
import {
  botTemplateImportSchema,
  botTemplateKeySchema,
  botTemplatePreviewSchema,
  botTemplateResetSchema,
  botTemplateUpdateSchema,
  zaloBotCreateSchema,
  zaloBotUpdateSchema,
} from '../validators/zalo-bot.validators.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';

export interface PresentedZaloBot {
  id: string;
  code: string;
  name: string;
  department: string;
  botName: string | null;
  mode: ZaloBot['mode'];
  botScope: ZaloBot['botScope'];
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

export interface PresentedBotTemplate {
  key: BotTemplateKey;
  label: string;
  group: string;
  description: string;
  availableVariables: string[];
  content: string;
  defaultContent: string;
  isCustomized: boolean;
  updatedAt: string | null;
}

export class ZaloBotService {
  private readonly encryptionKey: Buffer;

  constructor(
    private readonly db: AsyncDb,
    private readonly bots: ZaloBotRepository,
    private readonly templates: BotTemplateRepository,
    private readonly botManager: ZaloBotManager,
    private readonly renderer: BotTemplateRenderer,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    config: AppConfig,
  ) {
    this.encryptionKey = deriveEncryptionKey(config.botSecretsEncryptionKey);
  }

  private async present(bot: ZaloBot): Promise<PresentedZaloBot> {
    let masked: string | null = null;
    try {
      const plain = decryptSecret(bot.botTokenEnc, this.encryptionKey);
      masked = maskSecret(plain);
    } catch {
      masked = '****';
    }
    const { pollingRunning } = this.botManager.getRunningStatus(bot.id);
    return {
      id: bot.id,
      code: bot.code,
      name: bot.name,
      department: bot.department,
      botName: bot.botName,
      mode: bot.mode,
      botScope: bot.botScope,
      isActive: bot.isActive,
      isDefault: bot.isDefault,
      botTokenMasked: masked,
      hasWebhookSecret: Boolean(bot.webhookSecretEnc),
      webhookPath: `/api/v1/integrations/zalo/webhook/${bot.code}`,
      autoRegisterGroups: bot.autoRegisterGroups,
      restrictToDepartment: bot.restrictToDepartment,
      senderTitle: bot.senderTitle,
      footerText: bot.footerText,
      groupCount: await this.bots.countGroupsByBotId(bot.id),
      pollingRunning,
      createdAt: bot.createdAt,
      updatedAt: bot.updatedAt,
    };
  }

  private async requireBot(id: string): Promise<ZaloBot> {
    const bot = await this.bots.findById(id);
    if (!bot) {
      throw new NotFoundError('Không tìm thấy Bot Zalo.', 'ZALO_BOT_NOT_FOUND');
    }
    return bot;
  }

  async list(): Promise<PresentedZaloBot[]> {
    const bots = await this.bots.list();
    return Promise.all(bots.map((b) => this.present(b)));
  }

  async getById(id: string): Promise<PresentedZaloBot> {
    return this.present(await this.requireBot(id));
  }

  async create(rawInput: unknown, ctx: ActorContext): Promise<PresentedZaloBot> {
    const input = parseOrThrow(zaloBotCreateSchema, rawInput);
    const senderTitle =
      input.senderTitle && input.senderTitle.length > 0
        ? input.senderTitle
        : `Phòng ${input.department}`;
    const footerText =
      input.footerText && input.footerText.length > 0
        ? input.footerText
        : `Trân trọng,\n${senderTitle}.`;

    const bot = await inAsyncTransaction(this.db, async () => {
      const existing = await this.bots.findByCode(input.code);
      if (existing) {
        throw new ConflictError(
          `Mã bot "${input.code}" đã tồn tại trong hệ thống.`,
          'ZALO_BOT_CODE_EXISTS',
        );
      }

      const now = this.clock.now().toISOString();
      const webhookSecret = input.webhookSecret?.trim();
      const created: ZaloBot = {
        id: newId(),
        code: input.code,
        name: input.name,
        department: input.department,
        botName: input.botName?.trim() || null,
        mode: input.mode,
        botScope: input.botScope,
        isActive: input.isActive,
        isDefault: (await this.bots.count()) === 0,
        botTokenEnc: encryptSecret(input.botToken, this.encryptionKey),
        webhookSecretEnc: webhookSecret ? encryptSecret(webhookSecret, this.encryptionKey) : null,
        autoRegisterGroups: input.autoRegisterGroups,
        restrictToDepartment: input.restrictToDepartment,
        senderTitle,
        footerText,
        createdAt: now,
        updatedAt: now,
      };
      await this.bots.insert(created);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ZALO_BOT_CREATED,
        { type: 'zalo_bot', id: created.id },
        {
          code: created.code,
          name: created.name,
          department: created.department,
          mode: created.mode,
          isActive: created.isActive,
        },
      );
      return created;
    });

    await this.botManager.reloadBot(bot.id);
    return this.present(bot);
  }

  async update(id: string, rawInput: unknown, ctx: ActorContext): Promise<PresentedZaloBot> {
    const input = parseOrThrow(zaloBotUpdateSchema, rawInput);

    const updated = await inAsyncTransaction(this.db, async () => {
      const current = await this.requireBot(id);

      if (input.code !== undefined && input.code.toLowerCase() !== current.code.toLowerCase()) {
        const dup = await this.bots.findByCode(input.code);
        if (dup && dup.id !== id) {
          throw new ConflictError(
            `Mã bot "${input.code}" đã tồn tại trong hệ thống.`,
            'ZALO_BOT_CODE_EXISTS',
          );
        }
      }

      const nextMode = input.mode ?? current.mode;
      let nextWebhookSecretEnc = current.webhookSecretEnc;
      let webhookSecretUpdated = false;
      if (input.webhookSecret !== undefined) {
        const trimmed = input.webhookSecret?.trim() ?? '';
        nextWebhookSecretEnc = trimmed ? encryptSecret(trimmed, this.encryptionKey) : null;
        webhookSecretUpdated = true;
      }

      if (nextMode === 'webhook' && !nextWebhookSecretEnc) {
        throw new ValidationError(
          'Webhook secret (8–256 ký tự) là bắt buộc khi chuyển sang chế độ webhook.',
          [{ field: 'webhookSecret', message: 'Thiếu webhook secret.' }],
        );
      }

      const tokenProvided = typeof input.botToken === 'string' && input.botToken.trim().length > 0;
      const nextTokenEnc = tokenProvided
        ? encryptSecret(input.botToken!.trim(), this.encryptionKey)
        : current.botTokenEnc;

      const nextBot: ZaloBot = {
        ...current,
        code: input.code ?? current.code,
        name: input.name ?? current.name,
        department: input.department ?? current.department,
        botName: input.botName === undefined ? current.botName : input.botName?.trim() || null,
        mode: nextMode,
        botScope: input.botScope ?? current.botScope,
        isActive: input.isActive ?? current.isActive,
        botTokenEnc: nextTokenEnc,
        webhookSecretEnc: nextWebhookSecretEnc,
        autoRegisterGroups: input.autoRegisterGroups ?? current.autoRegisterGroups,
        restrictToDepartment: input.restrictToDepartment ?? current.restrictToDepartment,
        senderTitle: input.senderTitle ?? current.senderTitle,
        footerText: input.footerText ?? current.footerText,
        updatedAt: this.clock.now().toISOString(),
      };
      await this.bots.update(nextBot);

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of [
        'code',
        'name',
        'department',
        'botName',
        'mode',
        'botScope',
        'isActive',
        'autoRegisterGroups',
        'restrictToDepartment',
        'senderTitle',
        'footerText',
      ] as const) {
        if (current[k] !== nextBot[k]) {
          changes[k] = { from: current[k], to: nextBot[k] };
        }
      }

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ZALO_BOT_UPDATED,
        { type: 'zalo_bot', id: nextBot.id },
        {
          changes,
          ...(tokenProvided ? { tokenUpdated: true } : {}),
          ...(webhookSecretUpdated ? { webhookSecretUpdated: true } : {}),
        },
      );
      return nextBot;
    });

    await this.botManager.reloadBot(updated.id);
    return this.present(updated);
  }

  async delete(id: string, ctx: ActorContext): Promise<void> {
    await inAsyncTransaction(this.db, async () => {
      const current = await this.requireBot(id);
      if (current.isDefault) {
        throw new ConflictError(
          'Không thể xóa Bot mặc định của hệ thống. Hãy tạm tắt (isActive = false) nếu cần ngừng chạy.',
          'CANNOT_DELETE_DEFAULT_BOT',
        );
      }
      const groupCount = await this.bots.countGroupsByBotId(id);
      if (groupCount > 0) {
        throw new ConflictError(
          `Bot đang quản lý ${groupCount} nhóm Zalo. Hãy chuyển nhóm sang bot khác hoặc tắt kích hoạt thay vì xóa.`,
          'BOT_HAS_GROUPS',
        );
      }

      await this.bots.delete(id);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ZALO_BOT_DELETED,
        { type: 'zalo_bot', id },
        { code: current.code, name: current.name, department: current.department },
      );
    });

    await this.botManager.removeBot(id);
  }

  async testConnection(id: string): Promise<{ ok: true; botInfo: ZaloGetMeResult }> {
    await this.requireBot(id);
    try {
      const botInfo = await this.botManager.testConnection(id);
      return { ok: true, botInfo };
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const safeMsg = redactBotToken(raw);
      throw new ValidationError(`Kết nối Zalo Bot thất bại: ${safeMsg}`, undefined, 'ZALO_BOT_CONNECTION_FAILED');
    }
  }

  async listTemplates(botId: string): Promise<PresentedBotTemplate[]> {
    const bot = await this.requireBot(botId);
    return Promise.all(
      BOT_TEMPLATE_KEYS.map(async (key) => {
        const def = BOT_TEMPLATE_DEFINITIONS[key];
        const eff = await this.renderer.getEffectiveTemplate(bot, key);
        return {
          key: def.key,
          label: def.label,
          group: def.group,
          description: def.description,
          availableVariables: def.availableVariables,
          content: eff.content,
          defaultContent: getDefaultTemplateContent(def.key, bot.botScope),
          isCustomized: eff.isCustomized,
          updatedAt: eff.updatedAt,
        };
      }),
    );
  }

  async upsertTemplate(
    botId: string,
    rawKey: unknown,
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<PresentedBotTemplate> {
    const bot = await this.requireBot(botId);
    const key = parseOrThrow(botTemplateKeySchema, rawKey);
    const input = parseOrThrow(botTemplateUpdateSchema, rawInput);
    const now = this.clock.now().toISOString();

    const saved = await inAsyncTransaction(this.db, async () => {
      const row = await this.templates.upsert(bot.id, key, input.content, now);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.BOT_TEMPLATE_UPDATED,
        { type: 'zalo_bot', id: bot.id },
        { botCode: bot.code, templateKey: key, action: 'UPSERT' },
      );
      return row;
    });

    const def = BOT_TEMPLATE_DEFINITIONS[key];
    return {
      key: def.key,
      label: def.label,
      group: def.group,
      description: def.description,
      availableVariables: def.availableVariables,
      content: saved.content,
      defaultContent: getDefaultTemplateContent(def.key, bot.botScope),
      isCustomized: true,
      updatedAt: saved.updatedAt,
    };
  }

  async resetTemplates(
    botId: string,
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<PresentedBotTemplate[]> {
    const bot = await this.requireBot(botId);
    const input = parseOrThrow(botTemplateResetSchema, rawInput ?? {});

    await inAsyncTransaction(this.db, async () => {
      if (input.templateKey) {
        await this.templates.deleteByBotAndKey(bot.id, input.templateKey);
      } else {
        await this.templates.deleteAllByBotId(bot.id);
      }
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.BOT_TEMPLATE_UPDATED,
        { type: 'zalo_bot', id: bot.id },
        {
          botCode: bot.code,
          templateKey: input.templateKey ?? 'ALL',
          action: 'RESET',
        },
      );
    });

    return this.listTemplates(bot.id);
  }

  async exportTemplates(botId: string) {
    const bot = await this.requireBot(botId);
    const templates: Record<string, string> = {};
    for (const key of BOT_TEMPLATE_KEYS) {
      templates[key] = (await this.renderer.getEffectiveTemplate(bot, key)).content;
    }
    return {
      version: 1,
      botCode: bot.code,
      department: bot.department,
      senderTitle: bot.senderTitle,
      footerText: bot.footerText,
      exportedAt: this.clock.now().toISOString(),
      templates,
    };
  }

  async importTemplates(
    botId: string,
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<PresentedBotTemplate[]> {
    const bot = await this.requireBot(botId);
    const input = parseOrThrow(botTemplateImportSchema, rawInput);
    const now = this.clock.now().toISOString();

    await inAsyncTransaction(this.db, async () => {
      for (const [key, content] of Object.entries(input.templates)) {
        await this.templates.upsert(bot.id, key, content, now);
      }
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.BOT_TEMPLATE_UPDATED,
        { type: 'zalo_bot', id: bot.id },
        {
          botCode: bot.code,
          importedKeys: Object.keys(input.templates),
          action: 'IMPORT',
        },
      );
    });

    return this.listTemplates(bot.id);
  }

  async previewTemplate(
    botId: string,
    rawInput: unknown,
  ): Promise<{ renderedText: string; length: number }> {
    const bot = await this.requireBot(botId);
    const input = parseOrThrow(botTemplatePreviewSchema, rawInput);
    return await this.renderer.preview(bot, input.templateKey, input.content);
  }
}
