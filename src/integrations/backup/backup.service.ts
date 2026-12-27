import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { AsyncDb } from '../../database/async-db.js';
import { addDaysIso, todayIn } from '../../domain/calendar.js';
import { AUDIT_ACTIONS, SYSTEM_ACTOR, type ActorContext, type AuditService } from '../../services/audit.service.js';
import type { Clock } from '../../shared/clock.js';
import { AppError, NotFoundError } from '../../shared/errors.js';
import { createLogger } from '../../shared/logger.js';
import { isPathInsideDir } from '../../shared/storage-paths.js';
import type { GoogleDriveClientPort } from '../google-drive/google-drive.client.js';

const backupLogger = createLogger(process.env.LOG_LEVEL ?? 'info');

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const SQLITE_MIME = 'application/x-sqlite3';

export type MirrorFileCategory =
  | 'DATABASE_BACKUP'
  | 'TEMPLATE'
  | 'WORK_SCHEDULE'
  | 'TIMESHEET'
  | 'DAILY_REPORT'
  | 'DAILY_PLAN'
  | 'WEEKLY_MAINTENANCE'
  | 'LEAVE_LEDGER'
  | 'OVERTIME';

const CATEGORY_SUBFOLDERS: Record<MirrorFileCategory, string> = {
  DATABASE_BACKUP: '01_Database_Backups',
  TEMPLATE: '02_Templates_Goc',
  WORK_SCHEDULE: '03_Lich_Lam_Viec',
  TIMESHEET: '04_Bang_Cham_Cong',
  DAILY_REPORT: '05_Bao_Cao_Ngay',
  DAILY_PLAN: '06_Ke_Hoach_Ngay',
  WEEKLY_MAINTENANCE: '07_Bao_Cao_Tuan',
  LEAVE_LEDGER: '08_So_Phep_Nam',
  OVERTIME: '09_Tang_Ca',
};

export interface BackupFileInfo {
  fileName: string;
  backupDate: string; // YYYY-MM-DD
  sizeBytes: number;
  sha256: string | null;
  createdAt: string;
  mirroredToDriveSyncDir: boolean;
}

export interface RetentionCleanupResult {
  deletedDailyReportFiles: number;
  deletedDailyPlanFiles: number;
  deletedYearlyScheduleFiles: number;
  deletedYearlyTimesheetFiles: number;
  deletedOldDbBackups: number;
  deletedDriveFiles: number;
}

export interface BackupStatusDto {
  enabled: boolean;
  storageDir: string;
  dailyHour: number;
  dbRetentionDays: number;
  workReportFileRetentionDays: number;
  yearlyFileGraceDays: number;
  keepDriveOnCleanup: boolean;
  googleDriveSyncDir: string | null;
  googleDriveApiEnabled: boolean;
  googleDriveFolderId: string | null;
  googleDriveFolderUrl: string | null;
  lastBackupAt: string | null;
  lastBackupFileName: string | null;
  lastBackupError: string | null;
  lastRetentionAt: string | null;
  lastDriveSyncAt: string | null;
  lastDriveSyncCount: number;
  lastDriveSyncError: string | null;
  backups: BackupFileInfo[];
}

export interface BackupServiceOptions {
  enabled: boolean;
  storageDir: string;
  dailyHour: number;
  dbRetentionDays: number;
  workReportFileRetentionDays: number;
  yearlyFileGraceDays: number;
  keepDriveOnCleanup?: boolean;
  businessTimezone: string;
  workScheduleStorageDir: string;
  workReportStorageDir: string;
  timesheetStorageDir: string;
  googleDriveSyncDir: string | null;
  googleDriveApiEnabled: boolean;
  googleDriveFolderId: string | null;
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function extractIsoDateFromFileName(fileName: string): string | null {
  const m = /(\d{4}-\d{2}-\d{2})/.exec(fileName);
  return m ? m[1]! : null;
}

function extractYearFromFileName(fileName: string): number | null {
  const m = /(20\d{2})[-_]/.exec(fileName);
  if (m) return Number(m[1]);
  const m2 = /(20\d{2})/.exec(fileName);
  return m2 ? Number(m2[1]) : null;
}

export class BackupService {
  private readonly resolvedStorageDir: string;
  private readonly pendingMirrors = new Set<Promise<void>>();
  private readonly mirrorDebounceTimers = new Map<string, NodeJS.Timeout>();
  private lastBackupAt: string | null = null;
  private lastBackupFileName: string | null = null;
  private lastBackupError: string | null = null;
  private lastRetentionAt: string | null = null;
  private lastDriveSyncAt: string | null = null;
  private lastDriveSyncCount = 0;
  private lastDriveSyncError: string | null = null;
  private running = false;

