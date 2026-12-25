import type { AppConfig } from '../../config/env.js';
import { inAsyncTransaction, type AsyncDb } from '../../database/async-db.js';
import type { ZaloBot } from '../../domain/entities.js';
import type { ZaloBotRepository } from '../../repositories/zalo-bot.repository.js';
import type { ZaloGroupRepository } from '../../repositories/zalo-group.repository.js';
import { deriveEncryptionKey, encryptSecret } from '../../security/crypto.js';
import type { Clock } from '../../shared/clock.js';
import { newId } from '../../shared/ids.js';

/**
 * Seeds the default Phòng Bảo Dưỡng bot from legacy `.env` settings (`ZALO_BOT_TOKEN`,
 * `ZALO_MODE`, `ZALO_BOT_NAME`) when `zalo_bots` is still empty.
 * Also backfills any pre-existing `zalo_groups` rows without a `bot_id`.
 *
 * Safe and idempotent to call on every startup.
 */
export async function bootstrapDefaultBotFromEnv(
  db: AsyncDb,
  zaloBots: ZaloBotRepository,
  zaloGroups: ZaloGroupRepository,
  config: AppConfig,
  clock: Clock,
): Promise<ZaloBot | null> {
  return inAsyncTransaction(db, async () => {
    const existingDefault = await zaloBots.findDefault();
    if (existingDefault) {
      await zaloGroups.backfillMissingBotId(existingDefault.id);
      return existingDefault;
    }

    if ((await zaloBots.count()) > 0) {
      return null;
    }

    const token = config.zalo.botToken?.trim();
    if (!token) {
      return null;
    }

    const key = deriveEncryptionKey(config.botSecretsEncryptionKey);
    const now = clock.now().toISOString();
    const webhookSecret = config.zalo.webhookSecret?.trim();

    const bot: ZaloBot = {
      id: newId(),
      code: 'baoduong',
      name: 'Bot Phòng Bảo Dưỡng',
      department: 'BD',
      botName: config.zalo.botName,
      mode: config.zalo.mode,
      botScope: 'BOTH',
      isActive: true,
      isDefault: true,
      botTokenEnc: encryptSecret(token, key),
      webhookSecretEnc: webhookSecret ? encryptSecret(webhookSecret, key) : null,
      autoRegisterGroups: config.zalo.autoRegisterGroups,
      restrictToDepartment: false,
      senderTitle: 'Phòng Bảo Dưỡng',
      footerText: 'Phòng Bảo Dưỡng',
      createdAt: now,
      updatedAt: now,
    };

    await zaloBots.insert(bot);
    await zaloGroups.backfillMissingBotId(bot.id);
    return bot;
  });
}
