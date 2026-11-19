import type { FastifyBaseLogger } from 'fastify';
import type { WeeklyReportService } from './weekly-report.service.js';

export class WeeklyReportScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(
    private readonly service: WeeklyReportService,
    private readonly pollIntervalMs: number,
    private readonly logger?: FastifyBaseLogger,
  ) {}

  start(): void {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const { generated, purgedCount } = await this.service.runScheduledCheck();
      for (const r of generated) {
        this.logger?.info(
          { weekKey: r.weekKey, fileName: r.fileName, fileSizeBytes: r.fileSizeBytes },
          'Weekly Excel report generated',
        );
      }
      if (purgedCount > 0) {
        this.logger?.info({ purgedCount }, 'Expired weekly Excel reports purged');
      }
    } catch (err) {
      this.logger?.error(
        { err: err instanceof Error ? err.message : String(err) },
        'Weekly Excel report generation failed',
      );
    } finally {
      this.running = false;
    }
  }
}
