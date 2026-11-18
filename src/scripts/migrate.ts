import { loadConfig } from '../config/env.js';
import { openDatabase } from '../database/connection.js';
import { runMigrations } from '../database/migrations/index.js';

function main(): void {
  const config = loadConfig();
  const db = openDatabase(config.databasePath, { busyTimeoutMs: config.dbBusyTimeoutMs });
  try {
    const res = runMigrations(db);
    console.log(
      JSON.stringify(
        {
          databasePath: config.databasePath,
          appliedVersions: res.applied,
          alreadyAppliedVersions: res.alreadyApplied,
          currentVersion: res.currentVersion,
        },
        null,
        2,
      ),
    );
  } finally {
    db.close();
  }
}

main();
