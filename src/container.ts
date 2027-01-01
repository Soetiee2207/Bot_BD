import path from 'node:path';
import type { AppConfig } from './config/env.js';
import { wrapSqliteDb, type AsyncDb } from './database/async-db.js';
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
import { ShiftRuleRepository } from './repositories/shift-rule.repository.js';
import { HrmLockRepository } from './repositories/hrm-lock.repository.js';
import { SyncRepository } from './repositories/sync.repository.js';
import { ZaloGroupRepository } from './repositories/zalo-group.repository.js';
import { ZaloInboxRepository } from './repositories/zalo-inbox.repository.js';
import { ZaloBotRepository } from './repositories/zalo-bot.repository.js';
import { BotTemplateRepository } from './repositories/bot-template.repository.js';
import { WeeklyReportRepository } from './repositories/weekly-report.repository.js';
import { WeeklyMaintenanceRepository } from './repositories/weekly-maintenance.repository.js';
import { WorkReportRepository } from './repositories/work-report.repository.js';
import { WorkScheduleRepository } from './repositories/work-schedule.repository.js';
import { TimesheetRepository } from './repositories/timesheet.repository.js';
import { BackupService } from './integrations/backup/backup.service.js';
import { DailyMaintenanceScheduler } from './integrations/backup/daily-maintenance.scheduler.js';
import { CloudflareTunnelService } from './integrations/tunnel/cloudflare-tunnel.service.js';
import {
  GoogleDriveClient,
  type GoogleDriveClientPort,
} from './integrations/google-drive/google-drive.client.js';
import {
  createTemplateStorageAdapter,
  type FileStorageAdapter,
} from './integrations/storage/file-storage.adapter.js';
import { getWorkScheduleWeekRangeForDate } from './integrations/work-schedules/work-schedule.calendar.js';
import { addDaysIso, todayIn } from './domain/calendar.js';
import { WeeklyReportScheduler } from './integrations/weekly-reports/weekly-report.scheduler.js';
import { WeeklyReportService } from './integrations/weekly-reports/weekly-report.service.js';
import { WorkReportDeadlineScheduler } from './integrations/work-reports/work-report-deadline.scheduler.js';
import { systemClock, type Clock } from './shared/clock.js';
import { AdminUserService } from './services/admin-user.service.js';
import { AuditService } from './services/audit.service.js';
import { AuthService } from './services/auth.service.js';
import { EmployeeService } from './services/employee.service.js';
import { LeaveApprovalService } from './services/leave-approval.service.js';
import { LeaveBalanceService } from './services/leave-balance.service.js';
import { LeaveLedgerService } from './services/leave-ledger.service.js';
import { LeaveRequestService } from './services/leave-request.service.js';
import { OvertimeService } from './services/overtime.service.js';
import { RealtimeBus, topicsForAuditAction } from './services/realtime.service.js';
import { ShiftRuleService } from './services/shift-rule.service.js';
import { HrmLockService } from './services/hrm-lock.service.js';
import { HrmSyncClient } from './integrations/hrm-sync/hrm-sync.client.js';
import { HrmSyncService } from './integrations/hrm-sync/hrm-sync.service.js';
import { HrmSyncWorker } from './integrations/hrm-sync/hrm-sync.worker.js';
import { TimesheetService } from './services/timesheet.service.js';
import { WeeklyMaintenanceService } from './services/weekly-maintenance.service.js';
import { WorkReportService } from './services/work-report.service.js';
import { WorkScheduleService } from './services/work-schedule.service.js';
import { ZaloBotService } from './services/zalo-bot.service.js';
import { ZaloGroupService } from './services/zalo-group.service.js';

