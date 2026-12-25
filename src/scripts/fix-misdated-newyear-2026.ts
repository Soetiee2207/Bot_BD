import 'dotenv/config';
import Database from 'better-sqlite3';
import { loadConfig } from '../config/env.js';
import { SqliteAsyncDb, type AsyncDb } from '../database/async-db.js';
import { openDatabase } from '../database/connection.js';
import { openPostgresDatabase } from '../database/pg.js';
import { isoWeekKey } from '../domain/calendar.js';

interface MisdatedLeaveRow {
  id: string;
  employee_id: string;
  employee_code: string;
  full_name: string;
  leave_type: string;
  session: string;
  start_date: string;
  end_date: string;
  week_key: string | null;
  status: string;
  created_at: string;
}

interface MisdatedOvertimeRow {
  id: string;
  employee_id: string;
  employee_code: string;
  full_name: string;
  work_date: string;
  hours: number;
  status: string;
  work_description: string;
  created_at: string;
}

interface LeaveTxWarningRow {
  id: string;
  leave_request_id: string;
  employee_id: string;
  year: number;
  transaction_type: string;
  amount_units: number;
}

function getArgValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const eqMatch = process.argv.find((a) => a.startsWith(prefix));
  if (eqMatch) return eqMatch.slice(prefix.length);

  const flag = `--${name}`;
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length && !process.argv[idx + 1]!.startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function shiftMonthPrefix(isoDate: string, fromPrefix: string, toPrefix: string): string {
  if (isoDate.startsWith(`${fromPrefix}-`)) {
    return `${toPrefix}-${isoDate.slice(fromPrefix.length + 1)}`;
  }
  return isoDate;
}

