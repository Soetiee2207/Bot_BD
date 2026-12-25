import type { FastifyBaseLogger } from 'fastify';
import { addDaysIso, todayIn } from '../../domain/calendar.js';
import { zonedWallTimeToUtcMs } from '../../domain/work-report-deadline.js';
import type { WorkReportRepository } from '../../repositories/work-report.repository.js';
import type { ZaloBotRepository } from '../../repositories/zalo-bot.repository.js';
import type { ZaloGroupRepository } from '../../repositories/zalo-group.repository.js';
import { AUDIT_ACTIONS, SYSTEM_ACTOR, type ActorContext, type AuditService } from '../../services/audit.service.js';
import type { TeamSubmissionStatusDto, WorkReportService } from '../../services/work-report.service.js';
import type { Clock } from '../../shared/clock.js';
import { newId } from '../../shared/ids.js';
import type { ZaloBotManager } from '../zalo/zalo.bot-manager.js';
import { splitZaloMessageChunks } from '../zalo/zalo.client.js';

const MAX_AUTO_CATCHUP_MS = 3 * 60 * 60 * 1000; // 3 hours after deadline

export interface WorkReportDeadlineAlertCheckResult {
  alertDate: string;
  deadlineTime: string;
  enabled: boolean;
  triggered: boolean;
  skippedReason:
    | 'DISABLED'
    | 'BEFORE_DEADLINE'
    | 'ALREADY_SENT'
    | 'PAST_WINDOW'
    | 'ALL_TEAMS_COMPLETE'
    | 'NO_TARGET_GROUPS'
    | null;
  incompleteTeams: TeamSubmissionStatusDto[];
  sentGroupCount: number;
  message: string | null;
}

function formatDdMmYyyy(isoDate: string): string {
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}/${isoDate.slice(0, 4)}`;
}

function formatDdMm(isoDate: string): string {
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}`;
}

export function formatWorkReportDeadlineAlertMessage(params: {
  alertDate: string;
  nextDate: string;
  deadlineTime: string;
  incompleteTeams: TeamSubmissionStatusDto[];
}): string {
  const dateLabel = formatDdMmYyyy(params.alertDate);
  const nextDateLabel = formatDdMm(params.nextDate);
  const lines: string[] = [
    `⏰ CẢNH BÁO ĐẾN HẠN NỘP BÁO CÁO & KẾ HOẠCH (${params.deadlineTime} - ${dateLabel})`,
    '',
    `Các tổ sau chưa hoàn thành đủ Báo cáo ngày ${formatDdMm(params.alertDate)} và Kế hoạch ngày ${nextDateLabel}:`,
  ];

  params.incompleteTeams.forEach((t, idx) => {
    const parts: string[] = [
      t.hasReport ? '✅ Đã nộp Báo cáo ngày' : '❌ Chưa nộp Báo cáo ngày',
      t.hasPlan
        ? `✅ Đã nộp Kế hoạch ngày ${nextDateLabel}`
        : `❌ Chưa nộp Kế hoạch ngày ${nextDateLabel}`,
    ];
    lines.push(`${idx + 1}. ${t.teamLabel}: ${parts.join(' | ')}`);
  });

  lines.push('');
  lines.push(
    `Vui lòng khẩn trương gửi lên nhóm. Nộp sau ${params.deadlineTime} sẽ ghi nhận thời gian nộp muộn (phút, giây)!`,
  );
  return lines.join('\n');
}

