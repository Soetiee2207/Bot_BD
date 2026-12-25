import fs from 'node:fs';
import path from 'node:path';
import { inAsyncTransaction, type AsyncDb } from '../../database/async-db.js';
import type { Employee, LeaveRequest } from '../../domain/entities.js';
import type { EmployeeRepository } from '../../repositories/employee.repository.js';
import type { LeaveRequestRepository } from '../../repositories/leave-request.repository.js';
import type {
  WeeklyReportRecord,
  WeeklyReportRepository,
} from '../../repositories/weekly-report.repository.js';
import { AUDIT_ACTIONS, SYSTEM_ACTOR, type ActorContext, type AuditService } from '../../services/audit.service.js';
import type { Clock } from '../../shared/clock.js';
import { AppError, ConflictError, NotFoundError } from '../../shared/errors.js';
import { newId } from '../../shared/ids.js';
import { isPathInsideDir, resolveExistingStoragePath } from '../../shared/storage-paths.js';
import {
  getPreviousIsoWeekRange,
  isWeeklyReportDue,
  type IsoWeekRange,
} from './weekly-report.calendar.js';
import { buildWeeklyExcelBuffer, type WeeklyExcelInput } from './weekly-report.excel.js';

const WEEK_KEY_RE = /^\d{4}-W\d{2}$/;

export interface WeeklyReportPublicDto {
  id: string;
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  fileName: string;
  status: WeeklyReportRecord['status'];
  fileSizeBytes: number;
  errorMessage: string | null;
  generatedAt: string | null;
  createdAt: string;
}

export function presentWeeklyReport(r: WeeklyReportRecord): WeeklyReportPublicDto {
  return {
    id: r.id,
    weekKey: r.weekKey,
    weekStart: r.weekStart,
    weekEnd: r.weekEnd,
    fileName: r.fileName,
    status: r.status,
    fileSizeBytes: r.fileSizeBytes,
    errorMessage: r.errorMessage,
    generatedAt: r.generatedAt,
    createdAt: r.createdAt,
  };
}

export interface WeeklyReportServiceOptions {
  enabled: boolean;
  storageDir: string;
  retentionMonths: number;
  businessTimezone: string;
  excelBuilder?: (input: WeeklyExcelInput) => Promise<Buffer>;
}

export class WeeklyReportService {
  private readonly resolvedStorageDir: string;
  private readonly inFlightWeeks = new Set<string>();
  private readonly excelBuilder: (input: WeeklyExcelInput) => Promise<Buffer>;

  constructor(
    private readonly db: AsyncDb,
    private readonly reports: WeeklyReportRepository,
    private readonly employees: EmployeeRepository,
    private readonly leaveRequests: LeaveRequestRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: WeeklyReportServiceOptions,
  ) {
    this.resolvedStorageDir = path.resolve(options.storageDir);
    this.excelBuilder = options.excelBuilder ?? buildWeeklyExcelBuffer;
  }

  async listReports(): Promise<WeeklyReportPublicDto[]> {
    return (await this.reports.listAll()).map(presentWeeklyReport);
  }

  async getReportById(id: string): Promise<WeeklyReportPublicDto> {
    const report = await this.reports.findById(id);
    if (!report) {
      throw new NotFoundError('Không tìm thấy báo cáo tuần.', 'WEEKLY_REPORT_NOT_FOUND');
    }
    return presentWeeklyReport(report);
  }

