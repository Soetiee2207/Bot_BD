import type { AppConfig } from './config/env.js';
import type { Db } from './database/connection.js';
import type { ZaloBot } from './domain/entities.js';
import {
  ZaloBotClient,
  createDisabledZaloClient,
} from './integrations/zalo/zalo.client.js';
import { bootstrapDefaultBotFromEnv } from './integrations/zalo/zalo.bootstrap.js';
import { ZaloBotManager } from './integrations/zalo/zalo.bot-manager.js';
import { ZaloEventRouter } from './integrations/zalo/zalo.event-router.js';
import { ZaloInboxWorker } from './integrations/zalo/zalo.inbox-worker.js';
import { ZaloRelayPuller } from './integrations/zalo/zalo.relay-puller.js';
import { BotTemplateRenderer } from './integrations/zalo/zalo.templates.js';
import type { ZaloClientPort } from './integrations/zalo/zalo.types.js';
import { GoogleSheetsClient } from './integrations/google-sheets/google-sheets.client.js';
import { GoogleSheetsSyncRunner } from './integrations/google-sheets/google-sheets.runner.js';
import { GoogleSheetsSyncService } from './integrations/google-sheets/google-sheets.sync.js';
import {
  GoogleSheetsApiError,
  type GoogleSheetsClientPort,
} from './integrations/google-sheets/google-sheets.types.js';
import { AdminUserRepository, AuditLogRepository, SessionRepository } from './repositories/auth.repository.js';
import { EmployeeRepository } from './repositories/employee.repository.js';
import { LeaveBalanceRepository } from './repositories/leave-balance.repository.js';
import { LeaveRequestRepository } from './repositories/leave-request.repository.js';
import { OvertimeRepository } from './repositories/overtime.repository.js';
import { ZaloGroupRepository } from './repositories/zalo-group.repository.js';
import { ZaloInboxRepository } from './repositories/zalo-inbox.repository.js';
import { ZaloBotRepository } from './repositories/zalo-bot.repository.js';
import { BotTemplateRepository } from './repositories/bot-template.repository.js';
import { WeeklyReportRepository } from './repositories/weekly-report.repository.js';
import { WorkReportRepository } from './repositories/work-report.repository.js';
import { WorkScheduleRepository } from './repositories/work-schedule.repository.js';
import { WeeklyReportScheduler } from './integrations/weekly-reports/weekly-report.scheduler.js';
import { WeeklyReportService } from './integrations/weekly-reports/weekly-report.service.js';
import { systemClock, type Clock } from './shared/clock.js';
import { AdminUserService } from './services/admin-user.service.js';
import { AuditService } from './services/audit.service.js';
import { AuthService } from './services/auth.service.js';
import { EmployeeService } from './services/employee.service.js';
import { LeaveApprovalService } from './services/leave-approval.service.js';
import { LeaveBalanceService } from './services/leave-balance.service.js';
import { LeaveRequestService } from './services/leave-request.service.js';
import { OvertimeService } from './services/overtime.service.js';
import { WorkReportService } from './services/work-report.service.js';
import { WorkScheduleService } from './services/work-schedule.service.js';
import { ZaloBotService } from './services/zalo-bot.service.js';
import { ZaloGroupService } from './services/zalo-group.service.js';

export interface AppContainer {
  db: Db;
  config: AppConfig;
  clock: Clock;
  repositories: {
    employees: EmployeeRepository;
    balances: LeaveBalanceRepository;
    leaveRequests: LeaveRequestRepository;
    overtime: OvertimeRepository;
    admins: AdminUserRepository;
    sessions: SessionRepository;
    auditLogs: AuditLogRepository;
    zaloGroups: ZaloGroupRepository;
    zaloInbox: ZaloInboxRepository;
    zaloBots: ZaloBotRepository;
    botTemplates: BotTemplateRepository;
    weeklyReports: WeeklyReportRepository;
    workReports: WorkReportRepository;
    workSchedules: WorkScheduleRepository;
  };
  services: {
    audit: AuditService;
    auth: AuthService;
    adminUsers: AdminUserService;
    balances: LeaveBalanceService;
    employees: EmployeeService;
    leaveRequests: LeaveRequestService;
    approvals: LeaveApprovalService;
    overtime: OvertimeService;
    workReports: WorkReportService;
    workSchedules: WorkScheduleService;
    zaloGroups: ZaloGroupService;
    zaloBots: ZaloBotService;
  };
  integrations: {
    zaloClient: ZaloClientPort;
    zaloBotManager: ZaloBotManager;
    templateRenderer: BotTemplateRenderer;
    zaloRouter: ZaloEventRouter;
    zaloWorker: ZaloInboxWorker;
    zaloRelayPuller: ZaloRelayPuller | null;
    googleSheetsClient: GoogleSheetsClientPort;
    googleSheetsSync: GoogleSheetsSyncService;
    googleSheetsRunner: GoogleSheetsSyncRunner | null;
    weeklyReports: WeeklyReportService;
    weeklyReportScheduler: WeeklyReportScheduler | null;
  };
}

