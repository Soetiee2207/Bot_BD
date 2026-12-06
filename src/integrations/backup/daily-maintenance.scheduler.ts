import type { FastifyBaseLogger } from 'fastify';
import { addDaysIso, todayIn } from '../../domain/calendar.js';
import type { Clock } from '../../shared/clock.js';
import type { BackupService } from './backup.service.js';

export interface DailyMaintenanceHooks {
  ensureCurrentExports?: () => Promise<void>;
}

function getHourInTimezone(timezone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '0';
  return Number(hourStr) % 24;
}

export class DailyMaintenanceScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private lastEnsureDate: string | null = null;
  private lastRetentionDate: string | null = null;

  constructor(
    private readonly backupService: BackupService,
    private readonly clock: Clock,
    private readonly options: {
      enabled: boolean;
      dailyHour: number;
      pollIntervalMs: number;
      businessTimezone: string;
    },
    private readonly hooks: DailyMaintenanceHooks = {},
    private readonly logger?: FastifyBaseLogger,
  ) {}

  start(): void {
    if (this.timer || !this.options.enabled) return;
    // Slight initial delay so startup stays snappy
    const bootTimer = setTimeout(() => {
      void this.tick();
    }, 5_000);
    bootTimer.unref?.();

    this.timer = setInterval(() => {
      void this.tick();
    }, this.options.pollIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running || !this.options.enabled) return;
    this.running = true;
    try {
      const now = this.clock.now();
      const todayIso = todayIn(this.options.businessTimezone, now);
      const yesterdayIso = addDaysIso(todayIso, -1);
      const hour = getHourInTimezone(this.options.businessTimezone, now);

      // 1. Once per day (and on boot), ensure current week schedule & current timesheet Excel exist
      if (this.lastEnsureDate !== todayIso && this.hooks.ensureCurrentExports) {
        try {
          await this.hooks.ensureCurrentExports();
          this.lastEnsureDate = todayIso;
        } catch (err) {
          this.logger?.warn({ err }, 'Daily auto-ensure exports failed');
        }
      }

      // 2. Run daily SQLite WAL backup at dailyHour (default 23:00), OR catch-up if yesterday/today missed
      const hasToday = this.backupService.hasBackupForDate(todayIso);
      const hasYesterday = this.backupService.hasBackupForDate(yesterdayIso);
      const shouldRunBackup = (!hasToday && hour >= this.options.dailyHour) || (!hasToday && !hasYesterday);

      if (shouldRunBackup) {
        const info = await this.backupService.runBackupNow();
        this.logger?.info(
          { fileName: info.fileName, sizeBytes: info.sizeBytes },
          'Daily SQLite WAL backup completed',
        );
      }

      // 3. Run daily retention cleanup (30-day daily work reports/plans, end-of-year schedules/timesheets)
      if (this.lastRetentionDate !== todayIso) {
        const res = await this.backupService.runRetentionCleanup(now);
        this.lastRetentionDate = todayIso;
        this.logger?.info(res, 'Daily file retention cleanup checked');
      }
    } catch (err) {
      this.logger?.error(
        { err: err instanceof Error ? err.message : String(err) },
        'DailyMaintenanceScheduler tick failed',
      );
    } finally {
      this.running = false;
    }
  }
}
