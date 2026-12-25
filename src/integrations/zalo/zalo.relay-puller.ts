import type { Logger } from 'pino';
import type { ZaloInboxRepository } from '../../repositories/zalo-inbox.repository.js';
import type { Clock } from '../../shared/clock.js';
import type { ZaloBotManager } from './zalo.bot-manager.js';
import type { ZaloInboxWorker } from './zalo.inbox-worker.js';
import type { ZaloWebhookEvent } from './zalo.types.js';

export interface RelayEventItem {
  id: number;
  botCode?: string | null;
  payload: ZaloWebhookEvent | null;
  receivedAt?: string;
}

export interface ZaloRelayPullerOptions {
  relayUrl: string;
  apiKey: string;
  pollIntervalMs: number;
  maxAttempts: number;
  batchSize?: number;
  requestTimeoutMs?: number;
  errorBackoffMs?: number;
  fetchImpl?: typeof fetch;
  logger?: Logger;
}

/**
 * Periodically pulls buffered Zalo Webhook events from the 24/7 Cloudflare Worker
 * relay into the local durable `zalo_inbox_events` table, then acknowledges them
 * on the relay ONLY AFTER they are safely committed to SQLite.
 *
 * This allows the local Node.js server to be turned off overnight or on weekends
 * without losing any employee leave messages.
 */
export class ZaloRelayPuller {
  private running = false;
  private loopPromise: Promise<void> | null = null;
  private sleepTimer: NodeJS.Timeout | null = null;
  private sleepResolve: (() => void) | null = null;

  private readonly relayUrl: string;
  private readonly apiKey: string;
  private readonly pollIntervalMs: number;
  private readonly maxAttempts: number;
  private readonly batchSize: number;
  private readonly requestTimeoutMs: number;
  private readonly errorBackoffMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly logger?: Logger;

  constructor(
    private readonly inbox: ZaloInboxRepository,
    private readonly worker: ZaloInboxWorker,
    private readonly botManager: ZaloBotManager,
    private readonly clock: Clock,
    opts: ZaloRelayPullerOptions,
  ) {
    this.relayUrl = opts.relayUrl.replace(/\/+$/, '');
    this.apiKey = opts.apiKey;
    this.pollIntervalMs = Math.max(1000, opts.pollIntervalMs);
    this.maxAttempts = opts.maxAttempts;
    this.batchSize = Math.min(100, Math.max(1, opts.batchSize ?? 50));
    this.requestTimeoutMs = opts.requestTimeoutMs ?? 15_000;
    this.errorBackoffMs = opts.errorBackoffMs ?? 5_000;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    this.logger = opts.logger;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.loopPromise = this.runLoop();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.sleepTimer) {
      clearTimeout(this.sleepTimer);
      this.sleepTimer = null;
    }
    if (this.sleepResolve) {
      const resolve = this.sleepResolve;
      this.sleepResolve = null;
      resolve();
    }
    if (this.loopPromise) {
      await this.loopPromise;
      this.loopPromise = null;
    }
  }

  /**
   * Pulls a single batch of buffered events from the Cloudflare Worker relay,
   * persists them durably to local SQLite `zalo_inbox_events`, acknowledges them
   * on the relay, and triggers the inbox worker.
   *
   * Returns the number of events fetched from the relay.
   */
  async pullOnce(): Promise<number> {
    const res = await this.fetchImpl(`${this.relayUrl}/relay/events?limit=${this.batchSize}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Relay GET /relay/events failed (HTTP ${res.status}): ${text.slice(0, 200)}`);
    }

    const data = (await res.json()) as { ok?: boolean; events?: RelayEventItem[] };
    const events = Array.isArray(data.events) ? data.events : [];
    if (events.length === 0) {
      return 0;
    }

    const secrets = await this.botManager.getAllSecretsToRedact();
    const ackIds: number[] = [];
    let enqueuedCount = 0;

    for (const item of events) {
      const payload = item.payload;
      if (payload && typeof payload === 'object' && typeof payload.event_name === 'string') {
        const cleanBotCode = typeof item.botCode === 'string' ? item.botCode.trim() : '';
        const targetBot = cleanBotCode
          ? await this.botManager.getBotByCode(cleanBotCode)
          : await this.botManager.getDefaultBot();

        if (cleanBotCode && !targetBot) {
          this.logger?.warn(
            { relayEventId: item.id, botCode: cleanBotCode },
            'Skipping relay event for unknown or inactive botCode',
          );
          ackIds.push(item.id);
          continue;
        }

        const msg = payload.message;
        const result = await this.inbox.enqueue({
          botId: targetBot?.id ?? null,
          source: 'WEBHOOK',
          eventName: payload.event_name,
          sourceMessageId: msg?.message_id ?? null,
          zaloChatId: msg?.chat?.id ?? null,
          zaloUserId: msg?.from?.id ?? null,
          payload,
          maxAttempts: this.maxAttempts,
          nowIso: this.clock.now().toISOString(),
          secretsToRedact: secrets,
        });
        if (result.inserted) {
          enqueuedCount++;
        }
      } else {
        this.logger?.warn({ relayEventId: item.id }, 'Skipping malformed event from Zalo relay');
      }
      ackIds.push(item.id);
    }

    // Acknowledge on the relay ONLY AFTER every event in the batch is persisted in SQLite.
    const ackRes = await this.fetchImpl(`${this.relayUrl}/relay/ack`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ids: ackIds }),
      signal: AbortSignal.timeout(this.requestTimeoutMs),
    });

    if (!ackRes.ok) {
      const text = await ackRes.text().catch(() => '');
      throw new Error(`Relay POST /relay/ack failed (HTTP ${ackRes.status}): ${text.slice(0, 200)}`);
    }

    if (enqueuedCount > 0) {
      this.logger?.info(
        { fetched: events.length, enqueued: enqueuedCount },
        'Pulled and persisted Zalo events from relay',
      );
      void this.worker.trigger();
    }

    return events.length;
  }

  private wait(ms: number): Promise<void> {
    if (!this.running) return Promise.resolve();
    return new Promise((resolve) => {
      this.sleepResolve = resolve;
      this.sleepTimer = setTimeout(() => {
        this.sleepTimer = null;
        this.sleepResolve = null;
        resolve();
      }, ms);
      this.sleepTimer.unref?.();
    });
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      try {
        const count = await this.pullOnce();
        // If we received a full batch, drain the next batch immediately without waiting.
        if (count >= this.batchSize) {
          continue;
        }
        await this.wait(this.pollIntervalMs);
      } catch (err) {
        if (!this.running) break;
        const message = err instanceof Error ? err.message : String(err);
        this.logger?.error({ err: message }, 'Zalo relay pull error; backing off');
        await this.wait(this.errorBackoffMs);
      }
    }
  }
}
