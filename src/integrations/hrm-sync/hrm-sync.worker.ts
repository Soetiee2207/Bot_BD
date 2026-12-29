import { createLogger } from '../../shared/logger.js';
import type { HrmSyncService } from './hrm-sync.service.js';

const logger = createLogger(process.env.LOG_LEVEL ?? 'info');

export class HrmSyncWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly syncService: HrmSyncService,
    private readonly pollIntervalMs = 5_000,
  ) {}

  start(): void {
    if (this.timer || !this.syncService.isEnabled()) return;
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    this.timer.unref?.();
    logger.info({ pollIntervalMs: this.pollIntervalMs }, 'HRM sync outbox worker started');
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running || !this.syncService.isEnabled()) return;
    this.running = true;
    try {
      await this.syncService.flushOutbox(50);
    } catch (err) {
      logger.warn({ err }, 'HRM sync outbox tick error');
    } finally {
      this.running = false;
    }
  }
}