async function openTargetDb(readonly: boolean): Promise<{ db: AsyncDb; close: () => Promise<void>; label: string }> {
  const config = loadConfig();
  const explicitDriver = (getArgValue('driver') ?? process.env.DB_DRIVER ?? config.dbDriver ?? 'sqlite')
    .trim()
    .toLowerCase();

  if (explicitDriver === 'postgres') {
    const databaseUrl = getArgValue('pg') ?? process.env.DATABASE_URL ?? config.databaseUrl;
    if (!databaseUrl) {
      throw new Error('DB_DRIVER=postgres requires DATABASE_URL (or --pg=...)');
    }
    const pgDb = openPostgresDatabase(databaseUrl);
    return {
      db: pgDb,
      close: () => pgDb.close(),
      label: 'postgres (DATABASE_URL)',
    };
  }

  const sqlitePath = getArgValue('sqlite') ?? config.databasePath;
  const raw = readonly
    ? new Database(sqlitePath, { readonly: true })
    : openDatabase(sqlitePath, { busyTimeoutMs: config.dbBusyTimeoutMs });
  const asyncDb = new SqliteAsyncDb(raw);
  return {
    db: asyncDb,
    close: async () => {
      raw.close();
    },
    label: `sqlite (${sqlitePath})`,
  };
}

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  const since = getArgValue('since') ?? '2026-12-01';
  const fromPrefix = getArgValue('from-month') ?? '2026-01';
  const toPrefix = getArgValue('to-month') ?? '2027-01';
  const likePattern = `${fromPrefix}-%`;

  const { db, close, label } = await openTargetDb(!apply);
  try {
    console.log(`Database      : ${label}`);
    console.log(`Mode          : ${apply ? 'APPLY (writing changes)' : 'DRY-RUN (no writes)'}`);
    console.log(`Scan filter   : created_at >= '${since}' AND date LIKE '${likePattern}' -> '${toPrefix}-*'`);

    const misdatedLeaves = await db.query<MisdatedLeaveRow>(
      `SELECT lr.id, lr.employee_id, e.employee_code, e.full_name,
              lr.leave_type, lr.session, lr.start_date, lr.end_date, lr.week_key,
              lr.status, lr.created_at
       FROM leave_requests lr
       JOIN employees e ON e.id = lr.employee_id
       WHERE lr.created_at >= ?
         AND (lr.start_date LIKE ? OR lr.end_date LIKE ?)
       ORDER BY lr.created_at ASC, lr.id ASC`,
      [since, likePattern, likePattern],
    );

    const misdatedOvertimes = await db.query<MisdatedOvertimeRow>(
      `SELECT ot.id, ot.employee_id, e.employee_code, e.full_name,
              ot.work_date, ot.hours, ot.status, ot.work_description, ot.created_at
       FROM overtime_records ot
       JOIN employees e ON e.id = ot.employee_id
       WHERE ot.created_at >= ?
         AND ot.work_date LIKE ?
       ORDER BY ot.created_at ASC, ot.id ASC`,
      [since, likePattern],
    );

    console.log(`\n=== Misdated leave_requests (${misdatedLeaves.length}) ===`);
    for (const r of misdatedLeaves) {
      const newStart = shiftMonthPrefix(r.start_date, fromPrefix, toPrefix);
      const newEnd = shiftMonthPrefix(r.end_date, fromPrefix, toPrefix);
      const newWeekKey = r.leave_type === 'WEEKLY' ? isoWeekKey(newStart) : null;
      console.log(
        `  ${r.employee_code.padEnd(8)} ${r.full_name.padEnd(24)} ${r.leave_type.padEnd(13)} ` +
          `${r.start_date}..${r.end_date} -> ${newStart}..${newEnd}` +
          `${newWeekKey ? ` (week_key: ${r.week_key} -> ${newWeekKey})` : ''} ` +
          `[${r.status}] created=${r.created_at.slice(0, 10)} id=${r.id}`,
      );
    }

    console.log(`\n=== Misdated overtime_records (${misdatedOvertimes.length}) ===`);
    for (const ot of misdatedOvertimes) {
      const newWorkDate = shiftMonthPrefix(ot.work_date, fromPrefix, toPrefix);
      console.log(
        `  ${ot.employee_code.padEnd(8)} ${ot.full_name.padEnd(24)} ` +
          `${ot.work_date} -> ${newWorkDate} (${ot.hours}h) [${ot.status}] ` +
          `created=${ot.created_at.slice(0, 10)} id=${ot.id}`,
      );
    }

    // Check if any matched ANNUAL/other leave requests already wrote leave_transactions for 2026
    const txWarnings: LeaveTxWarningRow[] = [];
    if (misdatedLeaves.length > 0) {
      const fromYear = Number(fromPrefix.slice(0, 4));
      for (const lr of misdatedLeaves) {
        const rows = await db.query<LeaveTxWarningRow>(
          `SELECT id, leave_request_id, employee_id, year, transaction_type, amount_units
           FROM leave_transactions
           WHERE leave_request_id = ? AND year = ?`,
          [lr.id, fromYear],
        );
        txWarnings.push(...rows);
      }
    }

    if (txWarnings.length > 0) {
      console.warn(
        `\n⚠️  WARNING: Found ${txWarnings.length} leave_transactions row(s) tied to misdated leave_requests in year ${fromPrefix.slice(0, 4)}!`,
      );
      console.warn(
        '    This script will NOT silently mutate leave_transactions or leave_balances. Please review and adjust manually:',
      );
      for (const w of txWarnings) {
        console.warn(
          `    - tx=${w.id} leave_request=${w.leave_request_id} emp=${w.employee_id} year=${w.year} type=${w.transaction_type} units=${w.amount_units}`,
        );
      }
    }

    if (!apply) {
      console.log('\nDRY-RUN complete. No rows were modified. Re-run with --apply to commit these updates.');
      return;
    }

    if (misdatedLeaves.length === 0 && misdatedOvertimes.length === 0) {
      console.log('\nNothing to update.');
      return;
    }

    const nowIso = new Date().toISOString();
    await db.transaction(async () => {
      for (const r of misdatedLeaves) {
        const newStart = shiftMonthPrefix(r.start_date, fromPrefix, toPrefix);
        const newEnd = shiftMonthPrefix(r.end_date, fromPrefix, toPrefix);
        const newWeekKey = r.leave_type === 'WEEKLY' ? isoWeekKey(newStart) : null;
        await db.execute(
          `UPDATE leave_requests
           SET start_date = ?, end_date = ?, week_key = ?, updated_at = ?
           WHERE id = ?`,
          [newStart, newEnd, newWeekKey, nowIso, r.id],
        );
      }

      for (const ot of misdatedOvertimes) {
        const newWorkDate = shiftMonthPrefix(ot.work_date, fromPrefix, toPrefix);
        await db.execute(
          `UPDATE overtime_records
           SET work_date = ?
           WHERE id = ?`,
          [newWorkDate, ot.id],
        );
      }
    });

    console.log(
      `\nApplied updates successfully: leave_requests=${misdatedLeaves.length}, overtime_records=${misdatedOvertimes.length}.`,
    );
    if (txWarnings.length > 0) {
      console.warn(
        `Reminder: ${txWarnings.length} leave_transactions warning(s) above require manual balance review.`,
      );
    }
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
