import type { Logger } from 'pino';
import type { AppConfig } from '../../config/env.js';
import type { ZaloBot } from '../../domain/entities.js';
import type { ZaloBotRepository } from '../../repositories/zalo-bot.repository.js';
import type { ZaloInboxRepository } from '../../repositories/zalo-inbox.repository.js';
import { decryptSecret, deriveEncryptionKey } from '../../security/crypto.js';
import type { Clock } from '../../shared/clock.js';
import { ZaloApiError, ZaloBotClient, createDisabledZaloClient } from './zalo.client.js';
import type { ZaloInboxWorker } from './zalo.inbox-worker.js';
import { ZaloPollingRunner } from './zalo.polling.js';
import type { ZaloClientPort, ZaloGetMeResult } from './zalo.types.js';

export interface ManagedBotRuntime {
  bot: ZaloBot;
  client: ZaloClientPort;
  decryptedToken: string;
  decryptedWebhookSecret: string | null;
  pollingRunner: ZaloPollingRunner | null;
}

export interface ZaloBotManagerDeps {
  zaloBots: ZaloBotRepository;
  zaloInbox: ZaloInboxRepository;
  zaloWorker: ZaloInboxWorker;
  clock: Clock;
  config: AppConfig;
  logger?: Logger;
  overrideDefaultClient?: ZaloClientPort;
  isExplicitOverrideClient?: boolean;
  clientFactory?: (bot: ZaloBot, decryptedToken: string) => ZaloClientPort;
}

export class ZaloBotManager {
  private readonly runtimes = new Map<string, ManagedBotRuntime>();
  private readonly encryptionKey: Buffer;
  private started = false;

  constructor(private readonly deps: ZaloBotManagerDeps) {
    this.encryptionKey = deriveEncryptionKey(deps.config.botSecretsEncryptionKey);
  }

  private createClientForBot(bot: ZaloBot, decryptedToken: string): ZaloClientPort {
    if (this.deps.clientFactory) {
      return this.deps.clientFactory(bot, decryptedToken);
    }
    if (
      bot.isDefault &&
      this.deps.overrideDefaultClient &&
      (this.deps.isExplicitOverrideClient || decryptedToken === this.deps.config.zalo.botToken)
    ) {
      return this.deps.overrideDefaultClient;
    }
    return new ZaloBotClient({
      token: decryptedToken,
      apiTimeoutMs: this.deps.config.zalo.apiTimeoutMs,
    });
  }

  private decryptBotSecrets(bot: ZaloBot): { token: string; webhookSecret: string | null } {
    const token = decryptSecret(bot.botTokenEnc, this.encryptionKey);
    const webhookSecret = bot.webhookSecretEnc
      ? decryptSecret(bot.webhookSecretEnc, this.encryptionKey)
      : null;
    return { token, webhookSecret };
  }

  private buildRuntime(bot: ZaloBot): ManagedBotRuntime {
    const { token, webhookSecret } = this.decryptBotSecrets(bot);
    const client = this.createClientForBot(bot, token);
    return {
      bot,
      client,
      decryptedToken: token,
      decryptedWebhookSecret: webhookSecret,
      pollingRunner: null,
    };
  }

  private ensurePollingRunner(runtime: ManagedBotRuntime): void {
    if (!this.started || !runtime.bot.isActive || runtime.bot.mode !== 'polling') {
      return;
    }
    if (runtime.pollingRunner) return;

    const runner = new ZaloPollingRunner(
      runtime.client,
      this.deps.zaloInbox,
      this.deps.zaloWorker,
      this.deps.clock,
      {
        botId: runtime.bot.id,
        botCode: runtime.bot.code,
        timeoutSeconds: this.deps.config.zalo.pollingTimeoutSeconds,
        maxAttempts: this.deps.config.zalo.inboxMaxAttempts,
        getSecretsToRedact: () => this.getAllSecretsToRedact(),
        logger: this.deps.logger,
      },
    );
    runtime.pollingRunner = runner;
    runner.start();
  }

  async syncLoadedBots(): Promise<void> {
    const activeBots = await this.deps.zaloBots.list({ isActive: true });
    const activeIds = new Set(activeBots.map((b) => b.id));

    for (const [id, runtime] of this.runtimes) {
      if (!activeIds.has(id) && !runtime.pollingRunner) {
        this.runtimes.delete(id);
      }
    }

    for (const bot of activeBots) {
      if (!this.runtimes.has(bot.id)) {
        try {
          this.runtimes.set(bot.id, this.buildRuntime(bot));
        } catch (err) {
          this.deps.logger?.error(
            {
              botId: bot.id,
              botCode: bot.code,
              err: err instanceof Error ? err.message : String(err),
            },
            'Failed to initialize Zalo bot runtime',
          );
        }
      }
    }
  }

  async startAll(): Promise<void> {
    this.started = true;
    await this.syncLoadedBots();
    for (const runtime of this.runtimes.values()) {
      this.ensurePollingRunner(runtime);
    }
  }