  async getDownloadableFile(
    id: string,
  ): Promise<{ fileName: string; filePath: string; fileSizeBytes: number }> {
    const report = await this.reports.findById(id);
    if (!report) {
      throw new NotFoundError('Không tìm thấy báo cáo tuần.', 'WEEKLY_REPORT_NOT_FOUND');
    }
    if (report.status !== 'COMPLETED') {
      throw new ConflictError('Báo cáo chưa hoàn tất tạo file.', 'WEEKLY_REPORT_NOT_READY');
    }

    const resolvedPath = resolveExistingStoragePath(report.storagePath, [this.resolvedStorageDir]);
    if (!resolvedPath) {
      throw new NotFoundError('File báo cáo không tồn tại trên máy chủ.', 'WEEKLY_REPORT_FILE_MISSING');
    }
    if (!this.isInsideStorageDir(resolvedPath)) {
      throw new AppError('INVALID_REPORT_PATH', 'Đường dẫn file báo cáo không hợp lệ.', 500);
    }

    return {
      fileName: report.fileName,
      filePath: resolvedPath,
      fileSizeBytes: report.fileSizeBytes,
    };
  }

  async generateForWeek(
    weekRange: IsoWeekRange,
    ctx: ActorContext = SYSTEM_ACTOR,
  ): Promise<WeeklyReportRecord> {
    if (!WEEK_KEY_RE.test(weekRange.weekKey)) {
      throw new AppError('INVALID_WEEK_KEY', `Tuần ISO không hợp lệ: ${weekRange.weekKey}`, 400);
    }

    const existing = await this.reports.findByWeekKey(weekRange.weekKey);
    const existingResolved = existing
      ? resolveExistingStoragePath(existing.storagePath, [this.resolvedStorageDir])
      : null;
    if (
      existing &&
      existing.status === 'COMPLETED' &&
      existingResolved &&
      this.isInsideStorageDir(existingResolved)
    ) {
      return existing;
    }

    if (this.inFlightWeeks.has(weekRange.weekKey)) {
      throw new ConflictError(
        `Đang tạo báo cáo cho tuần ${weekRange.weekKey}.`,
        'WEEKLY_REPORT_IN_PROGRESS',
      );
    }

    this.inFlightWeeks.add(weekRange.weekKey);
    const fileName = `Bao_cao_lich_nghi_${weekRange.weekKey}.xlsx`;
    const finalPath = path.join(this.resolvedStorageDir, fileName);
    const tmpPath = path.join(this.resolvedStorageDir, `.tmp-${weekRange.weekKey}-${newId()}.xlsx`);
    const nowIso = this.clock.now().toISOString();

    const record = await inAsyncTransaction(this.db, () =>
      this.reports.upsertGenerating({
        id: existing?.id ?? newId(),
        weekKey: weekRange.weekKey,
        weekStart: weekRange.weekStart,
        weekEnd: weekRange.weekEnd,
        fileName,
        storagePath: finalPath,
        nowIso,
      }),
    );

    try {
      fs.mkdirSync(this.resolvedStorageDir, { recursive: true });

      const allEmployees = await this.fetchAllEmployees();
      const weekRequests = await this.fetchAllRequestsForRange(weekRange.weekStart, weekRange.weekEnd);
      const adminNamesById = await this.fetchAdminNames();

      const generatedAtIso = this.clock.now().toISOString();
      const buffer = await this.excelBuilder({
        weekRange,
        generatedAtIso,
        timezone: this.options.businessTimezone,
        employees: allEmployees,
        requests: weekRequests,
        adminNamesById,
      });

      fs.writeFileSync(tmpPath, buffer);
      fs.renameSync(tmpPath, finalPath);
      const stats = fs.statSync(finalPath);

      const completed = await inAsyncTransaction(this.db, async () => {
        const updated = await this.reports.markCompleted(record.id, stats.size, generatedAtIso);
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.WEEKLY_REPORT_GENERATED,
          { type: 'weekly_report', id: updated.id },
          { weekKey: updated.weekKey, fileName: updated.fileName, fileSizeBytes: stats.size },
        );
        return updated;
      });

      return completed;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo báo cáo Excel.';
      const failIso = this.clock.now().toISOString();
      await inAsyncTransaction(this.db, async () => {
        await this.reports.markFailed(record.id, msg, failIso);
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.WEEKLY_REPORT_FAILED,
          { type: 'weekly_report', id: record.id },
          { weekKey: weekRange.weekKey, error: msg },
        );
      });
      throw err;
    } finally {
      this.inFlightWeeks.delete(weekRange.weekKey);
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore temp cleanup failure
        }
      }
    }
  }

  /**
   * Checks whether current week is due (Fri >= 16:00, Sat, Sun in Asia/Ho_Chi_Minh)
   * AND whether the previous ISO week was missed while server was offline.
   */
  async runScheduledCheck(): Promise<{
    generated: WeeklyReportRecord[];
    purgedCount: number;
  }> {
    if (!this.options.enabled) {
      return { generated: [], purgedCount: 0 };
    }

    const now = this.clock.now();
    const { due, currentWeek, parts } = isWeeklyReportDue(this.options.businessTimezone, now);
    const generated: WeeklyReportRecord[] = [];

    // 1. Catch up previous week if it has no completed report yet (e.g., server was off Fri-Sun)
    const prevWeek = getPreviousIsoWeekRange(parts.isoDate);
    if (await this.needsGeneration(prevWeek.weekKey)) {
      const prevReport = await this.generateForWeek(prevWeek, SYSTEM_ACTOR);
      generated.push(prevReport);
    }

    // 2. Generate current week if Friday >= 16:00 or Saturday/Sunday in Vietnam timezone
    if (due && (await this.needsGeneration(currentWeek.weekKey))) {
      const currReport = await this.generateForWeek(currentWeek, SYSTEM_ACTOR);
      generated.push(currReport);
    }

    // 3. Clean up expired reports older than retentionMonths
    const purgedCount = await this.cleanupExpiredReports(now);

    return { generated, purgedCount };
  }

  async cleanupExpiredReports(now: Date = this.clock.now()): Promise<number> {
    const cutoff = new Date(now.getTime());
    cutoff.setUTCMonth(cutoff.getUTCMonth() - this.options.retentionMonths);
    const expired = await this.reports.findExpiredBefore(cutoff.toISOString());

    let purged = 0;
    for (const item of expired) {
      const resolvedPath = resolveExistingStoragePath(item.storagePath, [this.resolvedStorageDir]);
      if (resolvedPath && this.isInsideStorageDir(resolvedPath)) {
        try {
          fs.unlinkSync(resolvedPath);
        } catch {
          continue;
        }
      }
      await this.reports.deleteById(item.id);
      purged += 1;
    }
    return purged;
  }

  private async needsGeneration(weekKey: string): Promise<boolean> {
    const existing = await this.reports.findByWeekKey(weekKey);
    if (!existing) return true;
    if (existing.status !== 'COMPLETED') return true;
    const resolved = resolveExistingStoragePath(existing.storagePath, [this.resolvedStorageDir]);
    return !(resolved && this.isInsideStorageDir(resolved));
  }

  private isInsideStorageDir(resolvedFilePath: string): boolean {
    return isPathInsideDir(resolvedFilePath, this.resolvedStorageDir);
  }

  private async fetchAllEmployees(): Promise<Employee[]> {
    const all: Employee[] = [];
    const limit = 200;
    let page = 1;
    while (true) {
      const res = await this.employees.search({ limit, offset: (page - 1) * limit });
      all.push(...res.items);
      if (all.length >= res.total || res.items.length === 0) break;
      page += 1;
    }
    return all;
  }

  private async fetchAllRequestsForRange(from: string, to: string): Promise<LeaveRequest[]> {
    const all: LeaveRequest[] = [];
    const limit = 200;
    let page = 1;
    while (true) {
      const res = await this.leaveRequests.list({
        from,
        to,
        limit,
        offset: (page - 1) * limit,
      });
      all.push(...res.items);
      if (all.length >= res.total || res.items.length === 0) break;
      page += 1;
    }
    return all;
  }

  private async fetchAdminNames(): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const rows = await this.db.query<{ id: string; full_name: string }>(
      'SELECT id, full_name FROM admin_users',
    );
    for (const r of rows) {
      map.set(r.id, r.full_name);
    }
    return map;
  }
}