function createDisabledGoogleSheetsClient(): GoogleSheetsClientPort {
  const fail = (): never => {
    throw new GoogleSheetsApiError('Google Sheets integration is disabled (GOOGLE_SHEETS_ENABLED=false)', {
      retryable: false,
    });
  };
  return {
    getSpreadsheetSheets: fail,
    addSheets: fail,
    clearRanges: fail,
    batchUpdateValues: fail,
  };
}

export function createContainer(
  db: Db,
  config: AppConfig,
  clock: Clock = systemClock,
  deps?: {
    zaloClient?: ZaloClientPort;
    zaloClientFactory?: (bot: ZaloBot, decryptedToken: string) => ZaloClientPort;
    googleSheetsClient?: GoogleSheetsClientPort;
  },
): AppContainer {
  const employeesRepo = new EmployeeRepository(db);
  const balancesRepo = new LeaveBalanceRepository(db);
  const leaveRequestsRepo = new LeaveRequestRepository(db);
  const overtimeRepo = new OvertimeRepository(db);
  const adminsRepo = new AdminUserRepository(db);
  const sessionsRepo = new SessionRepository(db);
  const auditLogsRepo = new AuditLogRepository(db);
  const zaloGroupsRepo = new ZaloGroupRepository(db);
  const zaloInboxRepo = new ZaloInboxRepository(db);
  const zaloBotsRepo = new ZaloBotRepository(db);
  const botTemplatesRepo = new BotTemplateRepository(db);
  const weeklyReportsRepo = new WeeklyReportRepository(db);
  const workReportsRepo = new WorkReportRepository(db);
  const workSchedulesRepo = new WorkScheduleRepository(db);

  bootstrapDefaultBotFromEnv(db, zaloBotsRepo, zaloGroupsRepo, config, clock);

  const audit = new AuditService(auditLogsRepo, clock);
  const auth = new AuthService(db, adminsRepo, sessionsRepo, audit, clock, config.sessionTtlMs);
  const adminUsers = new AdminUserService(
    db,
    adminsRepo,
    sessionsRepo,
    employeesRepo,
    zaloBotsRepo,
    audit,
    clock,
    workSchedulesRepo,
  );
  const balances = new LeaveBalanceService(db, balancesRepo, employeesRepo, audit, clock);
  const employees = new EmployeeService(db, employeesRepo, balances, audit, clock);
  const workSchedules = new WorkScheduleService(
    db,
    workSchedulesRepo,
    employeesRepo,
    leaveRequestsRepo,
    audit,
    clock,
    {
      storageDir: config.workSchedule.storageDir,
      businessTimezone: config.businessTimezone,
    },
  );
  const overtime = new OvertimeService(db, overtimeRepo, employeesRepo, audit, clock);
  const leaveRequests = new LeaveRequestService(
    db,
    leaveRequestsRepo,
    employees,
    audit,
    clock,
    {
      maxRangeDays: config.maxLeaveRangeDays,
      businessTimezone: config.businessTimezone,
    },
    balances,
    workSchedules,
    overtime,
  );
  const approvals = new LeaveApprovalService(
    db,
    leaveRequestsRepo,
    balances,
    audit,
    clock,
    employeesRepo,
    workSchedules,
    overtime,
  );
  const workReportsService = new WorkReportService(
    db,
    workReportsRepo,
    employeesRepo,
    leaveRequestsRepo,
    audit,
    clock,
    {
      storageDir: config.workReport?.storageDir ?? './data/work-reports',
      businessTimezone: config.businessTimezone,
    },
  );
  const zaloGroups = new ZaloGroupService(db, zaloGroupsRepo, audit, clock, zaloBotsRepo);

  const zaloClient: ZaloClientPort =
    deps?.zaloClient ??
    (config.zalo.mode !== 'disabled' && config.zalo.botToken
      ? new ZaloBotClient({
          token: config.zalo.botToken,
          apiTimeoutMs: config.zalo.apiTimeoutMs,
        })
      : createDisabledZaloClient());

  const templateRenderer = new BotTemplateRenderer(botTemplatesRepo);

  let zaloBotManager!: ZaloBotManager;
  const botNames = config.zalo.botName ? [config.zalo.botName] : [];
  const zaloRouter = new ZaloEventRouter({
    zaloClient,
    zaloGroups,
    employees,
    leaveRequests,
    balances,
    overtime,
    workReports: workReportsService,
    inbox: zaloInboxRepo,
    clock,
    businessTimezone: config.businessTimezone,
    botNames,
    autoRegisterGroups: config.zalo.autoRegisterGroups,
    templateRenderer,
  });

  const zaloWorker = new ZaloInboxWorker(zaloInboxRepo, zaloRouter, clock, {
    pollIntervalMs: config.zalo.inboxPollIntervalMs,
  });

  zaloBotManager = new ZaloBotManager({
    zaloBots: zaloBotsRepo,
    zaloInbox: zaloInboxRepo,
    zaloWorker,
    clock,
    config,
    overrideDefaultClient: zaloClient,
    isExplicitOverrideClient: Boolean(deps?.zaloClient),
    clientFactory: deps?.zaloClientFactory,
  });
  zaloBotManager.syncLoadedBots();
  zaloRouter.setBotManager(zaloBotManager);

  const zaloBots = new ZaloBotService(
    db,
    zaloBotsRepo,
    botTemplatesRepo,
    zaloBotManager,
    templateRenderer,
    audit,
    clock,
    config,
  );

  const zaloRelayPuller =
    config.zalo.relayUrl && config.zalo.relayApiKey
      ? new ZaloRelayPuller(zaloInboxRepo, zaloWorker, zaloBotManager, clock, {
          relayUrl: config.zalo.relayUrl,
          apiKey: config.zalo.relayApiKey,
          pollIntervalMs: config.zalo.relayPollIntervalMs ?? 5000,
          maxAttempts: config.zalo.inboxMaxAttempts,
        })
      : null;

  const googleSheetsClient: GoogleSheetsClientPort =
    deps?.googleSheetsClient ??
    (config.googleSheets.enabled &&
    config.googleSheets.serviceAccountEmail &&
    config.googleSheets.serviceAccountPrivateKey
      ? new GoogleSheetsClient({
          serviceAccountEmail: config.googleSheets.serviceAccountEmail,
          privateKey: config.googleSheets.serviceAccountPrivateKey,
          timeoutMs: config.googleSheets.timeoutMs,
        })
      : createDisabledGoogleSheetsClient());

  const googleSheetsSync = new GoogleSheetsSyncService(db, googleSheetsClient, audit, clock, {
    enabled: config.googleSheets.enabled,
    spreadsheetId: config.googleSheets.spreadsheetId,
    businessTimezone: config.businessTimezone,
  });

  const googleSheetsRunner =
    config.googleSheets.enabled && config.googleSheets.syncIntervalMs > 0
      ? new GoogleSheetsSyncRunner(googleSheetsSync, config.googleSheets.syncIntervalMs)
      : null;

  const weeklyReports = new WeeklyReportService(
    db,
    weeklyReportsRepo,
    employeesRepo,
    leaveRequestsRepo,
    audit,
    clock,
    {
      enabled: config.weeklyReport.enabled,
      storageDir: config.weeklyReport.storageDir,
      retentionMonths: config.weeklyReport.retentionMonths,
      businessTimezone: config.businessTimezone,
    },
  );

  const weeklyReportScheduler = config.weeklyReport.enabled
    ? new WeeklyReportScheduler(weeklyReports, config.weeklyReport.schedulerPollMs)
    : null;

  return {
    db,
    config,
    clock,
    repositories: {
      employees: employeesRepo,
      balances: balancesRepo,
      leaveRequests: leaveRequestsRepo,
      overtime: overtimeRepo,
      admins: adminsRepo,
      sessions: sessionsRepo,
      auditLogs: auditLogsRepo,
      zaloGroups: zaloGroupsRepo,
      zaloInbox: zaloInboxRepo,
      zaloBots: zaloBotsRepo,
      botTemplates: botTemplatesRepo,
      weeklyReports: weeklyReportsRepo,
      workReports: workReportsRepo,
      workSchedules: workSchedulesRepo,
    },
    services: {
      audit,
      auth,
      adminUsers,
      balances,
      employees,
      leaveRequests,
      approvals,
      overtime,
      workReports: workReportsService,
      workSchedules,
      zaloGroups,
      zaloBots,
    },
    integrations: {
      zaloClient,
      zaloBotManager,
      templateRenderer,
      zaloRouter,
      zaloWorker,
      zaloRelayPuller,
      googleSheetsClient,
      googleSheetsSync,
      googleSheetsRunner,
      weeklyReports,
      weeklyReportScheduler,
    },
  };
}
