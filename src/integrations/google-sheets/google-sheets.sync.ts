import { inAsyncTransaction, type AsyncDb } from '../../database/async-db.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_EXCEL_CODES,
  LEAVE_TYPE_LABELS,
  LEAVE_TYPES,
  unitsToDays,
  type LeaveSession,
  type LeaveStatus,
  type LeaveType,
} from '../../domain/leave.js';
import type { LeaveTransactionType } from '../../domain/entities.js';
import type { Clock } from '../../shared/clock.js';
import { AppError, BusinessRuleError, ConflictError } from '../../shared/errors.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from '../../services/audit.service.js';
import {
  GoogleSheetsApiError,
  type GoogleSheetsClientPort,
  type GoogleSheetsStatusSnapshot,
  type GoogleSheetsSyncState,
  type GoogleSheetsSyncSummary,
  type SheetValueRange,
} from './google-sheets.types.js';

export const SHEET_NAMES = {
  OVERVIEW: 'Tổng quan',
  EMPLOYEES: 'Nhân viên',
  LEAVE_REQUESTS: 'Yêu cầu nghỉ',
  TRANSACTIONS: 'Giao dịch phép',
} as const;

const TX_TYPE_LABELS: Record<LeaveTransactionType, string> = {
  OPENING_BALANCE: 'Số dư đầu kỳ',
  CARRY_OVER: 'Phép tồn chuyển tiếp',
  ADJUSTMENT: 'Điều chỉnh thủ công',
  DEDUCT_ANNUAL: 'Trừ phép năm',
};

function quoteSheetRange(sheetName: string, cellRange: string): string {
  return `'${sheetName.replace(/'/g, "''")}'!${cellRange}`;
}

