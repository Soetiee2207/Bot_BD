import 'dotenv/config';
import { z } from 'zod';
import { DEV_FALLBACK_ENCRYPTION_SECRET } from '../security/crypto.js';

const booleanFromString = z
  .string()
  .trim()
  .toLowerCase()
  .transform((v) => v === 'true' || v === '1' || v === 'yes');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(3000),
  LOG_LEVEL: z
    .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
    .default('info'),
  TRUST_PROXY: booleanFromString.default(false),

  DB_DRIVER: z.enum(['sqlite', 'postgres']).default('sqlite'),
  DATABASE_URL: z.string().trim().optional(),
  DATABASE_PATH: z.string().min(1).default('./data/hrmb.db'),
  DB_BUSY_TIMEOUT_MS: z.coerce.number().int().min(0).default(5000),

  SESSION_TTL_HOURS: z.coerce.number().positive().default(12),
  COOKIE_SECURE: z.string().optional(),
  LOGIN_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(5),
  LOGIN_RATE_LIMIT_WINDOW_MINUTES: z.coerce.number().positive().default(15),

  MAX_LEAVE_RANGE_DAYS: z.coerce.number().int().positive().default(366),
  BUSINESS_TIMEZONE: z.string().default('Asia/Ho_Chi_Minh'),

  ZALO_MODE: z.enum(['disabled', 'polling', 'webhook']).default('disabled'),
  ZALO_BOT_TOKEN: z.string().trim().optional(),
  ZALO_WEBHOOK_SECRET: z.string().trim().optional(),
  ZALO_BOT_NAME: z.string().trim().optional(),
  ZALO_POLLING_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(25).default(20),
  ZALO_API_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(10000),
  ZALO_INBOX_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  ZALO_INBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(100).max(60000).default(1000),
  ZALO_AUTO_REGISTER_GROUPS: booleanFromString.default(false),
  ZALO_RELAY_URL: z.string().trim().optional(),
  ZALO_RELAY_API_KEY: z.string().trim().optional(),
  ZALO_RELAY_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).max(300000).default(5000),
  BOT_SECRETS_ENCRYPTION_KEY: z.string().trim().optional(),
  SERVE_FRONTEND: z.string().optional(),

  GOOGLE_SHEETS_ENABLED: booleanFromString.default(false),
  GOOGLE_SHEETS_SPREADSHEET_ID: z.string().trim().optional(),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().trim().optional(),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: z.string().optional(),
  GOOGLE_SHEETS_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
  GOOGLE_SHEETS_SYNC_INTERVAL_MS: z.coerce.number().int().min(0).default(0),

  WEEKLY_REPORT_ENABLED: booleanFromString.default(true),
  WEEKLY_REPORT_STORAGE_DIR: z.string().trim().min(1).default('./data/reports'),
  WEEKLY_REPORT_RETENTION_MONTHS: z.coerce.number().int().min(1).max(120).default(12),
  WEEKLY_REPORT_SCHEDULER_POLL_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),

  WORK_SCHEDULE_STORAGE_DIR: z.string().trim().min(1).default('./data/schedules'),
  WORK_REPORT_STORAGE_DIR: z.string().trim().min(1).default('./data/work-reports'),
  TIMESHEET_STORAGE_DIR: z.string().trim().min(1).default('./data/timesheets'),
  WEEKLY_MAINTENANCE_STORAGE_DIR: z.string().trim().min(1).default('./data/weekly-maintenance'),

  AI_API_BASE_URL: z.string().trim().default('https://openrouter.ai/api/v1'),
  AI_API_KEY: z.string().trim().optional(),
  AI_MODEL: z.string().trim().default('nvidia/nemotron-3.5-super-vl:free'),
  AI_FALLBACK_MODELS: z.string().trim().optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().min(5000).max(180000).default(45000),

  // --- Cloud Template Storage (Option 1: Supabase Storage for templates + Google Drive for exports) ---
  STORAGE_PROVIDER: z.enum(['local', 'supabase']).default('local'),
  SUPABASE_URL: z.string().trim().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().trim().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().trim().min(1).default('bot-baoduong-templates'),

  BACKUP_ENABLED: booleanFromString.default(true),
  BACKUP_STORAGE_DIR: z.string().trim().min(1).default('./data/backups'),
  BACKUP_DAILY_HOUR: z.coerce.number().int().min(0).max(23).default(23),
  BACKUP_DB_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  BACKUP_SCHEDULER_POLL_MS: z.coerce.number().int().min(1000).max(3600000).default(60000),
  WORK_REPORT_FILE_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(30),
  YEARLY_FILE_GRACE_DAYS: z.coerce.number().int().min(0).max(365).default(31),
  BACKUP_KEEP_DRIVE_ON_CLEANUP: booleanFromString.default(false),

  GOOGLE_DRIVE_SYNC_DIR: z.string().trim().optional(),
  GOOGLE_DRIVE_API_ENABLED: booleanFromString.default(false),
  GOOGLE_DRIVE_FOLDER_ID: z.string().trim().optional(),
  GOOGLE_DRIVE_CLIENT_ID: z.string().trim().optional(),
  GOOGLE_DRIVE_CLIENT_SECRET: z.string().trim().optional(),
  GOOGLE_DRIVE_REFRESH_TOKEN: z.string().trim().optional(),
  GOOGLE_DRIVE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),

  // --- Bidirectional HRM_System sync (department BD) ---
  HRM_SYNC_ENABLED: booleanFromString.default(false),
  HRM_SYNC_BASE_URL: z.string().trim().optional(),
  HRM_SYNC_SECRET: z.string().trim().optional(),
  HRM_SYNC_DEPARTMENT_CODE: z.string().trim().min(1).default('BD'),
});