  constructor(
    private readonly db: AsyncDb,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: BackupServiceOptions,
    private readonly driveClient?: GoogleDriveClientPort | null,
  ) {
    this.resolvedStorageDir = path.resolve(options.storageDir);
  }

  isSqliteBackupSupported(): boolean {
    return this.db.dialect === 'sqlite' && Boolean(this.db.rawSqlite);
  }

  isDriveApiEnabled(): boolean {
    const folderId = this.options.googleDriveFolderId?.trim();
    return Boolean(this.options.googleDriveApiEnabled && folderId && this.driveClient);
  }

  recordDriveSyncResult(result: { syncedCount: number; error?: string | null }): void {
    this.lastDriveSyncAt = this.clock.now().toISOString();
    this.lastDriveSyncCount = result.syncedCount;
    this.lastDriveSyncError = result.error ?? null;
  }

  getStatus(): BackupStatusDto {
    const backups = this.listBackups();
    const folderId = this.options.googleDriveFolderId?.trim() || null;
    const googleDriveFolderUrl = folderId
      ? `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}?usp=sharing`
      : null;
    return {
      enabled: this.options.enabled,
      storageDir: this.resolvedStorageDir,
      dailyHour: this.options.dailyHour,
      dbRetentionDays: this.options.dbRetentionDays,
      workReportFileRetentionDays: this.options.workReportFileRetentionDays,
      yearlyFileGraceDays: this.options.yearlyFileGraceDays,
      keepDriveOnCleanup: Boolean(this.options.keepDriveOnCleanup),
      googleDriveSyncDir: this.options.googleDriveSyncDir,
      googleDriveApiEnabled: this.isDriveApiEnabled(),
      googleDriveFolderId: folderId,
      googleDriveFolderUrl,
      lastBackupAt: this.lastBackupAt ?? backups[0]?.createdAt ?? null,
      lastBackupFileName: this.lastBackupFileName ?? backups[0]?.fileName ?? null,
      lastBackupError: this.lastBackupError,
      lastRetentionAt: this.lastRetentionAt,
      lastDriveSyncAt: this.lastDriveSyncAt,
      lastDriveSyncCount: this.lastDriveSyncCount,
      lastDriveSyncError: this.lastDriveSyncError,
      backups,
    };
  }

  listBackups(): BackupFileInfo[] {
    if (!fs.existsSync(this.resolvedStorageDir)) return [];
    const manifestMap = this.readManifest();
    const files = fs
      .readdirSync(this.resolvedStorageDir)
      .filter((f) => /^hrmb_\d{4}-\d{2}-\d{2}(?:_\d{6})?\.db$/i.test(f))
      .sort()
      .reverse();

    return files.map((fileName) => {
      const fullPath = path.join(this.resolvedStorageDir, fileName);
      const st = fs.statSync(fullPath);
      const dateMatch = extractIsoDateFromFileName(fileName) ?? st.mtime.toISOString().slice(0, 10);
      const mirrored = Boolean(
        this.options.googleDriveSyncDir &&
          fs.existsSync(
            path.join(
              path.resolve(this.options.googleDriveSyncDir),
              CATEGORY_SUBFOLDERS.DATABASE_BACKUP,
              fileName,
            ),
          ),
      );
      return {
        fileName,
        backupDate: dateMatch,
        sizeBytes: st.size,
        sha256: manifestMap[fileName]?.sha256 ?? null,
        createdAt: manifestMap[fileName]?.createdAt ?? st.mtime.toISOString(),
        mirroredToDriveSyncDir: mirrored,
      };
    });
  }