  async stopAll(): Promise<void> {
    this.started = false;
    const runners: ZaloPollingRunner[] = [];
    for (const runtime of this.runtimes.values()) {
      if (runtime.pollingRunner) {
        runners.push(runtime.pollingRunner);
        runtime.pollingRunner = null;
      }
    }
    await Promise.allSettled(runners.map((r) => r.stop()));
  }

  async reloadBot(botId: string): Promise<void> {
    const existing = this.runtimes.get(botId);
    if (existing?.pollingRunner) {
      await existing.pollingRunner.stop();
      existing.pollingRunner = null;
    }
    this.runtimes.delete(botId);

    const bot = await this.deps.zaloBots.findById(botId);
    if (!bot || !bot.isActive) {
      return;
    }

    const runtime = this.buildRuntime(bot);
    this.runtimes.set(bot.id, runtime);
    this.ensurePollingRunner(runtime);
  }

  async removeBot(botId: string): Promise<void> {
    const existing = this.runtimes.get(botId);
    if (existing?.pollingRunner) {
      await existing.pollingRunner.stop();
      existing.pollingRunner = null;
    }
    this.runtimes.delete(botId);
  }

  async getBot(botId: string): Promise<ZaloBot | null> {
    const rt = this.runtimes.get(botId);
    if (rt) return rt.bot;
    return this.deps.zaloBots.findById(botId);
  }

  async getBotByCode(code: string): Promise<ZaloBot | null> {
    const target = code.trim().toLowerCase();
    for (const rt of this.runtimes.values()) {
      if (rt.bot.code.toLowerCase() === target) return rt.bot;
    }
    return this.deps.zaloBots.findByCode(code);
  }

  async getDefaultBot(): Promise<ZaloBot | null> {
    for (const rt of this.runtimes.values()) {
      if (rt.bot.isDefault) return rt.bot;
    }
    return this.deps.zaloBots.findDefault();
  }

  async findActiveBotByDepartment(department: string): Promise<ZaloBot | null> {
    return this.deps.zaloBots.findActiveByDepartment(department);
  }

  async getClient(botId?: string | null): Promise<ZaloClientPort> {
    if (botId) {
      const rt = this.runtimes.get(botId);
      if (rt) return rt.client;

      const bot = await this.deps.zaloBots.findById(botId);
      if (bot) {
        try {
          const runtime = this.buildRuntime(bot);
          if (bot.isActive) {
            this.runtimes.set(bot.id, runtime);
          }
          return runtime.client;
        } catch {
          return createDisabledZaloClient(`Bot ${bot.code} token decryption failed`);
        }
      }
    }

    if (this.deps.overrideDefaultClient) {
      return this.deps.overrideDefaultClient;
    }

    const def = await this.getDefaultBot();
    if (def) {
      const rt = this.runtimes.get(def.id);
      if (rt) return rt.client;
      try {
        const runtime = this.buildRuntime(def);
        if (def.isActive) {
          this.runtimes.set(def.id, runtime);
        }
        return runtime.client;
      } catch {
        return createDisabledZaloClient();
      }
    }

    return createDisabledZaloClient();
  }

  async getWebhookSecret(botId: string): Promise<string | null> {
    const rt = this.runtimes.get(botId);
    if (rt) return rt.decryptedWebhookSecret;
    const bot = await this.deps.zaloBots.findById(botId);
    if (!bot?.webhookSecretEnc) return null;
    try {
      return decryptSecret(bot.webhookSecretEnc, this.encryptionKey);
    } catch {
      return null;
    }
  }

  getRunningStatus(botId: string): { pollingRunning: boolean } {
    const rt = this.runtimes.get(botId);
    return { pollingRunning: Boolean(rt?.pollingRunner) };
  }

  async getAllSecretsToRedact(): Promise<string[]> {
    const secrets = new Set<string>();
    if (this.deps.config.zalo.botToken) secrets.add(this.deps.config.zalo.botToken);
    if (this.deps.config.zalo.webhookSecret) secrets.add(this.deps.config.zalo.webhookSecret);

    for (const rt of this.runtimes.values()) {
      if (rt.decryptedToken) secrets.add(rt.decryptedToken);
      if (rt.decryptedWebhookSecret) secrets.add(rt.decryptedWebhookSecret);
    }

    for (const bot of await this.deps.zaloBots.list()) {
      try {
        const { token, webhookSecret } = this.decryptBotSecrets(bot);
        if (token) secrets.add(token);
        if (webhookSecret) secrets.add(webhookSecret);
      } catch {
        // Ignore undecryptable rows when building redaction set
      }
    }

    return Array.from(secrets);
  }

  async testConnection(botId: string): Promise<ZaloGetMeResult> {
    const bot = await this.deps.zaloBots.findById(botId);
    if (!bot) {
      throw new ZaloApiError('Không tìm thấy bot Zalo.', { retryable: false });
    }
    const { token } = this.decryptBotSecrets(bot);
    const client = this.createClientForBot(bot, token);
    return client.getMe();
  }
}
