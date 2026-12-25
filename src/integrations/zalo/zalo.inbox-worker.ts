import type { Logger } from 'pino';
import type { ZaloInboxRepository } from '../../repositories/zalo-inbox.repository.js';
import type { Clock } from '../../shared/clock.js';
import type { ZaloEventRouter } from './zalo.event-router.js';

export interface ZaloInboxWorkerOptions {
  pollIntervalMs?: number;
  retryBaseDelayMs?: number;
  logger?: Logger;
}

export class ZaloInboxWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private activeDrain: Promise<number> | null = null;
  private readonly pollIntervalMs: number;
  private readonly retryBaseDelayMs: number;
  private readonly logger?: Logger;

  constructor(
    private readonly inbox: ZaloInboxRepository,
    private readonly router: ZaloEventRouter,
    private readonly clock: Clock,
    opts: ZaloInboxWorkerOptions = {},
  ) {
    this.pollIntervalMs = opts.pollIntervalMs ?? 1000;
    this.retryBaseDelayMs = opts.retryBaseDelayMs ?? 5000;
    this.logger = opts.logger;
  }

  async start(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    const recovered = await this.inbox.recoverStaleOnStartup(this.clock.now().toISOString());
    if (recovered > 0) {
      this.logger?.warn({ recovered }, 'Recovered stale Zalo inbox events after restart');
    }

    this.timer = setInterval(() => {
      void this.trigger();
    }, this.pollIntervalMs);
    this.timer.unref();
    void this.trigger();
    return recovered;
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.activeDrain) {
      await this.activeDrain;
    }
  }

  trigger(): Promise<number> {
    if (!this.activeDrain) {
      this.activeDrain = this.drainAvailable().finally(() => {
        this.activeDrain = null;
      });
    }
    return this.activeDrain;
  }

  /** Claims and processes all currently ready inbox events sequentially. */
  async drainAvailable(): Promise<number> {
    let processedCount = 0;
    while (true) {
      const now = this.clock.now();
      const claimed = await this.inbox.claimNextReady(now.toISOString());
      if (!claimed) break;

      try {
        await this.router.handleInboxEvent(claimed);
        await this.inbox.markProcessed(claimed.id, this.clock.now().toISOString());
        processedCount++;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const deadLetter = claimed.attempts >= claimed.maxAttempts;
        const backoffMs = this.retryBaseDelayMs * 2 ** Math.max(0, claimed.attempts - 1);
        const nextRetryAt = deadLetter
          ? null
          : new Date(this.clock.now().getTime() + backoffMs).toISOString();

        await this.inbox.markFailed(
          claimed.id,
          message,
          nextRetryAt,
          deadLetter,
          this.clock.now().toISOString(),
        );
        this.logger?.error(
          {
            inboxEventId: claimed.id,
            attempts: claimed.attempts,
            maxAttempts: claimed.maxAttempts,
            deadLetter,
            err: message,
          },
          'Failed to process Zalo inbox event',
        );
      }
    }
    return processedCount;
  }
}