function formatDateTimeTz(iso: string | null, timeZone: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

export interface GoogleSheetsSyncOptions {
  enabled: boolean;
  spreadsheetId: string | null;
  businessTimezone: string;
  batchSize?: number;
}

export class GoogleSheetsSyncService {
  private readonly batchSize: number;
  private status: GoogleSheetsSyncState = 'IDLE';
  private lastSyncedAt: string | null = null;
  private lastError: string | null = null;
  private lastSummary: GoogleSheetsSyncSummary | null = null;

  constructor(
    private readonly db: AsyncDb,
    private readonly client: GoogleSheetsClientPort,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: GoogleSheetsSyncOptions,
  ) {
    this.batchSize = options.batchSize ?? 500;
    void this.restoreStatusFromAudit();
  }

  getStatus(): GoogleSheetsStatusSnapshot {
    return {
      enabled: this.options.enabled,
      configured: Boolean(this.options.enabled && this.options.spreadsheetId),
      status: this.status,
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
      lastSummary: this.lastSummary,
    };
  }

  async syncNow(ctx: ActorContext): Promise<GoogleSheetsStatusSnapshot> {
    if (!this.options.enabled || !this.options.spreadsheetId) {
      throw new BusinessRuleError(
        'Tính năng đồng bộ Google Sheets chưa được bật hoặc chưa cấu hình Spreadsheet ID.',
        'GOOGLE_SHEETS_DISABLED',
      );
    }

    if (this.status === 'RUNNING') {
      throw new ConflictError(
        'Đang có tiến trình đồng bộ Google Sheets khác đang chạy.',
        'SYNC_ALREADY_IN_PROGRESS',
      );
    }

    const spreadsheetId = this.options.spreadsheetId;
    this.status = 'RUNNING';
    this.lastError = null;

    try {
      const nowIso = this.clock.now().toISOString();
      const { sheetData, summary } = await this.buildAllSheetsPayload(nowIso);

      // 1. Ensure required sheets exist
      const existingTitles = new Set(await this.client.getSpreadsheetSheets(spreadsheetId));
      const missingTitles = Object.values(SHEET_NAMES).filter((t) => !existingTitles.has(t));
      if (missingTitles.length > 0) {
        await this.client.addSheets(spreadsheetId, missingTitles);
      }

      // 2. Clear existing data ranges to ensure idempotency (no duplicate rows)
      await this.client.clearRanges(
        spreadsheetId,
        Object.values(SHEET_NAMES).map((name) => quoteSheetRange(name, 'A:Z')),
      );

      // 3. Write all ranges in batches
      for (const batch of this.chunkValueRanges(sheetData)) {
        await this.client.batchUpdateValues(spreadsheetId, batch);
      }

      this.status = 'SUCCEEDED';
      this.lastSyncedAt = nowIso;
      this.lastError = null;
      this.lastSummary = summary;

      await inAsyncTransaction(this.db, async () => {
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.GOOGLE_SHEETS_SYNC_SUCCEEDED,
          { type: 'google_sheets', id: 'report_spreadsheet' },
          { summary, syncedAt: nowIso },
        );
      });

      return this.getStatus();
    } catch (err) {
      const safeMessage =
        err instanceof GoogleSheetsApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Lỗi không xác định khi đồng bộ Google Sheets.';

      this.status = 'FAILED';
      this.lastError = safeMessage;

      try {
        await inAsyncTransaction(this.db, async () => {
          await this.audit.record(
            ctx,
            AUDIT_ACTIONS.GOOGLE_SHEETS_SYNC_FAILED,
            { type: 'google_sheets', id: 'report_spreadsheet' },
            { error: safeMessage },
          );
        });
      } catch {
        // Never mask primary sync failure if audit insert fails
      }

      if (err instanceof AppError) {
        throw err;
      }
      throw new AppError('GOOGLE_SHEETS_SYNC_FAILED', safeMessage, 502);
    }
  }

  private async buildAllSheetsPayload(syncTimeIso: string): Promise<{
    sheetData: Array<{ sheetName: string; rows: Array<Array<string | number>> }>;
    summary: GoogleSheetsSyncSummary;
  }> {
    const tz = this.options.businessTimezone;

    const employees = await this.db.query<{
      id: string;
      employee_code: string;
      full_name: string;
      is_active: number;
    }>(
      'SELECT id, employee_code, full_name, is_active FROM employees WHERE is_deleted = 0 ORDER BY employee_code ASC',
    );

    const empMap = new Map<string, { code: string; name: string }>();
    for (const e of employees) {
      empMap.set(e.id, { code: e.employee_code, name: e.full_name });
    }

    const balanceRows = await this.db.query<{
      employee_id: string;
      year: number;
      annual_limit_units: number;
      used_annual_units: number;
      remaining_annual_units: number;
    }>(
      `SELECT employee_id, year, annual_limit_units, used_annual_units, remaining_annual_units
       FROM v_leave_balance_summary
       ORDER BY year DESC, employee_id ASC`,
    );

    const balancesByEmp = new Map<string, typeof balanceRows>();
    for (const b of balanceRows) {
      const list = balancesByEmp.get(b.employee_id) ?? [];
      list.push(b);
      balancesByEmp.set(b.employee_id, list);
    }

    const leaveRequests = await this.db.query<{
      id: string;
      employee_id: string;
      leave_type: LeaveType;
      start_date: string;
      end_date: string;
      session: LeaveSession;
      duration_units: number;
      reason: string | null;
      status: LeaveStatus;
      created_at: string;
      decided_at: string | null;
    }>(
      `SELECT id, employee_id, leave_type, start_date, end_date, session, duration_units, reason, status, created_at, decided_at
       FROM leave_requests
       WHERE is_deleted = 0
       ORDER BY created_at DESC, id DESC`,
    );

    const transactions = await this.db.query<{
      id: string;
      employee_id: string;
      year: number;
      transaction_type: LeaveTransactionType;
      amount_units: number;
      notes: string | null;
      created_at: string;
    }>(
      `SELECT id, employee_id, year, transaction_type, amount_units, notes, created_at
       FROM leave_transactions
       ORDER BY created_at DESC, id DESC`,
    );

    // Sheet 1: Tổng quan
    const statusCounts: Record<LeaveStatus, number> = {
      SUBMITTED: 0,
      PENDING: 0,
      APPROVED: 0,
      REJECTED: 0,
      CANCELLED: 0,
    };
    const typeCounts = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0])) as Record<
      LeaveType,
      number
    >;
    for (const r of leaveRequests) {
      statusCounts[r.status] += 1;
      typeCounts[r.leave_type] += 1;
    }

    const overviewRows: Array<Array<string | number>> = [
      ['Chỉ số', 'Giá trị'],
      ['Thời điểm đồng bộ gần nhất', formatDateTimeTz(syncTimeIso, tz)],
      ['Tổng số nhân viên', employees.length],
      ['Tổng số yêu cầu nghỉ', leaveRequests.length],
      ['Đơn Đã gửi (SUBMITTED)', statusCounts.SUBMITTED],
      ['Đơn Đang chờ xử lý (PENDING)', statusCounts.PENDING],
      ['Đơn Được chấp thuận (APPROVED)', statusCounts.APPROVED],
      ['Đơn Bị từ chối (REJECTED)', statusCounts.REJECTED],
      ...LEAVE_TYPES.map((t): [string, number] => [
        `Loại ${LEAVE_TYPE_LABELS[t]} (${LEAVE_TYPE_EXCEL_CODES[t]})`,
        typeCounts[t],
      ]),
    ];

    // Sheet 2: Nhân viên
    const employeeSheetRows: Array<Array<string | number>> = [
      ['Mã nhân viên', 'Họ tên', 'Trạng thái', 'Hạn mức phép năm', 'Đã sử dụng', 'Còn lại', 'Năm áp dụng'],
    ];
    for (const emp of employees) {
      const empBalances = balancesByEmp.get(emp.id) ?? [];
      const statusText = emp.is_active === 1 ? 'Đang hoạt động' : 'Ngừng hoạt động';
      if (empBalances.length === 0) {
        employeeSheetRows.push([emp.employee_code, emp.full_name, statusText, '', '', '', 'Chưa thiết lập']);
      } else {
        for (const b of empBalances) {
          employeeSheetRows.push([
            emp.employee_code,
            emp.full_name,
            statusText,
            unitsToDays(b.annual_limit_units),
            unitsToDays(b.used_annual_units),
            unitsToDays(b.remaining_annual_units),
            b.year,
          ]);
        }
      }
    }

    // Sheet 3: Yêu cầu nghỉ
    const requestSheetRows: Array<Array<string | number>> = [
      [
        'Mã yêu cầu',
        'Mã nhân viên',
        'Họ tên',
        'Loại nghỉ',
        'Ngày bắt đầu',
        'Ngày kết thúc',
        'Buổi nghỉ',
        'Số lượng',
        'Lý do',
        'Trạng thái',
        'Ngày gửi',
        'Ngày xử lý',
      ],
    ];
    for (const r of leaveRequests) {
      const empInfo = empMap.get(r.employee_id);
      const qtyText =
        r.leave_type === 'WEEKLY' ? `${r.duration_units} buổi` : `${unitsToDays(r.duration_units)} ngày`;
      requestSheetRows.push([
        r.id,
        empInfo?.code ?? '',
        empInfo?.name ?? r.employee_id,
        LEAVE_TYPE_LABELS[r.leave_type],
        r.start_date,
        r.end_date,
        LEAVE_SESSION_LABELS[r.session],
        qtyText,
        r.reason ?? '',
        LEAVE_STATUS_LABELS[r.status],
        formatDateTimeTz(r.created_at, tz),
        formatDateTimeTz(r.decided_at, tz),
      ]);
    }

    // Sheet 4: Giao dịch phép
    const txSheetRows: Array<Array<string | number>> = [
      ['Mã giao dịch', 'Mã nhân viên', 'Năm áp dụng', 'Loại giao dịch', 'Số lượng thay đổi', 'Lý do', 'Thời điểm giao dịch'],
    ];
    for (const tx of transactions) {
      const empInfo = empMap.get(tx.employee_id);
      txSheetRows.push([
        tx.id,
        empInfo?.code ?? tx.employee_id,
        tx.year,
        TX_TYPE_LABELS[tx.transaction_type] ?? tx.transaction_type,
        unitsToDays(tx.amount_units),
        tx.notes ?? '',
        formatDateTimeTz(tx.created_at, tz),
      ]);
    }

    return {
      sheetData: [
        { sheetName: SHEET_NAMES.OVERVIEW, rows: overviewRows },
        { sheetName: SHEET_NAMES.EMPLOYEES, rows: employeeSheetRows },
        { sheetName: SHEET_NAMES.LEAVE_REQUESTS, rows: requestSheetRows },
        { sheetName: SHEET_NAMES.TRANSACTIONS, rows: txSheetRows },
      ],
      summary: {
        employeeRows: employeeSheetRows.length - 1,
        leaveRequestRows: requestSheetRows.length - 1,
        transactionRows: txSheetRows.length - 1,
      },
    };
  }

  private chunkValueRanges(
    sheets: Array<{ sheetName: string; rows: Array<Array<string | number>> }>,
  ): SheetValueRange[][] {
    const allChunks: SheetValueRange[] = [];

    for (const sheet of sheets) {
      for (let start = 0; start < sheet.rows.length; start += this.batchSize) {
        const slice = sheet.rows.slice(start, start + this.batchSize);
        const startRow = start + 1;
        const endRow = start + slice.length;
        const colCount = slice[0]?.length ?? 1;
        const endCol = String.fromCharCode(64 + Math.min(26, Math.max(1, colCount)));
        allChunks.push({
          range: quoteSheetRange(sheet.sheetName, `A${startRow}:${endCol}${endRow}`),
          values: slice,
        });
      }
    }

    // Group ValueRanges into API batch calls (max 10 ranges per batchUpdate call)
    const batches: SheetValueRange[][] = [];
    for (let i = 0; i < allChunks.length; i += 10) {
      batches.push(allChunks.slice(i, i + 10));
    }
    return batches;
  }

  private async restoreStatusFromAudit(): Promise<void> {
    try {
      const tieBreak = this.db.dialect === 'sqlite' ? 'rowid' : 'id';
      const row = await this.db.queryOne<{
        action: string;
        details: string | null;
        created_at: string;
      }>(
        `SELECT action, details, created_at
         FROM audit_logs
         WHERE action IN ('GOOGLE_SHEETS_SYNC_SUCCEEDED', 'GOOGLE_SHEETS_SYNC_FAILED')
         ORDER BY created_at DESC, ${tieBreak} DESC
         LIMIT 1`,
      );

      if (!row) return;
      const details = row.details ? (JSON.parse(row.details) as Record<string, unknown>) : {};

      if (row.action === AUDIT_ACTIONS.GOOGLE_SHEETS_SYNC_SUCCEEDED) {
        this.status = 'SUCCEEDED';
        this.lastSyncedAt =
          typeof details.syncedAt === 'string' ? details.syncedAt : row.created_at;
        this.lastError = null;
        this.lastSummary = (details.summary as GoogleSheetsSyncSummary | undefined) ?? null;
      } else if (row.action === AUDIT_ACTIONS.GOOGLE_SHEETS_SYNC_FAILED) {
        this.status = 'FAILED';
        this.lastError = typeof details.error === 'string' ? details.error : null;
      }
    } catch {
      // Ignore if schema_migrations hasn't run yet during test setup
    }
  }
}
