import 'dotenv/config';
import { z } from 'zod';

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
});

export type ZaloMode = 'disabled' | 'polling' | 'webhook';

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  logLevel: string;
  trustProxy: boolean;
  databasePath: string;
  dbBusyTimeoutMs: number;
  sessionTtlMs: number;
  cookieSecure: boolean;
  loginRateLimitMax: number;
  loginRateLimitWindowMs: number;
  maxLeaveRangeDays: number;
  businessTimezone: string;
  zalo: {
    mode: ZaloMode;
    botToken: string | null;
    webhookSecret: string | null;
    botName: string | null;
    pollingTimeoutSeconds: number;
    apiTimeoutMs: number;
    inboxMaxAttempts: number;
    inboxPollIntervalMs: number;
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

  if (env.ZALO_MODE !== 'disabled' && !botToken) {
    throw new Error('Invalid environment configuration: ZALO_BOT_TOKEN is required when ZALO_MODE is not disabled');
  }
  if (env.ZALO_MODE === 'webhook') {
    if (!webhookSecret || webhookSecret.length < 8 || webhookSecret.length > 256) {
      throw new Error(
        'Invalid environment configuration: ZALO_WEBHOOK_SECRET (8-256 chars) is required when ZALO_MODE=webhook',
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

  return {
    nodeEnv: env.NODE_ENV,
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    trustProxy: env.TRUST_PROXY,
    databasePath: env.DATABASE_PATH,
    dbBusyTimeoutMs: env.DB_BUSY_TIMEOUT_MS,
    sessionTtlMs: env.SESSION_TTL_HOURS * 60 * 60 * 1000,
    cookieSecure,
    loginRateLimitMax: env.LOGIN_RATE_LIMIT_MAX,
    loginRateLimitWindowMs: env.LOGIN_RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    maxLeaveRangeDays: env.MAX_LEAVE_RANGE_DAYS,
    businessTimezone: env.BUSINESS_TIMEZONE,
    zalo: {
      mode: env.ZALO_MODE,
      botToken,
      webhookSecret,
      botName,
      pollingTimeoutSeconds: env.ZALO_POLLING_TIMEOUT_SECONDS,
      apiTimeoutMs: env.ZALO_API_TIMEOUT_MS,
      inboxMaxAttempts: env.ZALO_INBOX_MAX_ATTEMPTS,
      inboxPollIntervalMs: env.ZALO_INBOX_POLL_INTERVAL_MS,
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
  };
}