  hasBackupForDate(dateIso: string): boolean {
    if (!this.isSqliteBackupSupported()) {
      if (!this.lastBackupAt) return false;
      return todayIn(this.options.businessTimezone, new Date(this.lastBackupAt)) === dateIso;
    }
    const backups = this.listBackups();
    return backups.some((b) => b.backupDate === dateIso);
  }

  getDownloadableBackup(fileName: string): { fileName: string; filePath: string; sizeBytes: number } {
    if (!/^hrmb_\d{4}-\d{2}-\d{2}(?:_\d{6})?\.db$/i.test(fileName)) {
      throw new AppError('INVALID_BACKUP_NAME', 'Tên file sao lưu không hợp lệ.', 400);
    }
    const fullPath = path.resolve(this.resolvedStorageDir, fileName);
    if (!isPathInsideDir(fullPath, this.resolvedStorageDir) || !fs.existsSync(fullPath)) {
      throw new NotFoundError('Không tìm thấy bản sao lưu trên máy chủ.', 'BACKUP_FILE_NOT_FOUND');
    }
    const st = fs.statSync(fullPath);
    return { fileName, filePath: fullPath, sizeBytes: st.size };
  }

  /**
   * Performs a live SQLite WAL Online Backup using better-sqlite3 `db.backup()`,
   * verifies SQLite integrity, copies master templates, and mirrors to Google Drive.
   */
  async runBackupNow(ctx: ActorContext = SYSTEM_ACTOR): Promise<BackupFileInfo> {
    if (this.running) {
      throw new AppError('BACKUP_IN_PROGRESS', 'Đang chạy sao lưu dữ liệu, vui lòng đợi.', 409);
    }
    this.running = true;

    const now = this.clock.now();
    const todayIso = todayIn(this.options.businessTimezone, now);

    if (this.db.dialect === 'postgres' || !this.db.rawSqlite) {
      try {
        const nowIso = now.toISOString();
        backupLogger.info(
          { dialect: this.db.dialect },
          'Skipping SQLite WAL hot backup because DB_DRIVER=postgres (database backups are managed by PostgreSQL/Supabase); mirroring master templates to Google Drive',
        );
        await this.mirrorAllMasterTemplates();
        this.lastBackupAt = nowIso;
        this.lastBackupFileName = 'postgres-managed';
        this.lastBackupError = null;
        return {
          fileName: 'postgres-managed',
          backupDate: todayIso,
          sizeBytes: 0,
          sha256: null,
          createdAt: nowIso,
          mirroredToDriveSyncDir: Boolean(this.options.googleDriveSyncDir),
        };
      } finally {
        this.running = false;
      }
    }

    fs.mkdirSync(this.resolvedStorageDir, { recursive: true });
    const fileName = `hrmb_${todayIso}.db`;
    const finalPath = path.join(this.resolvedStorageDir, fileName);
    const tmpPath = path.join(this.resolvedStorageDir, `.tmp-${fileName}-${Date.now()}`);

    try {
      await this.db.rawSqlite.backup(tmpPath);

      // Verify SQLite integrity of the backup copy before promoting it
      const verifyDb = new Database(tmpPath, { readonly: true });
      try {
        const integrity = verifyDb.pragma('integrity_check', { simple: true });
        if (String(integrity).toLowerCase() !== 'ok') {
          throw new Error(`Backup SQLite integrity_check failed: ${String(integrity)}`);
        }
      } finally {
        verifyDb.close();
      }

      fs.renameSync(tmpPath, finalPath);
      const st = fs.statSync(finalPath);
      const sha256 = sha256File(finalPath);
      const nowIso = now.toISOString();

      this.updateManifest(fileName, { sha256, sizeBytes: st.size, createdAt: nowIso });
      this.lastBackupAt = nowIso;
      this.lastBackupFileName = fileName;
      this.lastBackupError = null;

      // Mirror DB backup & active master templates to Google Drive
      await this.mirrorExportedFile('DATABASE_BACKUP', finalPath);
      await this.mirrorAllMasterTemplates();

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.BACKUP_COMPLETED,
        { type: 'backup', id: fileName },
        { fileName, sizeBytes: st.size, sha256 },
      );

      return {
        fileName,
        backupDate: todayIso,
        sizeBytes: st.size,
        sha256,
        createdAt: nowIso,
        mirroredToDriveSyncDir: Boolean(this.options.googleDriveSyncDir),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.lastBackupError = msg;
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.BACKUP_FAILED,
        { type: 'backup', id: fileName },
        { error: msg },
      );
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
      throw err;
    } finally {
      for (const sidecar of [`${tmpPath}-shm`, `${tmpPath}-wal`]) {
        if (fs.existsSync(sidecar)) {
          try {
            fs.unlinkSync(sidecar);
          } catch {
            // ignore
          }
        }
      }
      this.running = false;
    }
  }

