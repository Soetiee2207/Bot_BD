import type { AppConfig } from './config/env.js';
import type { Db } from './database/connection.js';
import { ZaloApiError, ZaloBotClient } from './integrations/zalo/zalo.client.js';
import { ZaloEventRouter } from './integrations/zalo/zalo.event-router.js';
import { ZaloInboxWorker } from './integrations/zalo/zalo.inbox-worker.js';
import { ZaloPollingRunner } from './integrations/zalo/zalo.polling.js';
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
import { ZaloGroupRepository } from './repositories/zalo-group.repository.js';
import { ZaloInboxRepository } from './repositories/zalo-inbox.repository.js';
import { WeeklyReportRepository } from './repositories/weekly-report.repository.js';
import { WeeklyReportScheduler } from './integrations/weekly-reports/weekly-report.scheduler.js';
import { WeeklyReportService } from './integrations/weekly-reports/weekly-report.service.js';
import { systemClock, type Clock } from './shared/clock.js';
import { AuditService } from './services/audit.service.js';
import { AuthService } from './services/auth.service.js';
import { EmployeeService } from './services/employee.service.js';
import { LeaveApprovalService } from './services/leave-approval.service.js';
import { LeaveBalanceService } from './services/leave-balance.service.js';
import { LeaveRequestService } from './services/leave-request.service.js';
import { ZaloGroupService } from './services/zalo-group.service.js';

export interface AppContainer {
  db: Db;
  config: AppConfig;
  clock: Clock;
  repositories: {
    employees: EmployeeRepository;
    balances: LeaveBalanceRepository;
    leaveRequests: LeaveRequestRepository;
    admins: AdminUserRepository;
    sessions: SessionRepository;
    auditLogs: AuditLogRepository;
    zaloGroups: ZaloGroupRepository;
    zaloInbox: ZaloInboxRepository;
    weeklyReports: WeeklyReportRepository;
  };
  services: {
    audit: AuditService;
    auth: AuthService;
    balances: LeaveBalanceService;
    employees: EmployeeService;
    leaveRequests: LeaveRequestService;
    approvals: LeaveApprovalService;
    zaloGroups: ZaloGroupService;
  };
  integrations: {
    zaloClient: ZaloClientPort;
    zaloRouter: ZaloEventRouter;
    zaloWorker: ZaloInboxWorker;
    zaloPolling: ZaloPollingRunner | null;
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

function createDisabledZaloClient(): ZaloClientPort {
  const fail = (): never => {
    throw new ZaloApiError('Zalo integration is disabled (ZALO_MODE=disabled)', {
      retryable: false,
    });
  };
  return {
    getMe: fail,
    getUpdates: fail,
    sendMessage: fail,
    setWebhook: fail,
    deleteWebhook: fail,
  };
}

export function createContainer(
  db: Db,
  config: AppConfig,
  clock: Clock = systemClock,
  deps?: { zaloClient?: ZaloClientPort; googleSheetsClient?: GoogleSheetsClientPort },
): AppContainer {
  const employeesRepo = new EmployeeRepository(db);
  const balancesRepo = new LeaveBalanceRepository(db);
  const leaveRequestsRepo = new LeaveRequestRepository(db);
  const adminsRepo = new AdminUserRepository(db);
  const sessionsRepo = new SessionRepository(db);
  const auditLogsRepo = new AuditLogRepository(db);
  const zaloGroupsRepo = new ZaloGroupRepository(db);
  const zaloInboxRepo = new ZaloInboxRepository(db);
  const weeklyReportsRepo = new WeeklyReportRepository(db);

  const audit = new AuditService(auditLogsRepo, clock);
  const auth = new AuthService(db, adminsRepo, sessionsRepo, audit, clock, config.sessionTtlMs);
  const balances = new LeaveBalanceService(db, balancesRepo, employeesRepo, audit, clock);
  const employees = new EmployeeService(db, employeesRepo, balances, audit, clock);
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
  );
  const approvals = new LeaveApprovalService(
    db,
    leaveRequestsRepo,
    balances,
    audit,
    clock,
    employeesRepo,
  );
  const zaloGroups = new ZaloGroupService(db, zaloGroupsRepo, audit, clock);

  const zaloClient: ZaloClientPort =
    deps?.zaloClient ??
    (config.zalo.mode !== 'disabled' && config.zalo.botToken
      ? new ZaloBotClient({
          token: config.zalo.botToken,
          apiTimeoutMs: config.zalo.apiTimeoutMs,
        })
      : createDisabledZaloClient());

  const botNames = config.zalo.botName ? [config.zalo.botName] : [];
  const zaloRouter = new ZaloEventRouter({
    zaloClient,
    zaloGroups,
    employees,
    leaveRequests,
    balances,
    inbox: zaloInboxRepo,
    clock,
    businessTimezone: config.businessTimezone,
    botNames,
  });

  const zaloWorker = new ZaloInboxWorker(zaloInboxRepo, zaloRouter, clock, {
    pollIntervalMs: config.zalo.inboxPollIntervalMs,
  });

  const zaloPolling =
    config.zalo.mode === 'polling'
      ? new ZaloPollingRunner(zaloClient, zaloInboxRepo, zaloWorker, clock, {
          timeoutSeconds: config.zalo.pollingTimeoutSeconds,
          maxAttempts: config.zalo.inboxMaxAttempts,
          secretsToRedact: [config.zalo.botToken, config.zalo.webhookSecret],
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
      admins: adminsRepo,
      sessions: sessionsRepo,
      auditLogs: auditLogsRepo,
      zaloGroups: zaloGroupsRepo,
      zaloInbox: zaloInboxRepo,
      weeklyReports: weeklyReportsRepo,
    },
    services: {
      audit,
      auth,
      balances,
      employees,
      leaveRequests,
      approvals,
      zaloGroups,
    },
    integrations: {
      zaloClient,
      zaloRouter,
      zaloWorker,
      zaloPolling,
      googleSheetsClient,
      googleSheetsSync,
      googleSheetsRunner,
      weeklyReports,
      weeklyReportScheduler,
    },
  };
}