export class WorkReportDeadlineScheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private bootTimer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(
    private readonly deps: {
      workReports: WorkReportService;
      workReportRepo: WorkReportRepository;
      zaloGroups: ZaloGroupRepository;
      zaloBots: ZaloBotRepository;
      zaloBotManager: ZaloBotManager;
      audit: AuditService;
      clock: Clock;
      businessTimezone: string;
      pollIntervalMs?: number;
      logger?: FastifyBaseLogger;
    },
  ) {}

  start(): void {
    if (this.timer) return;
    const pollMs = this.deps.pollIntervalMs ?? 5_000;
    this.bootTimer = setTimeout(() => {
      this.bootTimer = null;
      void this.tick();
    }, 3_000);
    this.bootTimer.unref?.();

    this.timer = setInterval(() => {
      void this.tick();
    }, pollMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.bootTimer) {
      clearTimeout(this.bootTimer);
      this.bootTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.checkAndSendAlert({ force: false, ctx: SYSTEM_ACTOR });
    } catch (err) {
      this.deps.logger?.error(
        { err: err instanceof Error ? err.message : String(err) },
        'WorkReportDeadlineScheduler tick failed',
      );
    } finally {
      this.running = false;
    }
  }

  async checkAndSendAlert(options?: {
    force?: boolean;
    now?: Date;
    ctx?: ActorContext;
  }): Promise<WorkReportDeadlineAlertCheckResult> {
    const force = Boolean(options?.force);
    const now = options?.now ?? this.deps.clock.now();
    const ctx = options?.ctx ?? SYSTEM_ACTOR;

    const settings = await this.deps.workReports.getDeadlineSettings();
    const todayIso = todayIn(this.deps.businessTimezone, now);
    const nextIso = addDaysIso(todayIso, 1);

    if (!force && !settings.enabled) {
      return {
        alertDate: todayIso,
        deadlineTime: settings.deadlineTime,
        enabled: settings.enabled,
        triggered: false,
        skippedReason: 'DISABLED',
        incompleteTeams: [],
        sentGroupCount: 0,
        message: null,
      };
    }

    const deadlineMs = zonedWallTimeToUtcMs(
      todayIso,
      settings.deadlineTime,
      this.deps.businessTimezone,
    );
    const elapsedMs = now.getTime() - deadlineMs;

    if (!force && elapsedMs < 0) {
      return {
        alertDate: todayIso,
        deadlineTime: settings.deadlineTime,
        enabled: settings.enabled,
        triggered: false,
        skippedReason: 'BEFORE_DEADLINE',
        incompleteTeams: [],
        sentGroupCount: 0,
        message: null,
      };
    }

    if (!force && elapsedMs > MAX_AUTO_CATCHUP_MS) {
      return {
        alertDate: todayIso,
        deadlineTime: settings.deadlineTime,
        enabled: settings.enabled,
        triggered: false,
        skippedReason: 'PAST_WINDOW',
        incompleteTeams: [],
        sentGroupCount: 0,
        message: null,
      };
    }

    if (!force) {
      const existing = await this.deps.workReportRepo.findDeadlineAlert(todayIso, settings.deadlineTime);
      if (existing) {
        return {
          alertDate: todayIso,
          deadlineTime: settings.deadlineTime,
          enabled: settings.enabled,
          triggered: false,
          skippedReason: 'ALREADY_SENT',
          incompleteTeams: [],
          sentGroupCount: existing.sent_group_count,
          message: null,
        };
      }
    }

    const statuses = await this.deps.workReports.getTeamSubmissionStatuses(todayIso);
    const incompleteTeams = statuses.filter((s) => !s.isComplete);

    if (incompleteTeams.length === 0) {
      if (!force) {
        await this.deps.workReportRepo.upsertDeadlineAlert({
          id: newId(),
          alertDate: todayIso,
          deadlineTime: settings.deadlineTime,
          incompleteTeamsJson: JSON.stringify([]),
          sentGroupCount: 0,
          sentAt: now.toISOString(),
        });
      }
      return {
        alertDate: todayIso,
        deadlineTime: settings.deadlineTime,
        enabled: settings.enabled,
        triggered: false,
        skippedReason: 'ALL_TEAMS_COMPLETE',
        incompleteTeams: [],
        sentGroupCount: 0,
        message: null,
      };
    }

    const message = formatWorkReportDeadlineAlertMessage({
      alertDate: todayIso,
      nextDate: nextIso,
      deadlineTime: settings.deadlineTime,
      incompleteTeams,
    });

    const targetGroups = (await this.deps.zaloGroups.list({ isActive: true })).filter(
      (g) => g.groupType === 'WORK_REPORT' || g.groupType === 'BOTH',
    );

    if (targetGroups.length === 0) {
      return {
        alertDate: todayIso,
        deadlineTime: settings.deadlineTime,
        enabled: settings.enabled,
        triggered: false,
        skippedReason: 'NO_TARGET_GROUPS',
        incompleteTeams,
        sentGroupCount: 0,
        message,
      };
    }

    const activeBots = await this.deps.zaloBots.list({ isActive: true });
    const fallbackWorkBot =
      activeBots.find((b) => b.botScope === 'WORK_REPORT') ??
      activeBots.find((b) => b.botScope === 'BOTH') ??
      (await this.deps.zaloBotManager.getDefaultBot());

    let sentGroupCount = 0;
    const chunks = splitZaloMessageChunks(message);

    for (const group of targetGroups) {
      const bot =
        (group.botId ? await this.deps.zaloBotManager.getBot(group.botId) : null) ??
        fallbackWorkBot;
      if (bot && (!bot.isActive || bot.mode === 'disabled')) {
        continue;
      }
      const client = await this.deps.zaloBotManager.getClient(bot?.id);
      try {
        for (const chunk of chunks) {
          await client.sendMessage({ chat_id: group.zaloGroupId, text: chunk });
        }
        sentGroupCount += 1;
      } catch (err) {
        this.deps.logger?.warn(
          {
            groupId: group.id,
            zaloGroupId: group.zaloGroupId,
            botId: bot?.id ?? null,
            err: err instanceof Error ? err.message : String(err),
          },
          'Failed to send work report deadline alert to Zalo group',
        );
      }
    }

    if (sentGroupCount > 0) {
      await this.deps.workReportRepo.upsertDeadlineAlert({
        id: newId(),
        alertDate: todayIso,
        deadlineTime: settings.deadlineTime,
        incompleteTeamsJson: JSON.stringify(
          incompleteTeams.map((t) => ({
            teamKey: t.teamKey,
            hasReport: t.hasReport,
            hasPlan: t.hasPlan,
          })),
        ),
        sentGroupCount,
        sentAt: now.toISOString(),
      });

      await this.deps.audit.record(
        ctx,
        AUDIT_ACTIONS.WORK_REPORT_DEADLINE_ALERT_SENT,
        { type: 'work_report_deadline_alert', id: `${todayIso}_${settings.deadlineTime}` },
        {
          alertDate: todayIso,
          deadlineTime: settings.deadlineTime,
          force,
          sentGroupCount,
          incompleteTeamKeys: incompleteTeams.map((t) => t.teamKey),
        },
      );
    }

    return {
      alertDate: todayIso,
      deadlineTime: settings.deadlineTime,
      enabled: settings.enabled,
      triggered: sentGroupCount > 0,
      skippedReason: sentGroupCount > 0 ? null : 'NO_TARGET_GROUPS',
      incompleteTeams,
      sentGroupCount,
      message,
    };
  }
}