  /**
   * Mirrors an exported Excel or DB file to Google Drive Desktop sync folder and/or Google Drive API.
   */
  /**
   * Mirrors an in-memory Buffer directly to Google Drive API v3 (and local Drive sync folder if configured),
   * avoiding any dependency on Render's ephemeral disk.
   */
  async mirrorBuffer(
    category: MirrorFileCategory,
    fileName: string,
    buffer: Buffer,
    opts?: { subFolders?: string[]; mimeType?: string },
  ): Promise<boolean> {
    const segments = [CATEGORY_SUBFOLDERS[category], ...(opts?.subFolders ?? [])];
    const mimeType = opts?.mimeType ?? (fileName.endsWith('.db') ? SQLITE_MIME : XLSX_MIME);
    let synced = false;

    if (this.options.googleDriveSyncDir) {
      try {
        const destDir = path.join(path.resolve(this.options.googleDriveSyncDir), ...segments);
        fs.mkdirSync(destDir, { recursive: true });
        const destPath = path.join(destDir, fileName);
        const tmpDest = path.join(destDir, `.tmp-${fileName}-${Date.now()}`);
        fs.writeFileSync(tmpDest, buffer);
        fs.renameSync(tmpDest, destPath);
        synced = true;
      } catch (err) {
        backupLogger.warn({ err, category, fileName }, 'Failed to mirror buffer to GOOGLE_DRIVE_SYNC_DIR');
      }
    }

    if (this.isDriveApiEnabled() && this.options.googleDriveFolderId && this.driveClient) {
      try {
        const folderId = await this.driveClient.ensureFolderPath(
          this.options.googleDriveFolderId,
          segments,
        );
        await this.driveClient.upsertFile({ folderId, fileName, mimeType, buffer });
        synced = true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.lastDriveSyncError = msg;
        backupLogger.warn({ err, category, fileName }, 'Failed to mirror buffer to Google Drive API');
      }
    }

    return synced;
  }

  scheduleMirrorBuffer(
    category: MirrorFileCategory,
    fileName: string,
    getBuffer: () => Promise<Buffer> | Buffer,
    opts?: { subFolders?: string[]; mimeType?: string; debounceMs?: number },
  ): void {
    const key = [category, ...(opts?.subFolders ?? []), fileName].join('/');
    const prevTimer = this.mirrorDebounceTimers.get(key);
    if (prevTimer) clearTimeout(prevTimer);

    const delay = opts?.debounceMs ?? 10_000;
    const timer = setTimeout(() => {
      this.mirrorDebounceTimers.delete(key);
      const p = (async () => {
        const buffer = await getBuffer();
        await this.mirrorBuffer(category, fileName, buffer, opts);
      })()
        .catch((err) => {
          backupLogger.warn({ err, category, fileName }, 'Debounced buffer mirror failed');
        })
        .finally(() => {
          this.pendingMirrors.delete(p);
        });
      this.pendingMirrors.add(p);
    }, delay);
    timer.unref?.();
    this.mirrorDebounceTimers.set(key, timer);
  }

  async mirrorExportedFile(
    category: MirrorFileCategory,
    localFilePath: string,
    opts?: { subFolders?: string[] },
  ): Promise<void> {
    if (!fs.existsSync(localFilePath)) return;
    const fileName = path.basename(localFilePath);
    const buffer = fs.readFileSync(localFilePath);
    await this.mirrorBuffer(category, fileName, buffer, opts);
  }

