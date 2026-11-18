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
});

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
  };
}
