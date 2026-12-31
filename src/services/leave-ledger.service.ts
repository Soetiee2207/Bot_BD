import ExcelJS from 'exceljs';
import type { AsyncDb } from '../database/async-db.js';
import type { LeaveLedgerConfig } from '../domain/entities.js';
import { formatLeaveExcelSymbol } from '../domain/leave.js';
import { calculateEmployeeLeaveLedger } from '../domain/leave-ledger.js';
import {
  addEvaluatedShiftToLeaveLedger,
  evaluateShift,
  isOffShiftEvaluation,
} from '../domain/shift-formula.js';
import type { ShiftRuleService } from './shift-rule.service.js';
import type { LeaveConfigSyncItemPayload } from '../integrations/hrm-sync/hrm-sync.types.js';
import {
  sortEmployeesByTemplateOrder,
  type ParsedWorkScheduleTemplate,
} from '../integrations/work-schedules/work-schedule.excel.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { LeaveRequestRepository } from '../repositories/leave-request.repository.js';
import type { WorkScheduleRepository } from '../repositories/work-schedule.repository.js';
import type { Clock } from '../shared/clock.js';
import { NotFoundError, ValidationError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { WorkScheduleService } from './work-schedule.service.js';

export interface LeaveLedgerDayEntry {
  shiftCode: string;
  note: string | null;
  isManual: boolean;
}

export interface LeaveLedgerCounters {
  TN: number; // annual leave in period
  L: number;
  BL: number;
  NT: number;
  BT: number;
  NB: number;
  OL: number;
  BH: number;
  TS: number;
  NO: number;
  NCO?: number;
}

export interface LeaveLedgerRowDto {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  department: string | null;
  position: string | null;
  isActive: boolean;
  contractDate: string | null;
  annualEntitlementDays: number;
  seniorityDays: number;
  carryOverDays: number;
  carryOverExpiryDate: string | null;
  totalEntitlementDays: number;
  notes: string | null;
  monthDays: Record<string, LeaveLedgerDayEntry>;
  monthSummary: LeaveLedgerCounters & { remainingEndOfMonth: number; isOverdrawn: boolean };
  ytdSummary: LeaveLedgerCounters & { remainingEndOfYear: number; isOverdrawn: boolean };
  monthlyBreakdown: Array<{ month: number; tn: number; cumulativeTn: number; remaining: number }>;
}

export interface LeaveLedgerResponseDto {
  year: number;
  month: number;
  daysInMonth: number;
  rows: LeaveLedgerRowDto[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function emptyCounters(): LeaveLedgerCounters {
  return { TN: 0, L: 0, BL: 0, NT: 0, BT: 0, NB: 0, OL: 0, BH: 0, TS: 0, NO: 0 };
}

function addCodeToCounters(counters: LeaveLedgerCounters, rawCode: string): void {
  const up = rawCode.trim().toUpperCase().replace(/\s+/g, '');
  if (!up) return;
  if (up === 'NP' || up === 'P') counters.TN += 1;
  else if (up === '1/2NP' || up === '1/2P' || up === 'P1/2') counters.TN += 0.5;
  else if (up === 'L' || up === 'NL') counters.L += 1;
  else if (up === '1/2L' || up === '1/2NL' || up === '1/2L-C') counters.L += 0.5;
  else if (up === 'BL' || up === 'NBL') counters.BL += 1;
  else if (up === '1/2BL' || up === '1/2NBL') counters.BL += 0.5;
  else if (up === 'NT') counters.NT += 1;
  else if (up === '1/2NT') counters.NT += 0.5;
  else if (up === 'BT' || up === 'NBT') counters.BT += 1;
  else if (up === '1/2BT' || up === '1/2NBT') counters.BT += 0.5;
  else if (up.startsWith('NB-') || up === 'NB' || up === 'NBG') {
    if (up.startsWith('NB-')) {
      const h = Number(up.slice(3));
      counters.NB += Number.isFinite(h) && h > 0 ? (h >= 8 ? 1 : 0.5) : 1;
    } else {
      counters.NB += 1;
    }
  } else if (up === 'OL' || up === 'NKL') counters.OL += 1;
  else if (up === '1/2OL' || up === '1/2NKL') counters.OL += 0.5;
  else if (up === 'BH' || up === 'NBH') counters.BH += 1;
  else if (up === 'TS' || up === 'NTS') counters.TS += 1;
  else if (up === 'NỐ' || up === 'NO' || up === 'Ố' || up === 'NCỐ' || up === 'NCO') counters.NO += 1;
}

function isOffCode(rawCode: string): boolean {
  const up = rawCode.trim().toUpperCase().replace(/\s+/g, '');
  return (
    up === 'NP' ||
    up === '1/2NP' ||
    up === 'P' ||
    up === '1/2P' ||
    up === 'L' ||
    up === 'NL' ||
    up === '1/2L' ||
    up === '1/2L-C' ||
    up === 'BL' ||
    up === 'NBL' ||
    up === '1/2BL' ||
    up === 'NT' ||
    up === '1/2NT' ||
    up === 'BT' ||
    up === 'NBT' ||
    up === '1/2BT' ||
    up === 'NB' ||
    up === 'NBG' ||
    up.startsWith('NB-') ||
    up === 'OL' ||
    up === '1/2OL' ||
    up === 'NKL' ||
    up === '1/2NKL' ||
    up === 'BH' ||
    up === 'NBH' ||
    up === 'TS' ||
    up === 'NTS' ||
    up === 'NỐ' ||
    up === 'NO' ||
    up === 'NCỐ'
  );
}

export class LeaveLedgerService {
  private onConfigChangedHook:
    | ((item: LeaveConfigSyncItemPayload) => Promise<void> | void)
    | null = null;

  setOnConfigChangedHook(
    hook: ((item: LeaveConfigSyncItemPayload) => Promise<void> | void) | null,
  ): void {
    this.onConfigChangedHook = hook;
  }

  constructor(
    private readonly db: AsyncDb,
    private readonly employees: EmployeeRepository,
    private readonly leaveRequests: LeaveRequestRepository,
    private readonly workSchedules: WorkScheduleRepository,
    private readonly workScheduleService: WorkScheduleService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly shiftRules?: ShiftRuleService,
  ) {}

  private async listConfigsForYear(year: number): Promise<Map<string, LeaveLedgerConfig>> {
    const rows = await this.db.query<{
      id: string;
      employee_id: string;
      year: number;
      contract_date: string | null;
      annual_entitlement_days: number;
      seniority_days_override: number | null;
      carry_over_days: number;
      carry_over_expiry_date: string | null;
      notes: string | null;
      updated_by: string | null;
      created_at: string;
      updated_at: string;
    }>('SELECT * FROM leave_ledger_configs WHERE year = ?', [year]);
    const map = new Map<string, LeaveLedgerConfig>();
    for (const r of rows) {
      map.set(r.employee_id, {
        id: r.id,
        employeeId: r.employee_id,
        year: Number(r.year),
        contractDate: r.contract_date ?? null,
        annualEntitlementDays: Number(r.annual_entitlement_days ?? 12),
        seniorityDaysOverride:
          r.seniority_days_override === null || r.seniority_days_override === undefined
            ? null
            : Number(r.seniority_days_override),
        carryOverDays: Number(r.carry_over_days ?? 0),
        carryOverExpiryDate: r.carry_over_expiry_date ?? null,
        notes: r.notes ?? null,
        updatedBy: r.updated_by ?? null,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
      });
    }
    return map;
  }

  private computeSeniorityDays(contractDate: string | null, year: number): number {
    if (!contractDate || !/^\d{4}-\d{2}-\d{2}$/.test(contractDate)) return 0;
    const startYear = Number(contractDate.slice(0, 4));
    const years = Math.max(0, year - startYear);
    return Math.floor(years / 5);
  }

  async getLedger(params: {
    year: number;
    month: number;
    department?: string;
    status?: 'ACTIVE' | 'INACTIVE' | 'ALL';
    search?: string;
  }): Promise<LeaveLedgerResponseDto> {
    if (!Number.isInteger(params.month) || params.month < 1 || params.month > 12) {
      throw new ValidationError('Tháng phải nằm trong khoảng 1..12.');
    }
    const year = params.year;
    const month = params.month;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;
    const monthPrefix = `${year}-${pad2(month)}-`;

    const allEmps = (
      await this.employees.search({
        department: params.department || undefined,
        limit: 5000,
        offset: 0,
      })
    ).items;

    const status = params.status ?? 'ACTIVE';
    const q = (params.search ?? '').trim().toLowerCase();
    const filteredEmps = allEmps.filter((e) => {
      if (status === 'ACTIVE' && !e.isActive) return false;
      if (status === 'INACTIVE' && e.isActive) return false;
      if (q) {
        return (
          e.fullName.toLowerCase().includes(q) ||
          e.employeeCode.toLowerCase().includes(q) ||
          (e.position ?? '').toLowerCase().includes(q)
        );
      }
      return true;
    });

    const deptKey = params.department?.trim() || 'BD';
    const [configsMap, wsOverrides, approvedLeaves, wsTemplate] = await Promise.all([
      this.listConfigsForYear(year),
      this.workSchedules.listCellOverridesForRange(deptKey, yearStart, yearEnd),
      this.leaveRequests.list({
        status: 'APPROVED',
        department: params.department || undefined,
        from: yearStart,
        to: yearEnd,
        limit: 10000,
        offset: 0,
      }),
      this.workSchedules.findActiveTemplateByDepartment(deptKey),
    ]);

    const orderedEmps = wsTemplate
      ? sortEmployeesByTemplateOrder(
          filteredEmps,
          (JSON.parse(wsTemplate.parsedGridJson) as ParsedWorkScheduleTemplate).rows,
        )
      : filteredEmps;

    // Build per-employee day map: manual work_schedule_cell_overrides take precedence over approved leaves
    const empDayMap = new Map<string, Map<string, LeaveLedgerDayEntry>>();
    const ensureEmpMap = (empId: string) => {
      let m = empDayMap.get(empId);
      if (!m) {
        m = new Map();
        empDayMap.set(empId, m);
      }
      return m;
    };

    for (const req of approvedLeaves.items) {
      const m = ensureEmpMap(req.employeeId);
      const sym = formatLeaveExcelSymbol(req.leaveType, req.session, req.compHours);
      const cur = new Date(`${req.startDate}T00:00:00Z`);
      const end = new Date(`${req.endDate}T00:00:00Z`);
      while (cur.getTime() <= end.getTime()) {
        const ymd = cur.toISOString().slice(0, 10);
        if (ymd >= yearStart && ymd <= yearEnd) {
          m.set(ymd, { shiftCode: sym, note: req.reason, isManual: false });
        }
        cur.setUTCDate(cur.getUTCDate() + 1);
      }
    }

    for (const ov of wsOverrides) {
      const m = ensureEmpMap(ov.employeeId);
      m.set(ov.workDate, {
        shiftCode: ov.shiftCode,
        note: ov.cellNote,
        isManual: true,
      });
    }

    const rulesBundle = this.shiftRules ? await this.shiftRules.ensureSeeded(deptKey) : null;
    const activeShiftRules = rulesBundle?.rules;

    const rows: LeaveLedgerRowDto[] = orderedEmps.map((emp) => {
      const cfg = configsMap.get(emp.id);
      const dayEntries = empDayMap.get(emp.id) ?? new Map<string, LeaveLedgerDayEntry>();
      const entryInputs = Array.from(dayEntries.entries()).map(([workDate, entry]) => ({
        workDate,
        shiftCode: entry.shiftCode,
        note: entry.note,
      }));

      const calc = calculateEmployeeLeaveLedger(
        {
          year,
          contractDateYMD: cfg?.contractDate ?? null,
          annualEntitlement: cfg?.annualEntitlementDays ?? null,
          seniorityDaysOverride: cfg?.seniorityDaysOverride ?? null,
          carryOverDays: cfg?.carryOverDays ?? 0,
          carryOverExpiryDateYMD: cfg?.carryOverExpiryDate ?? `${year}-03-31`,
          asOfDateYMD: `${year}-12-31`,
        },
        entryInputs,
      );

      const monthDays: Record<string, LeaveLedgerDayEntry> = {};
      const monthCounters = emptyCounters();
      const ytdUpToMonthCounters = emptyCounters();

      for (const [dateIso, entry] of dayEntries) {
        const mNum = Number(dateIso.slice(5, 7));
        const ev = evaluateShift({
          department: deptKey,
          rawShiftCode: entry.shiftCode,
          rules: activeShiftRules,
        });
        if (activeShiftRules ? !isOffShiftEvaluation(ev) : !isOffCode(entry.shiftCode)) continue;

        if (dateIso.startsWith(monthPrefix)) {
          monthDays[dateIso] = entry;
          if (activeShiftRules) addEvaluatedShiftToLeaveLedger(monthCounters, ev);
          else addCodeToCounters(monthCounters, entry.shiftCode);
        }
        if (mNum <= month) {
          if (activeShiftRules) addEvaluatedShiftToLeaveLedger(ytdUpToMonthCounters, ev);
          else addCodeToCounters(ytdUpToMonthCounters, entry.shiftCode);
        }
      }

      const selSnap = calc.months[month - 1]!;
      const decSnap = calc.months[11]!;
      const monthlyBreakdown = calc.months.map((ms) => ({
        month: ms.month,
        tn: ms.usedAnnualInMonth,
        cumulativeTn: ms.cumulativeUsedAnnual,
        remaining: ms.availableEndOfMonth,
      }));

      return {
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        department: emp.department,
        position: emp.position,
        isActive: emp.isActive,
        contractDate: cfg?.contractDate ?? null,
        annualEntitlementDays: calc.annualEntitlement,
        seniorityDays: calc.seniorityDays,
        carryOverDays: calc.carryOverDays,
        carryOverExpiryDate: calc.carryOverExpiryDateYMD,
        totalEntitlementDays: calc.totalEntitlement,
        notes: cfg?.notes ?? null,
        monthDays,
        monthSummary: {
          ...monthCounters,
          NCO: selSnap.counts.NCO,
          remainingEndOfMonth: selSnap.availableEndOfMonth,
          isOverdrawn: selSnap.isOverdrawn,
        },
        ytdSummary: {
          ...ytdUpToMonthCounters,
          NCO: calc.ytdTotals.NCO,
          remainingEndOfYear: decSnap.fullYearRemainingEndOfMonth,
          isOverdrawn: decSnap.isOverdrawn,
        },
        monthlyBreakdown,
      };
    });

    return { year, month, daysInMonth, rows };
  }

  async setCell(
    params: {
      department?: string;
      employeeId: string;
      workDate: string;
      shiftCode: string;
      cellNote?: string | null;
    },
    ctx: ActorContext,
  ) {
    const emp = await this.employees.findById(params.employeeId);
    if (!emp) throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
    const dept = params.department?.trim() || emp.department || 'BD';

    const res = await this.workScheduleService.setCellOverride(
      {
        department: dept,
        employeeId: emp.id,
        workDate: params.workDate,
        shiftCode: params.shiftCode,
        cellNote: params.cellNote ?? null,
        resetToTemplate: !params.shiftCode.trim(),
      },
      ctx,
    );

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.LEAVE_LEDGER_CELL_UPDATED,
      { type: 'leave_ledger_cell', id: `${emp.employeeCode}:${params.workDate}` },
      { employeeCode: emp.employeeCode, workDate: params.workDate, shiftCode: params.shiftCode },
    );

    return res;
  }

  async updateConfig(
    employeeId: string,
    payload: {
      year: number;
      contractDate?: string | null;
      annualEntitlementDays?: number;
      seniorityDaysOverride?: number | null;
      carryOverDays?: number;
      carryOverExpiryDate?: string | null;
      notes?: string | null;
    },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<LeaveLedgerConfig> {
    const emp = await this.employees.findById(employeeId);
    if (!emp) throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');

    const now = this.clock.now().toISOString();
    const existingRows = await this.db.query<{
      id: string;
      contract_date: string | null;
      annual_entitlement_days: number;
      seniority_days_override: number | null;
      carry_over_days: number;
      carry_over_expiry_date: string | null;
      notes: string | null;
    }>('SELECT * FROM leave_ledger_configs WHERE employee_id = ? AND year = ? LIMIT 1', [
      employeeId,
      payload.year,
    ]);
    const prev = existingRows[0];

    const record: LeaveLedgerConfig = {
      id: prev?.id ?? newId(),
      employeeId,
      year: payload.year,
      contractDate:
        payload.contractDate !== undefined ? payload.contractDate : (prev?.contract_date ?? null),
      annualEntitlementDays:
        payload.annualEntitlementDays ?? Number(prev?.annual_entitlement_days ?? 12),
      seniorityDaysOverride:
        payload.seniorityDaysOverride !== undefined
          ? payload.seniorityDaysOverride
          : (prev?.seniority_days_override ?? null),
      carryOverDays:
        payload.carryOverDays !== undefined
          ? Math.max(0, Math.min(2, payload.carryOverDays))
          : Number(prev?.carry_over_days ?? 0),
      carryOverExpiryDate:
        payload.carryOverExpiryDate !== undefined
          ? payload.carryOverExpiryDate
          : (prev?.carry_over_expiry_date ?? `${payload.year}-03-31`),
      notes: payload.notes !== undefined ? (payload.notes?.trim() || null) : (prev?.notes ?? null),
      updatedBy: ctx.adminId,
      createdAt: now,
      updatedAt: now,
    };

    await this.db.execute(
      `INSERT INTO leave_ledger_configs (
         id, employee_id, year, contract_date, annual_entitlement_days,
         seniority_days_override, carry_over_days, carry_over_expiry_date,
         notes, updated_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, year) DO UPDATE SET
         contract_date = EXCLUDED.contract_date,
         annual_entitlement_days = EXCLUDED.annual_entitlement_days,
         seniority_days_override = EXCLUDED.seniority_days_override,
         carry_over_days = EXCLUDED.carry_over_days,
         carry_over_expiry_date = EXCLUDED.carry_over_expiry_date,
         notes = EXCLUDED.notes,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [
        record.id,
        record.employeeId,
        record.year,
        record.contractDate,
        record.annualEntitlementDays,
        record.seniorityDaysOverride,
        record.carryOverDays,
        record.carryOverExpiryDate,
        record.notes,
        record.updatedBy,
        record.createdAt,
        record.updatedAt,
      ],
    );

    // Keep Bot leave_balances annual limit aligned with leave_ledger_configs (for Zalo lookup)
    if (payload.annualEntitlementDays !== undefined || payload.seniorityDaysOverride !== undefined) {
      try {
        const seniority =
          record.seniorityDaysOverride !== null && record.seniorityDaysOverride !== undefined
            ? record.seniorityDaysOverride
            : this.computeSeniorityDays(record.contractDate, record.year);
        const annualUnits = Math.round((record.annualEntitlementDays + seniority) * 2);
        await this.db.execute(
          `UPDATE leave_balances
           SET annual_limit_units = ?, updated_at = ?
           WHERE employee_id = ? AND year = ?`,
          [annualUnits, now, employeeId, record.year],
        );
      } catch {
        // Non-fatal if leave_balances row does not exist yet for that year
      }
    }

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.LEAVE_LEDGER_CONFIG_UPDATED,
      { type: 'leave_ledger_config', id: `${emp.employeeCode}:${payload.year}` },
      { employeeCode: emp.employeeCode, year: payload.year, carryOverDays: record.carryOverDays },
    );

    if (!options?.fromExternalSync && this.onConfigChangedHook) {
      await this.onConfigChangedHook({
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        year: record.year,
        contractDate: record.contractDate,
        annualEntitlementDays: record.annualEntitlementDays,
        seniorityDaysOverride: record.seniorityDaysOverride,
        carryOverDays: record.carryOverDays,
        carryOverExpiryDate: record.carryOverExpiryDate,
        notes: record.notes,
        updatedAt: record.updatedAt,
      });
    }

    return record;
  }

  async exportExcel(params: { year: number; month: number; department?: string }): Promise<{
    buffer: Buffer;
    fileName: string;
  }> {
    const ledger = await this.getLedger({
      year: params.year,
      month: params.month,
      department: params.department,
      status: 'ACTIVE',
    });

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Phep T${pad2(params.month)}-${params.year}`);
    const dayCols = Array.from({ length: ledger.daysInMonth }, (_, i) => i + 1);

    const headers = [
      'TT',
      'Họ và tên',
      'Mã NV',
      'Chức vụ',
      'P.Năm',
      'Th.Niên',
      'P.Tồn',
      'Tổng P',
      ...dayCols.map(String),
      'TN',
      `TN1-${params.month}`,
      'PC',
      'L',
      'BL',
      'NT',
      'BT',
      'NB',
      'OL',
      'BH',
      'TS',
      'Ghi chú',
    ];

    ws.mergeCells(1, 1, 1, headers.length);
    const title = ws.getCell(1, 1);
    title.value = `BẢNG THEO DÕI PHÉP NĂM ${params.year} — THÁNG ${pad2(params.month)} (BP. ${params.department || 'BD'})`;
    title.font = { name: 'Times New Roman', size: 13, bold: true };
    title.alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(1).height = 28;

    const headerRow = ws.getRow(2);
    headers.forEach((h, i) => {
      const c = headerRow.getCell(i + 1);
      c.value = h;
      c.font = { name: 'Times New Roman', size: 10, bold: true };
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFD1FAE5' } };
      c.border = {
        top: { style: 'thin' },
        left: { style: 'thin' },
        bottom: { style: 'thin' },
        right: { style: 'thin' },
      };
    });
    headerRow.height = 24;

    ledger.rows.forEach((row, rIdx) => {
      const r = ws.getRow(rIdx + 3);
      const dayVals = dayCols.map((d) => {
        const key = `${params.year}-${pad2(params.month)}-${pad2(d)}`;
        return row.monthDays[key]?.shiftCode ?? '';
      });
      const vals = [
        rIdx + 1,
        row.fullName,
        row.employeeCode,
        row.position ?? '',
        row.annualEntitlementDays,
        row.seniorityDays,
        row.carryOverDays,
        row.totalEntitlementDays,
        ...dayVals,
        row.monthSummary.TN || '',
        row.ytdSummary.TN || '',
        row.monthSummary.remainingEndOfMonth,
        row.monthSummary.L || '',
        row.monthSummary.BL || '',
        row.monthSummary.NT || '',
        row.monthSummary.BT || '',
        row.monthSummary.NB || '',
        row.monthSummary.OL || '',
        row.monthSummary.BH || '',
        row.monthSummary.TS || '',
        row.notes ?? '',
      ];
      vals.forEach((v, i) => {
        const cell = r.getCell(i + 1);
        cell.value = v;
        cell.font = { name: 'Times New Roman', size: 10 };
        cell.alignment = { horizontal: i === 1 || i === headers.length - 1 ? 'left' : 'center', vertical: 'middle' };
        cell.border = {
          top: { style: 'thin' },
          left: { style: 'thin' },
          bottom: { style: 'thin' },
          right: { style: 'thin' },
        };
        if (i >= 8 && i < 8 + ledger.daysInMonth && typeof v === 'string' && v) {
          const up = v.toUpperCase();
          if (up.includes('NP') || up.includes('P')) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF16A34A' } };
            cell.font = { name: 'Times New Roman', size: 9, bold: true, color: { argb: 'FFFFFFFF' } };
          } else if (up === 'L' || up === '1/2L' || up === 'BL') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFBAE6FD' } };
          } else if (up === 'NT') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFA8DFBA' } };
          } else if (up.startsWith('NB') || up === 'BT') {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF08A' } };
          } else {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFECDD3' } };
          }
        }
      });
    });

    ws.getColumn(1).width = 5;
    ws.getColumn(2).width = 22;
    ws.getColumn(3).width = 10;
    ws.getColumn(4).width = 16;
    for (let c = 5; c <= 8; c += 1) ws.getColumn(c).width = 7;
    for (let c = 9; c < 9 + ledger.daysInMonth; c += 1) ws.getColumn(c).width = 5;

    const out = await wb.xlsx.writeBuffer();
    return {
      buffer: Buffer.from(out),
      fileName: `BANG_PHEP_THANG_${pad2(params.month)}_${params.year}.xlsx`,
    };
  }
}
