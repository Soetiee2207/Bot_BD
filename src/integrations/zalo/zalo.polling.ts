import type { Logger } from 'pino';
import type { ZaloInboxRepository } from '../../repositories/zalo-inbox.repository.js';
import type { Clock } from '../../shared/clock.js';
import type { ZaloInboxWorker } from './zalo.inbox-worker.js';
import type { ZaloClientPort } from './zalo.types.js';

export interface ZaloPollingRunnerOptions {
  botId?: string | null;
  botCode?: string;
  timeoutSeconds: number;
  maxAttempts: number;
  errorBackoffMs?: number;
  secretsToRedact?: Array<string | null | undefined>;
  getSecretsToRedact?: () =>
    | Array<string | null | undefined>
    | Promise<Array<string | null | undefined>>;
  logger?: Logger;
}

/**
 * Long-polling runner for local/development (`ZALO_MODE=polling`).
 *
 * IMPORTANT LIMITATION (Auto-Ack):
 * Zalo Bot API `getUpdates` automatically marks an update as delivered/consumed
 * as soon as the HTTP response is sent. If the process crashes in the narrow window
 * between receiving the HTTP response and committing to `zalo_inbox_events`, that
 * event cannot be re-fetched from Zalo (no offset/replay support). Therefore,
 * polling cannot guarantee zero-loss / exactly-once delivery across hard crashes
 * in that window; production deployments should use Webhook mode.
 */
export class ZaloPollingRunner {
  private running = false;
  private loopPromise: Promise<void> | null = null;
  private readonly errorBackoffMs: number;

  constructor(
    private readonly client: ZaloClientPort,
    private readonly inbox: ZaloInboxRepository,
    private readonly worker: ZaloInboxWorker,
    private readonly clock: Clock,
    private readonly opts: ZaloPollingRunnerOptions,
  ) {
    this.errorBackoffMs = opts.errorBackoffMs ?? 2000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loopPromise = this.runLoop();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.loopPromise) {
      await this.loopPromise;
      this.loopPromise = null;
    }
  }

  /**
   * Executes a single `getUpdates` cycle and durably persists any received event
   * into `zalo_inbox_events` BEFORE triggering worker processing.
   */
  async pollOnce(): Promise<boolean> {
    const event = await this.client.getUpdates({ timeout: this.opts.timeoutSeconds });
    if (!event) return false;

    const msg = event.message;
    const secrets = this.opts.getSecretsToRedact
      ? await this.opts.getSecretsToRedact()
      : this.opts.secretsToRedact;
    await this.inbox.enqueue({
      botId: this.opts.botId ?? null,
      source: 'POLLING',
      eventName: event.event_name ?? 'unknown',
      sourceMessageId: msg?.message_id ?? null,
      zaloChatId: msg?.chat?.id ?? null,
      zaloUserId: msg?.from?.id ?? null,
      payload: event,
      maxAttempts: this.opts.maxAttempts,
      nowIso: this.clock.now().toISOString(),
      secretsToRedact: secrets,
    });

    void this.worker.trigger();
    return true;
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      try {
        await this.pollOnce();
      } catch (err) {
        if (!this.running) break;
        const msg = err instanceof Error ? err.message : String(err);
        this.opts.logger?.error(
          { botId: this.opts.botId ?? null, botCode: this.opts.botCode ?? null, err: msg },
          'Zalo polling error; backing off',
        );
        await new Promise((resolve) => setTimeout(resolve, this.errorBackoffMs));
      }
    }
  }
}
