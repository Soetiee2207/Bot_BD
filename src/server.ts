import { buildApp } from './app.js';
import { loadConfig } from './config/env.js';
import { createContainer } from './container.js';
import { openDatabase } from './database/connection.js';
import { runMigrations } from './database/migrations/index.js';
import { createLogger } from './shared/logger.js';

async function start(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);

  const db = openDatabase(config.databasePath, { busyTimeoutMs: config.dbBusyTimeoutMs });
  const migrationResult = runMigrations(db);
  logger.info(
    {
      databasePath: config.databasePath,
      schemaVersion: migrationResult.currentVersion,
      applied: migrationResult.applied,
    },
    'Database ready',
  );

  const container = createContainer(db, config);
  const app = await buildApp(container);

  if (config.nodeEnv === 'production' && !config.hasExplicitBotSecretsKey) {
    logger.warn(
      'BOT_SECRETS_ENCRYPTION_KEY is not set in production; using fallback key. Set a strong random passphrase in .env!',
    );
  }

  const recovered = container.integrations.zaloWorker.start();
  container.integrations.zaloBotManager.startAll();
  if (container.integrations.zaloRelayPuller) {
    container.integrations.zaloRelayPuller.start();
    logger.info(
      {
        relayUrl: config.zalo.relayUrl,
        pollIntervalMs: config.zalo.relayPollIntervalMs,
      },
      'Zalo 24/7 Cloudflare Worker relay puller started',
    );
  }
  logger.info(
    {
      zaloMode: config.zalo.mode,
      recovered,
      activeBots: container.repositories.zaloBots.list({ isActive: true }).length,
    },
    'Zalo inbox worker & multi-bot manager started',
  );
  if (config.googleSheets.enabled && container.integrations.googleSheetsRunner) {
    container.integrations.googleSheetsRunner.start();
    logger.info(
      { intervalMs: config.googleSheets.syncIntervalMs },
      'Google Sheets auto-sync runner started',
    );
  }
  if (config.weeklyReport.enabled && container.integrations.weeklyReportScheduler) {
    container.integrations.weeklyReportScheduler.start();
    logger.info(
      {
        storageDir: config.weeklyReport.storageDir,
        retentionMonths: config.weeklyReport.retentionMonths,
        pollMs: config.weeklyReport.schedulerPollMs,
      },
      'Weekly Excel report scheduler started (Friday 16:00 Asia/Ho_Chi_Minh)',
    );
  }
  if (config.backup?.enabled && container.integrations.dailyMaintenanceScheduler) {
    container.integrations.dailyMaintenanceScheduler.start();
    logger.info(
      {
        storageDir: config.backup.storageDir,
        dailyHour: config.backup.dailyHour,
        workReportRetentionDays: config.backup.workReportFileRetentionDays,
        googleDriveSyncDir: config.backup.googleDriveSyncDir,
        googleDriveApiEnabled: config.backup.googleDriveApi.enabled,
      },
      'Daily backup & retention maintenance scheduler started',
    );
  }
  container.integrations.workReportDeadlineScheduler.start();
  logger.info(
    container.services.workReports.getDeadlineSettings(),
    'Work report deadline alert scheduler started',
  );

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'Shutting down gracefully...');
    try {
      container.integrations.workReportDeadlineScheduler.stop();
      container.integrations.dailyMaintenanceScheduler?.stop();
      container.integrations.weeklyReportScheduler?.stop();
      container.integrations.googleSheetsRunner?.stop();
      await container.integrations.publicTunnel.stop();
      await container.integrations.zaloRelayPuller?.stop();
      await container.integrations.zaloBotManager.stopAll();
      await container.integrations.zaloWorker.stop();
      await Promise.allSettled([
        container.services.workSchedules.flushPendingSyncs(),
        container.services.timesheets.flushPendingSyncs(),
        container.services.workReports.flushPendingSyncs(),
        container.integrations.backup.flushPendingMirrors(),
      ]);
      await app.close();
      db.close();
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
}

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
