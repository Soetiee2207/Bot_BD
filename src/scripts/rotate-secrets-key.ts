import { randomBytes } from 'node:crypto';
import 'dotenv/config';
import { openDatabase } from '../database/connection.js';
import {
  decryptSecret,
  deriveEncryptionKey,
  DEV_FALLBACK_ENCRYPTION_SECRET,
  encryptSecret,
} from '../security/crypto.js';

function getArg(name: string): string | undefined {
  const prefix = `--${name}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function main(): void {
  if (process.argv.includes('--generate')) {
    const key = randomBytes(32).toString('hex');
    console.log('Generated BOT_SECRETS_ENCRYPTION_KEY (64 hex chars / 256-bit):');
    console.log(`BOT_SECRETS_ENCRYPTION_KEY=${key}`);
    console.log('');
    console.log('If you already have bots stored in SQLite, re-encrypt them BEFORE restarting:');
    console.log(
      `npx tsx src/scripts/rotate-secrets-key.ts --from=<OLD_KEY_OR_EMPTY> --to=${key}`,
    );
    return;
  }

  const toRaw = getArg('to') ?? process.env.NEW_BOT_SECRETS_ENCRYPTION_KEY;
  if (!toRaw || toRaw.trim().length < 16) {
    console.error(
      'Usage:\n' +
        '  npx tsx src/scripts/rotate-secrets-key.ts --generate\n' +
        '  npx tsx src/scripts/rotate-secrets-key.ts --from=<old-key> --to=<new-key-min-16-chars>\n',
    );
    process.exit(1);
  }

  const fromRaw = getArg('from') ?? process.env.BOT_SECRETS_ENCRYPTION_KEY ?? '';
  const oldKey = deriveEncryptionKey(fromRaw.trim() || DEV_FALLBACK_ENCRYPTION_SECRET);
  const newKey = deriveEncryptionKey(toRaw.trim());
  const dbPath = process.env.DATABASE_PATH ?? './data/hrmb.db';

  const db = openDatabase(dbPath);
  try {
    const bots = db
      .prepare('SELECT id, code, bot_token_enc, webhook_secret_enc FROM zalo_bots')
      .all() as Array<{
      id: string;
      code: string;
      bot_token_enc: string;
      webhook_secret_enc: string | null;
    }>;

    const tx = db.transaction(() => {
      const updateStmt = db.prepare(
        'UPDATE zalo_bots SET bot_token_enc = ?, webhook_secret_enc = ? WHERE id = ?',
      );
      for (const bot of bots) {
        const plainToken = decryptSecret(bot.bot_token_enc, oldKey);
        const plainSecret = bot.webhook_secret_enc
          ? decryptSecret(bot.webhook_secret_enc, oldKey)
          : null;
        updateStmt.run(
          encryptSecret(plainToken, newKey),
          plainSecret ? encryptSecret(plainSecret, newKey) : null,
          bot.id,
        );
      }
    });

    tx();
    console.log(`Re-encrypted ${bots.length} Zalo bot secret(s) in ${dbPath}.`);
    console.log('Now set BOT_SECRETS_ENCRYPTION_KEY in .env to the new key and restart the server.');
  } finally {
    db.close();
  }
}

main();