export interface AppContainer {
  db: AsyncDb;
  asyncDb: AsyncDb;
  config: AppConfig;
  clock: Clock;
  bootstrapDefaultBot: () => Promise<ZaloBot | null>;
  init: () => Promise<void>;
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
    weeklyMaintenance: WeeklyMaintenanceRepository;
    workReports: WorkReportRepository;
    workSchedules: WorkScheduleRepository;
    timesheets: TimesheetRepository;
    shiftRules: ShiftRuleRepository;
    hrmLocks: HrmLockRepository;
    sync: SyncRepository;
  };
  services: {
    audit: AuditService;
    auth: AuthService;
    adminUsers: AdminUserService;
    balances: LeaveBalanceService;
    leaveLedger: LeaveLedgerService;
    employees: EmployeeService;
    leaveRequests: LeaveRequestService;
    approvals: LeaveApprovalService;
    overtime: OvertimeService;
    realtime: RealtimeBus;
    shiftRules: ShiftRuleService;
    hrmLocks: HrmLockService;
    timesheets: TimesheetService;
    weeklyMaintenance: WeeklyMaintenanceService;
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
    workReportDeadlineScheduler: WorkReportDeadlineScheduler;
    backup: BackupService;
    templateStorage: FileStorageAdapter;
    hrmSync: HrmSyncService;
    hrmSyncWorker: HrmSyncWorker;
    syncAllTablesToDrive: (ctx?: { actorType: string; adminId?: string | null }) => Promise<{
      enabled: boolean;
      syncedCount: number;
      files: string[];
      errors: Array<{ target: string; message: string }>;
      syncedAt: string;
    }>;
    dailyMaintenanceScheduler: DailyMaintenanceScheduler | null;
    publicTunnel: CloudflareTunnelService;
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
  dbInput: Db | AsyncDb,
  config: AppConfig,
  clock: Clock = systemClock,
  deps?: {
    zaloClient?: ZaloClientPort;
    zaloClientFactory?: (bot: ZaloBot, decryptedToken: string) => ZaloClientPort;
    googleSheetsClient?: GoogleSheetsClientPort;
    googleDriveClient?: GoogleDriveClientPort | null;
    hrmSyncClient?: HrmSyncClient | null;
  },
): AppContainer {
  const db: AsyncDb = 'dialect' in dbInput ? dbInput : wrapSqliteDb(dbInput);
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
  const weeklyMaintenanceRepo = new WeeklyMaintenanceRepository(db);
  const workReportsRepo = new WorkReportRepository(db);
  const workSchedulesRepo = new WorkScheduleRepository(db);
  const timesheetsRepo = new TimesheetRepository(db);
  const shiftRulesRepo = new ShiftRuleRepository(db);
  const hrmLockRepo = new HrmLockRepository(db);
  const syncRepo = new SyncRepository(db);

  const audit = new AuditService(auditLogsRepo, clock);
  const hrmLocks = new HrmLockService(hrmLockRepo, audit, clock, config.businessTimezone);
  const realtime = new RealtimeBus();
  audit.setOnRecordHook((action) => {
    const topics = topicsForAuditAction(action);
    if (topics.length > 0) {
      db.afterCommit(() => realtime.publish(topics));
    }
  });

  const workReportStorageDir = config.workReport?.storageDir ?? './data/work-reports';
  const timesheetStorageDir = config.timesheet?.storageDir ?? './data/timesheets';
  const weeklyMaintenanceStorageDir =
    config.weeklyMaintenance?.storageDir ?? './data/weekly-maintenance';
  const aiCfg = config.ai ?? {
    apiBaseUrl: 'https://openrouter.ai/api/v1',
    apiKey: null,
    model: 'z-ai/glm-latest:free',
    fallbackModels: [],
    timeoutMs: 45_000,
  };
  const backupCfg = config.backup ?? {
    enabled: false,
    storageDir: './data/backups',
    dailyHour: 23,
    dbRetentionDays: 30,
    schedulerPollMs: 600_000,
    workReportFileRetentionDays: 30,
    yearlyFileGraceDays: 31,
    keepDriveOnCleanup: false,
    googleDriveSyncDir: null,
    googleDriveApi: {
      enabled: false,
      folderId: null,
      clientId: null,
      clientSecret: null,
      refreshToken: null,
      timeoutMs: 30_000,
    },
  };

  const driveClient: GoogleDriveClientPort | null =
    deps?.googleDriveClient !== undefined
      ? deps.googleDriveClient
      : backupCfg.googleDriveApi.enabled &&
          backupCfg.googleDriveApi.folderId &&
          backupCfg.googleDriveApi.clientId &&
          backupCfg.googleDriveApi.clientSecret &&
          backupCfg.googleDriveApi.refreshToken
        ? new GoogleDriveClient({
            clientId: backupCfg.googleDriveApi.clientId,
            clientSecret: backupCfg.googleDriveApi.clientSecret,
            refreshToken: backupCfg.googleDriveApi.refreshToken,
            timeoutMs: backupCfg.googleDriveApi.timeoutMs,
          })
        : null;

  const templateStorage: FileStorageAdapter = createTemplateStorageAdapter({
    provider: config.storage?.provider ?? 'local',
    localRootDir: path.resolve(config.workSchedule.storageDir, '..'),
    supabaseUrl: config.storage?.supabaseUrl ?? null,
    supabaseServiceRoleKey: config.storage?.supabaseServiceRoleKey ?? null,
    supabaseBucket: config.storage?.supabaseBucket ?? 'bot-baoduong-templates',
  });

  const backupService = new BackupService(
    db,
    audit,
    clock,
    {
      enabled: backupCfg.enabled,
      storageDir: backupCfg.storageDir,
      dailyHour: backupCfg.dailyHour,
      dbRetentionDays: backupCfg.dbRetentionDays,
      workReportFileRetentionDays: backupCfg.workReportFileRetentionDays,
      yearlyFileGraceDays: backupCfg.yearlyFileGraceDays,
      keepDriveOnCleanup: backupCfg.keepDriveOnCleanup,
      businessTimezone: config.businessTimezone,
      workScheduleStorageDir: config.workSchedule.storageDir,
      workReportStorageDir,
      timesheetStorageDir,
      googleDriveSyncDir: backupCfg.googleDriveSyncDir,
      googleDriveApiEnabled: backupCfg.googleDriveApi.enabled,
      googleDriveFolderId: backupCfg.googleDriveApi.folderId,
    },
    driveClient,
  );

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
    (adminId) => auth.invalidateAdmin(adminId),
  );
  const balances = new LeaveBalanceService(db, balancesRepo, employeesRepo, audit, clock);
  const shiftRules = new ShiftRuleService(db, shiftRulesRepo, employeesRepo, audit, clock);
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
    overtimeRepo,
    backupService,
    templateStorage,
    shiftRules,
    hrmLocks,
  );
  const leaveLedger = new LeaveLedgerService(
    db,
    employeesRepo,
    leaveRequestsRepo,
    workSchedulesRepo,
    workSchedules,
    audit,
    clock,
    shiftRules,
  );
  const overtime = new OvertimeService(db, overtimeRepo, employeesRepo, audit, clock, hrmLocks);
  const timesheets = new TimesheetService(
    db,
    timesheetsRepo,
    employeesRepo,
    leaveRequestsRepo,
    overtimeRepo,
    workSchedulesRepo,
    audit,
    clock,
    {
      storageDir: timesheetStorageDir,
      businessTimezone: config.businessTimezone,
    },
    backupService,
    templateStorage,
    shiftRules,
    hrmLocks,
  );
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
    hrmLocks,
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
    hrmLocks,
  );
  const workReportsService = new WorkReportService(
    db,
    workReportsRepo,
    employeesRepo,
    leaveRequestsRepo,
    audit,
    clock,
    {
      storageDir: workReportStorageDir,
      businessTimezone: config.businessTimezone,
    },
    workSchedules,
    backupService,
    templateStorage,
  );

  // 3-way synchronization hooks:
  // 1) Overtime created/updated/deleted -> WorkSchedule + Timesheet
  overtime.setSyncHook((employeeId, dates) => {
    for (const d of dates) {
      workSchedules.scheduleSyncForEmployeeDate(employeeId, d);
    }
    const sorted = [...dates].sort();
    if (sorted.length > 0) {
      timesheets.scheduleSyncForEmployeeDateRange(employeeId, sorted[0]!, sorted[sorted.length - 1]!);
    }
  });
  // 2) Leave approved/updated/cancelled/deleted -> Timesheet + Daily Work Report / Plan
  // For WEEKLY leaves, expand to the full ISO week(s) because swapping default weekend NT
  // changes attendance/plan on the swapped weekend day(s) in the same week.
  workSchedules.setOnLeaveChangedHook((req) => {
    let syncStart = req.startDate;
    let syncEnd = req.endDate;
    if (req.leaveType === 'WEEKLY') {
      syncStart = getWorkScheduleWeekRangeForDate(req.startDate).weekStart;
      syncEnd = getWorkScheduleWeekRangeForDate(req.endDate).weekEnd;
    }
    timesheets.scheduleSyncForEmployeeDateRange(req.employeeId, syncStart, syncEnd);
    workReportsService.scheduleSyncForDateRange(syncStart, syncEnd);
  });
  // 3) WorkSchedule template uploaded -> re-sync current week's existing Daily Reports / Plans
  workSchedules.setOnTemplateUploadedHook(() => {
    const todayIso = todayIn(config.businessTimezone, clock.now());
    const currentWeek = getWorkScheduleWeekRangeForDate(todayIso);
    workReportsService.scheduleSyncForDateRange(currentWeek.weekStart, currentWeek.weekEnd);
  });
  // 3b) WorkSchedule direct cell edits -> auto-sync Timesheet + Daily Reports / Plans
  workSchedules.setOnScheduleRangeChangedHook((department, startDate, endDate) => {
    timesheets.scheduleDateRangeSync(department, startDate, endDate);
    workReportsService.scheduleSyncForDateRange(startDate, endDate);
  });
  // 4) Employee created/updated/deleted -> sync WorkSchedule, Timesheet, Daily Work Report / Plan, and HRM_System
  employees.setOnEmployeeChangedHook((evt) => {
    const depts = new Set<string>();
    if (evt.employee.department?.trim()) depts.add(evt.employee.department.trim());
    if (evt.previous?.department?.trim()) depts.add(evt.previous.department.trim());
    for (const dept of depts) {
      workSchedules.scheduleSyncCurrentWeekForDepartment(
        dept,
        evt.action !== 'DELETE' ? evt.employee.position : null,
      );
      timesheets.scheduleSyncCurrentPeriodForDepartment(dept);
    }
    workReportsService.invalidateLayoutCache();
    const todayIso = todayIn(config.businessTimezone, clock.now());
    const tomorrowIso = addDaysIso(todayIso, 1);
    workReportsService.scheduleSyncForDateRange(todayIso, tomorrowIso);

    if (!evt.fromExternalSync) {
      const emp = evt.employee;
      void hrmSync
        .enqueueEmployeeChanges([
          {
            employeeCode: emp.employeeCode,
            previousEmployeeCode:
              evt.previous && evt.previous.employeeCode !== emp.employeeCode
                ? evt.previous.employeeCode
                : null,
            fullName: emp.fullName,
            position: emp.position,
            teamName: emp.teamName,
            phone: emp.phone,
            includeInLunch: emp.includeInLunch ?? true,
            includeInDinner: emp.includeInDinner ?? true,
            isActive: emp.isActive,
            deleted: evt.action === 'DELETE',
            updatedAt: emp.updatedAt,
          },
        ])
        .catch(() => undefined);
    }
  });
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

  const syncAllTablesToDrive = async (): Promise<{
    enabled: boolean;
    syncedCount: number;
    files: string[];
    errors: Array<{ target: string; message: string }>;
    syncedAt: string;
  }> => {
    const syncedAt = clock.now().toISOString();
    const enabled = backupService.isDriveApiEnabled() || Boolean(backupCfg.googleDriveSyncDir);
    if (!enabled) {
      return { enabled: false, syncedCount: 0, files: [], errors: [], syncedAt };
    }

    const todayIso = todayIn(config.businessTimezone, clock.now());
    const tomorrowIso = addDaysIso(todayIso, 1);
    const year = Number(todayIso.slice(0, 4));
    const month = Number(todayIso.slice(5, 7));
    const yearMonth = todayIso.slice(0, 7);
    const monthStart = `${yearMonth}-01`;
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthEnd = `${yearMonth}-${String(lastDay).padStart(2, '0')}`;
    const yearStr = String(year);
    const department = 'BD';

    const files: string[] = [];
    const errors: Array<{ target: string; message: string }> = [];

    const runTask = async (
      target: string,
      fn: () => Promise<boolean>,
    ): Promise<void> => {
      try {
        const ok = await fn();
        if (ok) files.push(target);
      } catch (err) {
        errors.push({ target, message: err instanceof Error ? err.message : String(err) });
      }
    };

    // 1. Master Excel templates (reads straight from Supabase Storage when DB_DRIVER=postgres)
    await runTask('templates:work_schedule', async () => {
      const tpl = await workSchedulesRepo.findActiveTemplateByDepartment(department);
      if (!tpl) return false;
      const buf = await templateStorage.get(tpl.filePath);
      if (!buf) return false;
      return backupService.mirrorBuffer('TEMPLATE', path.basename(tpl.filePath), buf, {
        subFolders: ['schedules', department],
      });
    });
    await runTask('templates:timesheet', async () => {
      const tpl = await timesheetsRepo.findActiveTemplateByDepartment(department);
      if (!tpl) return false;
      const buf = await templateStorage.get(tpl.filePath);
      if (!buf) return false;
      return backupService.mirrorBuffer('TEMPLATE', path.basename(tpl.filePath), buf, {
        subFolders: ['timesheets', department],
      });
    });
    await runTask('templates:work_report', async () => {
      const tpls = await workReportsRepo.listTemplates();
      let anyOk = false;
      for (const tpl of tpls.filter((t) => t.isActive)) {
        const buf = await templateStorage.get(tpl.filePath);
        if (!buf) continue;
        const ok = await backupService.mirrorBuffer('TEMPLATE', path.basename(tpl.filePath), buf, {
          subFolders: ['work-reports'],
        });
        if (ok) anyOk = true;
      }
      return anyOk;
    });

    // 2. Current Excel tables mirrored directly from memory buffers (no ephemeral disk needed)
    await runTask('WORK_SCHEDULE', async () => {
      const { buffer, fileName } = await workSchedules.exportWeekExcel({ department, date: todayIso });
      return backupService.mirrorBuffer('WORK_SCHEDULE', fileName, buffer, { subFolders: [yearStr] });
    });
    await runTask('TIMESHEET', async () => {
      const { buffer, fileName } = await timesheets.exportPeriodExcel({ department, year, month });
      return backupService.mirrorBuffer('TIMESHEET', fileName, buffer, { subFolders: [yearStr] });
    });
    await runTask('DAILY_REPORT', async () => {
      const { buffer, fileName } = await workReportsService.getDownloadFile(todayIso, 'DAILY_REPORT');
      return backupService.mirrorBuffer('DAILY_REPORT', fileName, buffer, { subFolders: [yearMonth] });
    });
    await runTask('DAILY_PLAN_TODAY', async () => {
      const { buffer, fileName } = await workReportsService.getDownloadFile(todayIso, 'DAILY_PLAN');
      return backupService.mirrorBuffer('DAILY_PLAN', fileName, buffer, { subFolders: [yearMonth] });
    });
    await runTask('DAILY_PLAN_TOMORROW', async () => {
      const { buffer, fileName } = await workReportsService.getDownloadFile(tomorrowIso, 'DAILY_PLAN');
      return backupService.mirrorBuffer('DAILY_PLAN', fileName, buffer, {
        subFolders: [tomorrowIso.slice(0, 7)],
      });
    });
    await runTask('WEEKLY_MAINTENANCE', async () => {
      const { buffer, fileName } = await weeklyMaintenanceService.exportExcel({
        department,
        startDate: todayIso,
      });
      return backupService.mirrorBuffer('WEEKLY_MAINTENANCE', fileName, buffer, { subFolders: [yearStr] });
    });
    await runTask('LEAVE_LEDGER', async () => {
      const { buffer, fileName } = await leaveLedger.exportExcel({ year, month, department });
      return backupService.mirrorBuffer('LEAVE_LEDGER', fileName, buffer, { subFolders: [yearStr] });
    });
    await runTask('OVERTIME', async () => {
      const { buffer, fileName } = await overtime.exportExcel(
        { from: monthStart, to: monthEnd, markExported: 'false' },
        { departmentScope: department, businessTimezone: config.businessTimezone },
      );
      return backupService.mirrorBuffer('OVERTIME', fileName, buffer, { subFolders: [yearStr] });
    });

    backupService.recordDriveSyncResult({
      syncedCount: files.length,
      error: errors.length > 0 ? errors.map((e) => `${e.target}: ${e.message}`).join('; ') : null,
    });
    return { enabled: true, syncedCount: files.length, files, errors, syncedAt };
  };

  const dailyMaintenanceScheduler =
    backupCfg.enabled || backupService.isDriveApiEnabled()
      ? new DailyMaintenanceScheduler(
          backupService,
          clock,
          {
            enabled: true,
            dailyHour: backupCfg.dailyHour,
            pollIntervalMs: backupCfg.schedulerPollMs,
            businessTimezone: config.businessTimezone,
          },
          {
            ensureCurrentExports: async () => {
              await workSchedules.ensureCurrentWeekSynced();
              await timesheets.ensureCurrentPeriodSynced();
              if (backupService.isDriveApiEnabled()) {
                await syncAllTablesToDrive();
              }
            },
          },
        )
      : null;

  const workReportDeadlineScheduler = new WorkReportDeadlineScheduler({
    workReports: workReportsService,
    workReportRepo: workReportsRepo,
    zaloGroups: zaloGroupsRepo,
    zaloBots: zaloBotsRepo,
    zaloBotManager,
    audit,
    clock,
    businessTimezone: config.businessTimezone,
    pollIntervalMs: 5_000,
  });

  const weeklyMaintenanceService = new WeeklyMaintenanceService(
    db,
    weeklyMaintenanceRepo,
    audit,
    clock,
    {
      storageDir: weeklyMaintenanceStorageDir,
      businessTimezone: config.businessTimezone,
      ai: aiCfg,
    },
    backupService,
    templateStorage,
  );

  const publicTunnel = new CloudflareTunnelService(config.port);

  const hrmSyncCfg = config.hrmSync ?? {
    enabled: false,
    baseUrl: null,
    secret: null,
    departmentCode: 'BD',
  };
  const hrmSyncClient: HrmSyncClient | null =
    deps?.hrmSyncClient !== undefined
      ? deps.hrmSyncClient
      : hrmSyncCfg.baseUrl && hrmSyncCfg.secret
        ? new HrmSyncClient({
            baseUrl: hrmSyncCfg.baseUrl,
            secret: hrmSyncCfg.secret,
            departmentCode: hrmSyncCfg.departmentCode,
          })
        : null;
  const hrmSync = new HrmSyncService(
    syncRepo,
    employeesRepo,
    hrmLocks,
    workSchedules,
    timesheets,
    realtime,
    clock,
    hrmSyncCfg,
    hrmSyncClient,
    overtimeRepo,
    leaveRequestsRepo,
    balances,
    leaveLedger,
    db,
    shiftRules,
    employees,
  );
  const hrmSyncWorker = new HrmSyncWorker(hrmSync, 5_000);

  // Outbound HRM sync hooks (automatically bypassed when fromExternalSync=true)
  hrmLocks.setOnLockChangedHook((payload) => hrmSync.enqueueLockChange(payload));
  timesheets.setOnPeriodLockChangedHook((payload) => hrmSync.enqueueLockChange(payload));
  timesheets.setOnTimesheetCellsChangedHook((items) => hrmSync.enqueueTimesheetChanges(items));
  workSchedules.setOnCellChangesHook((items) => hrmSync.enqueueWorkScheduleChanges(items));
  overtime.setOnHrmSyncHook((items) => hrmSync.enqueueOvertimeChanges(items));
  overtime.setOnExportedHook(() => realtime.publish('overtime'));
  leaveRequests.setOnHrmSyncHook((items) => hrmSync.enqueueLeaveRequestChanges(items));
  leaveRequests.setOnExportedHook(() => realtime.publish('leave_requests'));
  approvals.setOnHrmSyncHook((items) => hrmSync.enqueueLeaveRequestChanges(items));
  leaveLedger.setOnConfigChangedHook((item) => hrmSync.enqueueLeaveConfigChanges([item]));
  shiftRules.setOnShiftRulesChangedHook((payload) => hrmSync.enqueueShiftRulesChange(payload));
  balances.setOnLimitsChangedHook(async ({ employeeId, year, annualLimitDays }) => {
    await leaveLedger.updateConfig(
      employeeId,
      { year, annualEntitlementDays: annualLimitDays },
      { actorType: 'SYSTEM', adminId: null, ipAddress: null, role: 'SUPER_ADMIN' },
    );
  });

  const bootstrapDefaultBot = async (): Promise<ZaloBot | null> => {
    const bot = await bootstrapDefaultBotFromEnv(db, zaloBotsRepo, zaloGroupsRepo, config, clock);
    await zaloBotManager.syncLoadedBots();
    return bot;
  };

  const init = async (): Promise<void> => {
    await bootstrapDefaultBot();
  };

  return {
    db,
    asyncDb: db,
    config,
    clock,
    bootstrapDefaultBot,
    init,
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
      weeklyMaintenance: weeklyMaintenanceRepo,
      workReports: workReportsRepo,
      workSchedules: workSchedulesRepo,
      timesheets: timesheetsRepo,
      shiftRules: shiftRulesRepo,
      hrmLocks: hrmLockRepo,
      sync: syncRepo,
    },
    services: {
      audit,
      auth,
      adminUsers,
      balances,
      leaveLedger,
      employees,
      leaveRequests,
      approvals,
      overtime,
      realtime,
      shiftRules,
      hrmLocks,
      timesheets,
      weeklyMaintenance: weeklyMaintenanceService,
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
      workReportDeadlineScheduler,
      backup: backupService,
      templateStorage,
      hrmSync,
      hrmSyncWorker,
      syncAllTablesToDrive,
      dailyMaintenanceScheduler,
      publicTunnel,
    },
  };
}
