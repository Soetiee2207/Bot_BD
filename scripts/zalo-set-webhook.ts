import 'dotenv/config';
import { openDatabase } from '../src/database/connection.js';
import { ZaloBotClient } from '../src/integrations/zalo/zalo.client.js';
import { ZaloBotRepository } from '../src/repositories/zalo-bot.repository.js';
import { DEV_FALLBACK_ENCRYPTION_SECRET, decryptSecret, deriveEncryptionKey } from '../src/security/crypto.js';

/**
 * Registers (or deletes) a Zalo Bot Webhook URL so Zalo pushes events 24/7
 * to your Cloudflare Worker relay.
 *
 * Usage:
 *   npm run zalo:set-webhook -- --bot bao-duong --url https://bot-hrmb-zalo-relay.<subdomain>.workers.dev
 *   npm run zalo:set-webhook -- --bot bao-duong
 *   npm run zalo:set-webhook -- --bot bao-duong --delete
 *   npm run zalo:set-webhook -- --url https://bot-hrmb-zalo-relay.<subdomain>.workers.dev/webhook
 *   npm run zalo:set-webhook -- --delete
 */
function readArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx < 0) return undefined;
  return args[idx + 1]?.trim();
}

function resolveBotCredentials(botCode: string | undefined): {
  token: string;
  webhookSecret: string | undefined;
  resolvedBotCode: string | undefined;
} {
  if (!botCode) {
    const token = process.env.ZALO_BOT_TOKEN?.trim();
    if (!token) {
      throw new Error('ZALO_BOT_TOKEN is missing in .env (or pass --bot <botCode> to read from SQLite)');
    }
    return {
      token,
      webhookSecret: process.env.ZALO_WEBHOOK_SECRET?.trim(),
      resolvedBotCode: undefined,
    };
  }

  const dbPath = process.env.DATABASE_PATH?.trim() || './data/hrmb.db';
  const masterSecret = process.env.BOT_SECRETS_ENCRYPTION_KEY?.trim() || DEV_FALLBACK_ENCRYPTION_SECRET;
  const encryptionKey = deriveEncryptionKey(masterSecret);
  const db = openDatabase(dbPath, { busyTimeoutMs: 5000 });
  try {
    const repo = new ZaloBotRepository(db);
    const bot = repo.findByCode(botCode);
    if (!bot) {
      throw new Error(`Bot with code "${botCode}" not found in ${dbPath}`);
    }
    const token = decryptSecret(bot.botTokenEnc, encryptionKey);
    const webhookSecret = bot.webhookSecretEnc
      ? decryptSecret(bot.webhookSecretEnc, encryptionKey)
      : process.env.ZALO_WEBHOOK_SECRET?.trim();
    return { token, webhookSecret, resolvedBotCode: bot.code };
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const botArg = readArgValue(args, '--bot');
  const { token, webhookSecret, resolvedBotCode } = resolveBotCredentials(botArg);
  const client = new ZaloBotClient({ token });

  if (args.includes('--delete')) {
    const res = await client.deleteWebhook();
    console.log(
      `Deleted Zalo webhook${resolvedBotCode ? ` for bot "${resolvedBotCode}"` : ''}:`,
      res,
    );
    return;
  }

  const explicitUrl = readArgValue(args, '--url')?.replace(/\/+$/, '');
  const relayBase = process.env.ZALO_RELAY_URL?.trim().replace(/\/+$/, '');
  const baseOrUrl = explicitUrl || relayBase;
  let webhookUrl: string | undefined;
  if (baseOrUrl) {
    if (resolvedBotCode) {
      webhookUrl = baseOrUrl.endsWith(`/webhook/${resolvedBotCode}`)
        ? baseOrUrl
        : baseOrUrl.endsWith('/webhook')
          ? `${baseOrUrl}/${encodeURIComponent(resolvedBotCode)}`
          : `${baseOrUrl}/webhook/${encodeURIComponent(resolvedBotCode)}`;
    } else {
      webhookUrl = baseOrUrl.endsWith('/webhook') ? baseOrUrl : `${baseOrUrl}/webhook`;
    }
  }

  if (!webhookUrl) {
    console.error(
      'Error: Provide --url https://<worker>.workers.dev or set ZALO_RELAY_URL in .env',
    );
    process.exit(1);
  }
  if (!webhookSecret || webhookSecret.length < 8) {
    console.error(
      'Error: Webhook secret (>= 8 chars) is required in bot record or ZALO_WEBHOOK_SECRET',
    );
    process.exit(1);
  }

  const ok = await client.setWebhook({ url: webhookUrl, secret_token: webhookSecret });
  console.log(
    `Registered Zalo webhook${resolvedBotCode ? ` (bot=${resolvedBotCode})` : ''} -> ${webhookUrl} (ok=${String(ok)})`,
  );
}

main().catch((err) => {
  console.error('Failed to configure Zalo webhook:', err instanceof Error ? err.message : err);
  process.exit(1);
});