  scheduleMirrorExportedFile(
    category: MirrorFileCategory,
    localFilePath: string,
    opts?: { subFolders?: string[] },
  ): void {
    const p = this.mirrorExportedFile(category, localFilePath, opts)
      .catch((err) => {
        backupLogger.warn({ err, category, localFilePath }, 'Background mirror failed');
      })
      .finally(() => {
        this.pendingMirrors.delete(p);
      });
    this.pendingMirrors.add(p);
  }

  async flushPendingMirrors(): Promise<void> {
    if (this.pendingMirrors.size === 0) return;
    await Promise.allSettled([...this.pendingMirrors]);
  }

  /**
   * Enforces retention rules across BOTH local `./data/` and Google Drive:
   * - Daily Work Reports (`BC_BD_*`) & Daily Plans (`KH_BD_*`): deleted after `workReportFileRetentionDays` (30 days)
   * - Work Schedules (`BD_YYYY-Www`) & Timesheets (`BCC_BD_YYYY-MM`): KEPT UNTIL END OF YEAR (+ grace days in Jan)
   * - DB Backups (`hrmb_YYYY-MM-DD.db`): kept for `dbRetentionDays` (30 days) + 1 monthly anchor for current year
   */
  async runRetentionCleanup(now: Date = this.clock.now()): Promise<RetentionCleanupResult> {
    const todayIso = todayIn(this.options.businessTimezone, now);
    const currentYear = Number(todayIso.slice(0, 4));
    const dailyCutoffIso = addDaysIso(todayIso, -this.options.workReportFileRetentionDays);
    const dbCutoffIso = addDaysIso(todayIso, -this.options.dbRetentionDays);
    const graceCutoffIso = addDaysIso(`${currentYear}-01-01`, this.options.yearlyFileGraceDays);
    const canPurgePriorYears = todayIso >= graceCutoffIso;

    let deletedDailyReportFiles = 0;
    let deletedDailyPlanFiles = 0;
    let deletedYearlyScheduleFiles = 0;
    let deletedYearlyTimesheetFiles = 0;
    let deletedOldDbBackups = 0;
    let deletedDriveFiles = 0;

    // 1. Clean Daily Work Reports (> 30 days)
    const dailyDir = path.resolve(this.options.workReportStorageDir, 'daily');
    deletedDailyReportFiles += await this.purgeDailyFilesByDate(
      dailyDir,
      dailyCutoffIso,
      'DAILY_REPORT',
      async (d) => {
        await this.db.execute(
          'UPDATE daily_work_reports SET report_copy_path = NULL WHERE report_date = ?',
          [d],
        );
      },
      () => {
        deletedDriveFiles += 1;
      },
    );

    // 2. Clean Daily Plans (> 30 days)
    const plansDir = path.resolve(this.options.workReportStorageDir, 'plans');
    deletedDailyPlanFiles += await this.purgeDailyFilesByDate(
      plansDir,
      dailyCutoffIso,
      'DAILY_PLAN',
      async (d) => {
        await this.db.execute(
          'UPDATE daily_work_reports SET plan_copy_path = NULL WHERE report_date = ?',
          [d],
        );
      },
      () => {
        deletedDriveFiles += 1;
      },
    );

    // 3. Clean Work Schedules & Timesheets ONLY for prior years after Jan grace period
    if (canPurgePriorYears) {
      const schedCopiesDir = path.resolve(this.options.workScheduleStorageDir, 'copies');
      deletedYearlyScheduleFiles += await this.purgePriorYearFiles(
        schedCopiesDir,
        currentYear,
        'WORK_SCHEDULE',
        () => {
          deletedDriveFiles += 1;
        },
      );

      const tsCopiesDir = path.resolve(this.options.timesheetStorageDir, 'copies');
      deletedYearlyTimesheetFiles += await this.purgePriorYearFiles(
        tsCopiesDir,
        currentYear,
        'TIMESHEET',
        () => {
          deletedDriveFiles += 1;
        },
      );
    }

    // 4. Rotate old DB backups (> 30 days), keeping 1 monthly anchor per month of currentYear
    const allBackups = this.listBackups();
    const monthlyAnchors = new Set<string>();
    const seenYearMonths = new Set<string>();
    for (const b of allBackups) {
      if (b.backupDate.startsWith(`${currentYear}-`)) {
        const ym = b.backupDate.slice(0, 7);
        if (!seenYearMonths.has(ym)) {
          seenYearMonths.add(ym);
          monthlyAnchors.add(b.fileName);
        }
      }
    }

    for (const b of allBackups) {
      if (b.backupDate >= dbCutoffIso) continue;
      if (monthlyAnchors.has(b.fileName)) continue;
      const fullPath = path.join(this.resolvedStorageDir, b.fileName);
      if (fs.existsSync(fullPath)) {
        try {
          fs.unlinkSync(fullPath);
          deletedOldDbBackups += 1;
        } catch {
          // ignore
        }
      }
      if (!this.options.keepDriveOnCleanup && (await this.deleteMirroredFile('DATABASE_BACKUP', [], b.fileName))) {
        deletedDriveFiles += 1;
      }
    }

    // 5. Remove orphan SQLite WAL/SHM temp sidecars left in backup directory
    this.cleanupOrphanBackupTempFiles();

    const result: RetentionCleanupResult = {
      deletedDailyReportFiles,
      deletedDailyPlanFiles,
      deletedYearlyScheduleFiles,
      deletedYearlyTimesheetFiles,
      deletedOldDbBackups,
      deletedDriveFiles,
    };

    this.lastRetentionAt = now.toISOString();
    const totalDeleted =
      deletedDailyReportFiles +
      deletedDailyPlanFiles +
      deletedYearlyScheduleFiles +
      deletedYearlyTimesheetFiles +
      deletedOldDbBackups;
    if (totalDeleted > 0) {
      await this.audit.record(SYSTEM_ACTOR, AUDIT_ACTIONS.RETENTION_CLEANUP_COMPLETED, null, result);
    }

    return result;
  }

