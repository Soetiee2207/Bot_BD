import type { FastifyBaseLogger } from 'fastify';
import { SYSTEM_ACTOR } from '../../services/audit.service.js';
import type { GoogleSheetsSyncService } from './google-sheets.sync.js';

export class GoogleSheetsSyncRunner {
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly syncService: GoogleSheetsSyncService,
    private readonly intervalMs: number,
    private readonly logger?: FastifyBaseLogger,
  ) {}

  start(): void {
    if (this.intervalMs <= 0 || this.timer) return;
    this.timer = setInterval(() => {
      void this.syncService.syncNow(SYSTEM_ACTOR).catch((err) => {
        this.logger?.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Scheduled Google Sheets sync failed (will retry on next interval)',
        );
      });
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
