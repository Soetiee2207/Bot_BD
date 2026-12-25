import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { bootstrapDefaultBotFromEnv } from '../src/integrations/zalo/zalo.bootstrap.js';
import {
  decryptSecret,
  deriveEncryptionKey,
  encryptSecret,
  maskSecret,
} from '../src/security/crypto.js';
import { fixedClock } from '../src/shared/clock.js';
import { createTestContext, type TestContext } from './helpers.js';

describe('Task 07.1 – Crypto, Migration 008 & Repositories', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('encrypts, decrypts, detects tampering/wrong key, and masks secrets', () => {
    const key = deriveEncryptionKey('strong-test-passphrase-2026');
    const wrongKey = deriveEncryptionKey('another-wrong-passphrase-2026');
    const plaintext = '123456789:secret-zalo-bot-token-xyz';

    const encrypted = encryptSecret(plaintext, key);
    expect(encrypted.startsWith('enc:v1:')).toBe(true);
    expect(encrypted).not.toContain(plaintext);
    expect(decryptSecret(encrypted, key)).toBe(plaintext);

    expect(() => decryptSecret(encrypted, wrongKey)).toThrow();

    const parts = encrypted.split(':');
    parts[4] = Buffer.from('tampered-ciphertext').toString('base64');
    expect(() => decryptSecret(parts.join(':'), key)).toThrow();

    expect(maskSecret(plaintext)).toBe('****-xyz');
    expect(maskSecret('short')).toBe('****');
    expect(maskSecret(null)).toBeNull();
  });

  it('enforces zalo_bots constraints, cascade template delete, and per-bot inbox deduplication', async () => {
    ctx = await createTestContext();
    const { db, repositories } = ctx.container;
    const key = deriveEncryptionKey(ctx.container.config.botSecretsEncryptionKey);

    const botIT = {
      id: 'bot-it',
      code: 'it',
      name: 'Bot Phòng IT',
      department: 'IT',
      botName: 'Bot IT',
      mode: 'polling' as const,
      botScope: 'BOTH' as const,
      isActive: true,
      isDefault: false,
      botTokenEnc: encryptSecret('111:token-it', key),
      webhookSecretEnc: null,
      autoRegisterGroups: true,
      restrictToDepartment: false,
      senderTitle: 'Phòng IT',
      footerText: 'Trân trọng,\nPhòng IT.',
      createdAt: '2026-11-18T00:00:00Z',
      updatedAt: '2026-11-18T00:00:00Z',
    };
    const botHCNS = {
      ...botIT,
      id: 'bot-hcns',
      code: 'hcns',
      name: 'Bot Phòng HCNS',
      department: 'HCNS',
      isDefault: true,
      botTokenEnc: encryptSecret('222:token-hcns', key),
      senderTitle: 'Phòng Hành chính Nhân sự',
      footerText: 'Trân trọng,\nPhòng Hành chính Nhân sự.',
    };

    await repositories.zaloBots.insert(botIT);
    await repositories.zaloBots.insert(botHCNS);

    // Duplicate code (case-insensitive) must fail
    await expect(
      repositories.zaloBots.insert({
        ...botIT,
        id: 'bot-it-dup',
        code: 'IT',
      }),
    ).rejects.toThrow(/UNIQUE constraint failed/i);

    // Only one default bot allowed
    await expect(
      repositories.zaloBots.insert({
        ...botIT,
        id: 'bot-other-default',
        code: 'sale',
        isDefault: true,
      }),
    ).rejects.toThrow(/UNIQUE constraint failed/i);

    // Templates cascade-delete when bot is deleted
    repositories.botTemplates.upsert('bot-it', 'intro', 'Xin chào từ Phòng IT', '2026-11-18T00:00:00Z');
    expect(await repositories.botTemplates.listByBotId('bot-it')).toHaveLength(1);
    await repositories.zaloBots.delete('bot-it');
    expect(await repositories.botTemplates.listByBotId('bot-it')).toHaveLength(0);

    // Re-insert botIT to test per-bot inbox deduplication
    await repositories.zaloBots.insert(botIT);
    const r1 = await repositories.zaloInbox.enqueue({
      botId: 'bot-it',
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-shared-1',
      zaloChatId: 'grp-1',
      zaloUserId: 'usr-1',
      payload: { ok: true },
      maxAttempts: 5,
      nowIso: '2026-11-18T00:00:00Z',
    });
    const r2 = await repositories.zaloInbox.enqueue({
      botId: 'bot-it',
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-shared-1',
      zaloChatId: 'grp-1',
      zaloUserId: 'usr-1',
      payload: { ok: true },
      maxAttempts: 5,
      nowIso: '2026-11-18T00:00:01Z',
    });
    const r3 = await repositories.zaloInbox.enqueue({
      botId: 'bot-hcns',
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-shared-1',
      zaloChatId: 'grp-2',
      zaloUserId: 'usr-1',
      payload: { ok: true },
      maxAttempts: 5,
      nowIso: '2026-11-18T00:00:02Z',
    });

    expect(r1.inserted).toBe(true);
    expect(r2.inserted).toBe(false);
    expect(r3.inserted).toBe(true);
    expect(await db.queryOne('SELECT COUNT(*) AS c FROM zalo_inbox_events')).toEqual({ c: 2 });
  });

  it('bootstraps default bot from legacy env idempotently and backfills existing groups', async () => {
    const db = openDatabase(':memory:');
    try {
      runMigrations(db);
      const clock = fixedClock('2026-11-18T02:00:00.000Z');
      // Pre-existing group without bot_id
      db.prepare(
        `INSERT INTO zalo_groups (id, zalo_group_id, name, is_active, created_at, updated_at)
         VALUES ('g1', 'zgrp-1', 'Nhóm cũ', 1, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')`,
      ).run();

      const config = loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        DATABASE_PATH: ':memory:',
        ZALO_MODE: 'polling',
        ZALO_BOT_TOKEN: '999888:legacy-env-token',
        ZALO_BOT_NAME: 'Bot Bảo Dưỡng',
        BOT_SECRETS_ENCRYPTION_KEY: 'custom-test-master-key-1234',
      });

      const container = createContainer(db, config, clock);
      await container.init();
      const firstBot = await container.repositories.zaloBots.findDefault();
      expect(firstBot).not.toBeNull();
      expect(firstBot!.code).toBe('baoduong');
      expect(firstBot!.department).toBe('BD');
      expect(firstBot!.isDefault).toBe(true);

      const key = deriveEncryptionKey(config.botSecretsEncryptionKey);
      expect(decryptSecret(firstBot!.botTokenEnc, key)).toBe('999888:legacy-env-token');

      const backfilledGroup = await container.repositories.zaloGroups.findById('g1');
      expect(backfilledGroup?.botId).toBe(firstBot!.id);

      // Calling bootstrap again does not duplicate
      const second = await bootstrapDefaultBotFromEnv(
        container.db,
        container.repositories.zaloBots,
        container.repositories.zaloGroups,
        config,
        clock,
      );
      expect(second?.id).toBe(firstBot!.id);
      expect(await container.repositories.zaloBots.count()).toBe(1);
    } finally {
      db.close();
    }
  });
});