  private async purgeDailyFilesByDate(
    localDir: string,
    cutoffIso: string,
    category: 'DAILY_REPORT' | 'DAILY_PLAN',
    onLocalDeleted: (isoDate: string) => Promise<void> | void,
    onDriveDeleted: () => void,
  ): Promise<number> {
    let deleted = 0;
    const expiredNames = new Set<string>();

    if (fs.existsSync(localDir)) {
      for (const fileName of fs.readdirSync(localDir)) {
        if (!fileName.endsWith('.xlsx')) continue;
        const isoDate = extractIsoDateFromFileName(fileName);
        if (!isoDate || isoDate >= cutoffIso) continue;
        const fullPath = path.join(localDir, fileName);
        try {
          fs.unlinkSync(fullPath);
          deleted += 1;
          expiredNames.add(fileName);
          await onLocalDeleted(isoDate);
        } catch {
          // ignore
        }
      }
    }

    // Also scan Google Drive sync dir directly for any orphaned >30d files
    if (!this.options.keepDriveOnCleanup && this.options.googleDriveSyncDir) {
      const mirrorDir = path.join(path.resolve(this.options.googleDriveSyncDir), CATEGORY_SUBFOLDERS[category]);
      if (fs.existsSync(mirrorDir)) {
        for (const fileName of fs.readdirSync(mirrorDir)) {
          const isoDate = extractIsoDateFromFileName(fileName);
          if (isoDate && isoDate < cutoffIso) {
            expiredNames.add(fileName);
          }
        }
      }
    }

    if (!this.options.keepDriveOnCleanup) {
      for (const fileName of expiredNames) {
        if (await this.deleteMirroredFile(category, [], fileName)) {
          onDriveDeleted();
        }
      }
    }
    return deleted;
  }

