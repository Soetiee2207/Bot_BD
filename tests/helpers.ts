import { loadConfig, type AppConfig } from '../src/config/env.js';
import { createContainer, type AppContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { fixedClock, type Clock } from '../src/shared/clock.js';
import type { ActorContext } from '../src/services/audit.service.js';

export const DEFAULT_TEST_NOW = '2026-11-18T02:00:00.000Z'; // 2026-11-18 09:00 ICT (Wednesday, 2026-W47)

export interface TestContext {
  container: AppContainer;
  adminActor: ActorContext;
  adminCredentials: { username: string; password: string };
  cleanup: () => void;
}

export async function createTestContext(opts?: {
  dbPath?: string;
  clock?: Clock;
  configOverrides?: Partial<AppConfig>;
}): Promise<TestContext> {
  const baseConfig = loadConfig({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_PATH: opts?.dbPath ?? ':memory:',
  });
  const config: AppConfig = { ...baseConfig, ...opts?.configOverrides };
  const clock = opts?.clock ?? fixedClock(DEFAULT_TEST_NOW);
  const db = openDatabase(config.databasePath, { busyTimeoutMs: config.dbBusyTimeoutMs });
  runMigrations(db);

  const container = createContainer(db, config, clock);
  const adminCredentials = {
    username: 'hcns_admin',
    password: 'StrongAdminPassword!2026',
  };
  const admin = await container.services.auth.initializeAdmin({
    username: adminCredentials.username,
    password: adminCredentials.password,
    fullName: 'Trưởng phòng HCNS',
  });

  const adminActor: ActorContext = {
    actorType: 'ADMIN',
    adminId: admin.id,
    ipAddress: '127.0.0.1',
  };

  return {
    container,
    adminActor,
    adminCredentials,
    cleanup: () => {
      if (db.open) db.close();
    },
  };
}