export type ZaloMode = 'disabled' | 'polling' | 'webhook';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: string;
  trustProxy: boolean;
  dbDriver?: 'sqlite' | 'postgres';
  databaseUrl?: string | null;
  databasePath: string;
  dbBusyTimeoutMs: number;
  sessionTtlMs: number;
  cookieSecure: boolean;
  loginRateLimitMax: number;
  loginRateLimitWindowMs: number;
  maxLeaveRangeDays: number;
  businessTimezone: string;
  botSecretsEncryptionKey: string;
  hasExplicitBotSecretsKey: boolean;
  serveFrontend: boolean;
  zalo: {
    mode: ZaloMode;
    botToken: string | null;
    webhookSecret: string | null;
    botName: string | null;
    pollingTimeoutSeconds: number;
    apiTimeoutMs: number;
    inboxMaxAttempts: number;
    inboxPollIntervalMs: number;
    autoRegisterGroups: boolean;
    relayUrl?: string | null;
    relayApiKey?: string | null;
    relayPollIntervalMs?: number;
  };
  googleSheets: {
    enabled: boolean;
    spreadsheetId: string | null;
    serviceAccountEmail: string | null;
    serviceAccountPrivateKey: string | null;
    timeoutMs: number;
    syncIntervalMs: number;
  };
  weeklyReport: {
    enabled: boolean;
    storageDir: string;
    retentionMonths: number;
    schedulerPollMs: number;
  };
  workSchedule: {
    storageDir: string;
  };
  workReport?: {
    storageDir: string;
  };
  timesheet?: {
    storageDir: string;
  };
  weeklyMaintenance?: {
    storageDir: string;
  };
  storage?: {
    provider: 'local' | 'supabase';
    supabaseUrl: string | null;
    supabaseServiceRoleKey: string | null;
    supabaseBucket: string;
  };
  ai?: {
    apiBaseUrl: string;
    apiKey: string | null;
    model: string;
    fallbackModels: string[];
    timeoutMs: number;
  };
  backup?: {
    enabled: boolean;
    storageDir: string;
    dailyHour: number;
    dbRetentionDays: number;
    schedulerPollMs: number;
    workReportFileRetentionDays: number;
    yearlyFileGraceDays: number;
    keepDriveOnCleanup: boolean;
    googleDriveSyncDir: string | null;
    googleDriveApi: {
      enabled: boolean;
      folderId: string | null;
      clientId: string | null;
      clientSecret: string | null;
      refreshToken: string | null;
      timeoutMs: number;
    };
  };
  hrmSync?: {
    enabled: boolean;
    baseUrl: string | null;
    secret: string | null;
    departmentCode: string;
  };
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const env = parsed.data;
  const cookieSecureRaw = env.COOKIE_SECURE?.trim().toLowerCase();
  const cookieSecure =
    cookieSecureRaw === undefined || cookieSecureRaw === ''
      ? env.NODE_ENV === 'production'
      : cookieSecureRaw === 'true' || cookieSecureRaw === '1';

  const botToken = env.ZALO_BOT_TOKEN && env.ZALO_BOT_TOKEN.length > 0 ? env.ZALO_BOT_TOKEN : null;
  const webhookSecret =
    env.ZALO_WEBHOOK_SECRET && env.ZALO_WEBHOOK_SECRET.length > 0 ? env.ZALO_WEBHOOK_SECRET : null;
  const botName = env.ZALO_BOT_NAME && env.ZALO_BOT_NAME.length > 0 ? env.ZALO_BOT_NAME : null;
  const relayUrl =
    env.ZALO_RELAY_URL && env.ZALO_RELAY_URL.length > 0
      ? env.ZALO_RELAY_URL.replace(/\/+$/, '')
      : null;
  const relayApiKey =
    env.ZALO_RELAY_API_KEY && env.ZALO_RELAY_API_KEY.length > 0 ? env.ZALO_RELAY_API_KEY : null;

  if (relayUrl && (!relayApiKey || relayApiKey.length < 8)) {
    throw new Error(
      'Invalid environment configuration: ZALO_RELAY_API_KEY (>= 8 chars) is required when ZALO_RELAY_URL is set',
    );
  }
  if (relayApiKey && !relayUrl) {
    throw new Error(
      'Invalid environment configuration: ZALO_RELAY_URL is required when ZALO_RELAY_API_KEY is set',
    );
  }
  if (relayUrl) {
    try {
      const parsedUrl = new URL(relayUrl);
      if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
        throw new Error('unsupported protocol');
      }
    } catch {
      throw new Error('Invalid environment configuration: ZALO_RELAY_URL must be a valid http(s) URL');
    }
  }

  const serveFrontendRaw = env.SERVE_FRONTEND?.trim().toLowerCase();
  const serveFrontend =
    serveFrontendRaw === undefined || serveFrontendRaw === ''
      ? env.NODE_ENV !== 'test'
      : serveFrontendRaw === 'true' || serveFrontendRaw === '1' || serveFrontendRaw === 'yes';

  if (env.ZALO_MODE !== 'disabled' && !botToken) {
    throw new Error('Invalid environment configuration: ZALO_BOT_TOKEN is required when ZALO_MODE is not disabled');
  }
  if (env.ZALO_MODE === 'webhook') {
    if (!relayUrl && (!webhookSecret || webhookSecret.length < 8 || webhookSecret.length > 256)) {
      throw new Error(
        'Invalid environment configuration: ZALO_WEBHOOK_SECRET (8-256 chars) is required when ZALO_MODE=webhook without ZALO_RELAY_URL',
      );
    }
    if (webhookSecret && (webhookSecret.length < 8 || webhookSecret.length > 256)) {
      throw new Error(
        'Invalid environment configuration: ZALO_WEBHOOK_SECRET must be 8-256 chars',
      );
    }
  }

  const gsSpreadsheetId =
    env.GOOGLE_SHEETS_SPREADSHEET_ID && env.GOOGLE_SHEETS_SPREADSHEET_ID.length > 0
      ? env.GOOGLE_SHEETS_SPREADSHEET_ID
      : null;
  const gsEmail =
    env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_SERVICE_ACCOUNT_EMAIL.length > 0
      ? env.GOOGLE_SERVICE_ACCOUNT_EMAIL
      : null;
  const gsRawKey = env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim();
  const gsPrivateKey = gsRawKey && gsRawKey.length > 0 ? gsRawKey.replace(/\\n/g, '\n') : null;

  if (env.GOOGLE_SHEETS_ENABLED) {
    if (!gsSpreadsheetId || !gsEmail || !gsPrivateKey) {
      throw new Error(
        'Invalid environment configuration: GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, and GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY are required when GOOGLE_SHEETS_ENABLED=true',
      );
    }
  }

  const botSecretsKeyRaw =
    env.BOT_SECRETS_ENCRYPTION_KEY && env.BOT_SECRETS_ENCRYPTION_KEY.length > 0
      ? env.BOT_SECRETS_ENCRYPTION_KEY
      : null;
  if (botSecretsKeyRaw && botSecretsKeyRaw.length < 16) {
    throw new Error(
      'Invalid environment configuration: BOT_SECRETS_ENCRYPTION_KEY must be at least 16 characters',
    );
  }
  const hasExplicitBotSecretsKey = Boolean(botSecretsKeyRaw);
  const botSecretsEncryptionKey = botSecretsKeyRaw ?? DEV_FALLBACK_ENCRYPTION_SECRET;

  return {
    nodeEnv: env.NODE_ENV,
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    trustProxy: env.TRUST_PROXY,
    dbDriver: env.DB_DRIVER,
    databaseUrl: env.DATABASE_URL && env.DATABASE_URL.length > 0 ? env.DATABASE_URL : null,
    databasePath: env.DATABASE_PATH,
    dbBusyTimeoutMs: env.DB_BUSY_TIMEOUT_MS,
    sessionTtlMs: env.SESSION_TTL_HOURS * 60 * 60 * 1000,
    cookieSecure,
    loginRateLimitMax: env.LOGIN_RATE_LIMIT_MAX,
    loginRateLimitWindowMs: env.LOGIN_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    maxLeaveRangeDays: env.MAX_LEAVE_RANGE_DAYS,
    businessTimezone: env.BUSINESS_TIMEZONE,
    botSecretsEncryptionKey,
    hasExplicitBotSecretsKey,
    serveFrontend,
    zalo: {
      mode: env.ZALO_MODE,
      botToken,
      webhookSecret,
      botName,
      pollingTimeoutSeconds: env.ZALO_POLLING_TIMEOUT_SECONDS,
      apiTimeoutMs: env.ZALO_API_TIMEOUT_MS,
      inboxMaxAttempts: env.ZALO_INBOX_MAX_ATTEMPTS,
      inboxPollIntervalMs: env.ZALO_INBOX_POLL_INTERVAL_MS,
      autoRegisterGroups: env.ZALO_AUTO_REGISTER_GROUPS,
      relayUrl,
      relayApiKey,
      relayPollIntervalMs: env.ZALO_RELAY_POLL_INTERVAL_MS,
    },
    googleSheets: {
      enabled: env.GOOGLE_SHEETS_ENABLED,
      spreadsheetId: gsSpreadsheetId,
      serviceAccountEmail: gsEmail,
      serviceAccountPrivateKey: gsPrivateKey,
      timeoutMs: env.GOOGLE_SHEETS_TIMEOUT_MS,
      syncIntervalMs: env.GOOGLE_SHEETS_SYNC_INTERVAL_MS,
    },
    weeklyReport: {
      enabled: env.WEEKLY_REPORT_ENABLED,
      storageDir: env.WEEKLY_REPORT_STORAGE_DIR,
      retentionMonths: env.WEEKLY_REPORT_RETENTION_MONTHS,
      schedulerPollMs: env.WEEKLY_REPORT_SCHEDULER_POLL_MS,
    },
    workSchedule: {
      storageDir: env.WORK_SCHEDULE_STORAGE_DIR,
    },
    workReport: {
      storageDir: env.WORK_REPORT_STORAGE_DIR,
    },
    timesheet: {
      storageDir: env.TIMESHEET_STORAGE_DIR,
    },
    weeklyMaintenance: {
      storageDir: env.WEEKLY_MAINTENANCE_STORAGE_DIR,
    },
    storage: {
      provider: env.STORAGE_PROVIDER,
      supabaseUrl: env.SUPABASE_URL && env.SUPABASE_URL.length > 0 ? env.SUPABASE_URL : null,
      supabaseServiceRoleKey:
        env.SUPABASE_SERVICE_ROLE_KEY && env.SUPABASE_SERVICE_ROLE_KEY.length > 0
          ? env.SUPABASE_SERVICE_ROLE_KEY
          : null,
      supabaseBucket: env.SUPABASE_STORAGE_BUCKET || 'bot-baoduong-templates',
    },
    ai: {
      apiBaseUrl: (env.AI_API_BASE_URL || 'https://openrouter.ai/api/v1').replace(/\/+$/, ''),
      apiKey: env.AI_API_KEY && env.AI_API_KEY.length > 0 ? env.AI_API_KEY : null,
      model: env.AI_MODEL || 'z-ai/glm-latest:free',
      fallbackModels: (env.AI_FALLBACK_MODELS ?? '')
        .split(',')
        .map((m) => m.trim())
        .filter((m) => m.length > 0),
      timeoutMs: env.AI_TIMEOUT_MS,
    },
    backup: {
      enabled: env.BACKUP_ENABLED,
      storageDir: env.BACKUP_STORAGE_DIR,
      dailyHour: env.BACKUP_DAILY_HOUR,
      dbRetentionDays: env.BACKUP_DB_RETENTION_DAYS,
      schedulerPollMs: env.BACKUP_SCHEDULER_POLL_MS,
      workReportFileRetentionDays: env.WORK_REPORT_FILE_RETENTION_DAYS,
      yearlyFileGraceDays: env.YEARLY_FILE_GRACE_DAYS,
      keepDriveOnCleanup: env.BACKUP_KEEP_DRIVE_ON_CLEANUP,
      googleDriveSyncDir:
        env.GOOGLE_DRIVE_SYNC_DIR && env.GOOGLE_DRIVE_SYNC_DIR.length > 0
          ? env.GOOGLE_DRIVE_SYNC_DIR
          : null,
      googleDriveApi: {
        enabled: env.GOOGLE_DRIVE_API_ENABLED,
        folderId:
          env.GOOGLE_DRIVE_FOLDER_ID && env.GOOGLE_DRIVE_FOLDER_ID.length > 0
            ? env.GOOGLE_DRIVE_FOLDER_ID
            : null,
        clientId:
          env.GOOGLE_DRIVE_CLIENT_ID && env.GOOGLE_DRIVE_CLIENT_ID.length > 0
            ? env.GOOGLE_DRIVE_CLIENT_ID
            : null,
        clientSecret:
          env.GOOGLE_DRIVE_CLIENT_SECRET && env.GOOGLE_DRIVE_CLIENT_SECRET.length > 0
            ? env.GOOGLE_DRIVE_CLIENT_SECRET
            : null,
        refreshToken:
          env.GOOGLE_DRIVE_REFRESH_TOKEN && env.GOOGLE_DRIVE_REFRESH_TOKEN.length > 0
            ? env.GOOGLE_DRIVE_REFRESH_TOKEN
            : null,
        timeoutMs: env.GOOGLE_DRIVE_TIMEOUT_MS,
      },
    },
    hrmSync: {
      enabled: env.HRM_SYNC_ENABLED,
      baseUrl:
        env.HRM_SYNC_BASE_URL && env.HRM_SYNC_BASE_URL.length > 0
          ? env.HRM_SYNC_BASE_URL.replace(/\/+$/, '')
          : null,
      secret: env.HRM_SYNC_SECRET && env.HRM_SYNC_SECRET.length > 0 ? env.HRM_SYNC_SECRET : null,
      departmentCode: env.HRM_SYNC_DEPARTMENT_CODE || 'BD',
    },
  };
}