  private async purgePriorYearFiles(
    localRoot: string,
    currentYear: number,
    category: 'WORK_SCHEDULE' | 'TIMESHEET',
    onDriveDeleted: () => void,
  ): Promise<number> {
    let deleted = 0;
    if (!fs.existsSync(localRoot)) return 0;

    const entries = fs.readdirSync(localRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory() && /^20\d{2}$/.test(entry.name)) {
        const yr = Number(entry.name);
        if (yr < currentYear) {
          const dirPath = path.join(localRoot, entry.name);
          for (const f of fs.readdirSync(dirPath)) {
            try {
              fs.unlinkSync(path.join(dirPath, f));
              deleted += 1;
              if (!this.options.keepDriveOnCleanup && (await this.deleteMirroredFile(category, [entry.name], f))) {
                onDriveDeleted();
              }
            } catch {
              // ignore
            }
          }
        }
      } else if (entry.isFile() && entry.name.endsWith('.xlsx')) {
        const yr = extractYearFromFileName(entry.name);
        if (yr !== null && yr < currentYear) {
          try {
            fs.unlinkSync(path.join(localRoot, entry.name));
            deleted += 1;
            if (!this.options.keepDriveOnCleanup && (await this.deleteMirroredFile(category, [String(yr)], entry.name))) {
              onDriveDeleted();
            }
          } catch {
            // ignore
          }
        }
      }
    }
    return deleted;
  }

  private async deleteMirroredFile(
    category: MirrorFileCategory,
    subFolders: string[],
    fileName: string,
  ): Promise<boolean> {
    let removed = false;
    const segments = [CATEGORY_SUBFOLDERS[category], ...subFolders];

    if (this.options.googleDriveSyncDir) {
      const target = path.join(path.resolve(this.options.googleDriveSyncDir), ...segments, fileName);
      if (fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
          removed = true;
        } catch {
          // ignore
        }
      }
    }

    if (this.options.googleDriveApiEnabled && this.options.googleDriveFolderId && this.driveClient) {
      try {
        const folderId = await this.driveClient.ensureFolderPath(
          this.options.googleDriveFolderId,
          segments,
        );
        if (await this.driveClient.deleteFileByName(folderId, fileName)) {
          removed = true;
        }
      } catch (err) {
        backupLogger.warn({ err, category, fileName }, 'Failed to delete expired file from Google Drive API');
      }
    }

    return removed;
  }

  private cleanupOrphanBackupTempFiles(): void {
    if (!fs.existsSync(this.resolvedStorageDir)) return;
    for (const entry of fs.readdirSync(this.resolvedStorageDir)) {
      if (/^\.tmp-hrmb_.*\.db(?:-\d+)?-(?:shm|wal)$/i.test(entry)) {
        try {
          fs.unlinkSync(path.join(this.resolvedStorageDir, entry));
        } catch {
          // ignore
        }
      }
    }
  }

  private async mirrorAllMasterTemplates(): Promise<void> {
    const templateRoots = [
      { dir: path.resolve(this.options.workScheduleStorageDir, 'templates'), sub: 'schedules' },
      { dir: path.resolve(this.options.workReportStorageDir, 'templates'), sub: 'work-reports' },
      { dir: path.resolve(this.options.timesheetStorageDir, 'templates'), sub: 'timesheets' },
    ];
    for (const root of templateRoots) {
      if (!fs.existsSync(root.dir)) continue;
      await this.mirrorDirRecursive(root.dir, [root.sub]);
    }
  }

  private async mirrorDirRecursive(dir: string, subFolders: string[]): Promise<void> {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await this.mirrorDirRecursive(full, [...subFolders, entry.name]);
      } else if (entry.isFile() && entry.name.endsWith('.xlsx')) {
        await this.mirrorExportedFile('TEMPLATE', full, { subFolders });
      }
    }
  }

  private readManifest(): Record<string, { sha256: string; sizeBytes: number; createdAt: string }> {
    const manifestPath = path.join(this.resolvedStorageDir, 'backup-manifest.json');
    if (!fs.existsSync(manifestPath)) return {};
    try {
      return JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<
        string,
        { sha256: string; sizeBytes: number; createdAt: string }
      >;
    } catch {
      return {};
    }
  }

  private updateManifest(
    fileName: string,
    entry: { sha256: string; sizeBytes: number; createdAt: string },
  ): void {
    const manifest = this.readManifest();
    manifest[fileName] = entry;
    fs.writeFileSync(
      path.join(this.resolvedStorageDir, 'backup-manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8',
    );
  }
}
