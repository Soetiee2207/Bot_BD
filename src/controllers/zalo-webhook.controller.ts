import { timingSafeEqual } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AppContainer } from '../container.js';
import { ForbiddenError, NotFoundError } from '../shared/errors.js';
import { parseOrThrow } from '../validators/common.js';

const zaloWebhookBodySchema = z.object({
  event_name: z.string({ error: 'event_name là bắt buộc.' }).trim().min(1),
  message: z
    .object({
      message_id: z.string().trim().min(1),
      date: z.number().optional(),
      message_type: z.string().optional(),
      chat: z.object({
        id: z.string().trim().min(1),
        chat_type: z.string().trim().min(1),
      }),
      from: z.object({
        id: z.string().trim().min(1),
        is_bot: z.boolean().optional(),
        display_name: z.string().optional(),
      }),
      text: z.string().optional(),
    })
    .optional(),
});

function constantTimeSecretEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) {
    // Perform a dummy equal-length compare to avoid leaking length via timing
    timingSafeEqual(b, b);
    return false;
  }
  return timingSafeEqual(a, b);
}

const webhookBotParamSchema = z.object({
  botCode: z.string().trim().min(1).max(50).optional(),
});

export class ZaloWebhookController {
  constructor(private readonly container: AppContainer) {}

  handle = async (request: FastifyRequest, reply: FastifyReply) => {
    const params = parseOrThrow(webhookBotParamSchema, request.params ?? {});
    const botManager = this.container.integrations.zaloBotManager;

    const targetBot = params.botCode
      ? await botManager.getBotByCode(params.botCode)
      : await botManager.getDefaultBot();

    let expectedSecret: string | null = null;
    let botId: string | null = null;

    if (params.botCode) {
      if (!targetBot || !targetBot.isActive || targetBot.mode !== 'webhook') {
        throw new NotFoundError('Zalo Webhook chưa được bật cho bot này.', 'ZALO_WEBHOOK_DISABLED');
      }
      expectedSecret = await botManager.getWebhookSecret(targetBot.id);
      botId = targetBot.id;
    } else if (targetBot && targetBot.isActive && targetBot.mode === 'webhook') {
      expectedSecret = await botManager.getWebhookSecret(targetBot.id);
      botId = targetBot.id;
    } else {
      const { zalo } = this.container.config;
      if (zalo.mode !== 'webhook' || !zalo.webhookSecret) {
        throw new NotFoundError('Zalo Webhook chưa được bật.', 'ZALO_WEBHOOK_DISABLED');
      }
      expectedSecret = zalo.webhookSecret;
      botId = targetBot?.id ?? null;
    }

    if (!expectedSecret) {
      throw new NotFoundError('Zalo Webhook chưa được cấu hình secret.', 'ZALO_WEBHOOK_DISABLED');
    }

    const headerRaw = request.headers['x-bot-api-secret-token'];
    const providedSecret = Array.isArray(headerRaw) ? headerRaw[0] : headerRaw;
    if (!providedSecret || !constantTimeSecretEquals(providedSecret, expectedSecret)) {
      throw new ForbiddenError('Webhook secret token không hợp lệ.', 'INVALID_WEBHOOK_SECRET');
    }

    const body = parseOrThrow(zaloWebhookBodySchema, request.body);

    // Must durably persist to Inbox BEFORE returning HTTP 200.
    await this.container.repositories.zaloInbox.enqueue({
      botId,
      source: 'WEBHOOK',
      eventName: body.event_name,
      sourceMessageId: body.message?.message_id ?? null,
      zaloChatId: body.message?.chat.id ?? null,
      zaloUserId: body.message?.from.id ?? null,
      payload: request.body,
      maxAttempts: this.container.config.zalo.inboxMaxAttempts,
      nowIso: this.container.clock.now().toISOString(),
      secretsToRedact: await botManager.getAllSecretsToRedact(),
    });

    void this.container.integrations.zaloWorker.trigger();
    return reply.code(200).send({ ok: true });
  };
}
