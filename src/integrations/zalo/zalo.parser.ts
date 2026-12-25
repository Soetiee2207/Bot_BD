import { compareIsoDates, isValidIsoDate } from '../../domain/calendar.js';
import {
  TYPES_REQUIRING_REASON,
  type LeaveSession,
  type LeaveType,
} from '../../domain/leave.js';
import { parseLeadingOvertimeTimeRange } from '../../domain/overtime-time.js';
import {
  WORK_REPORT_USAGE_HINTS,
  parseZaloDailyPlanBlock,
  parseZaloWorkReportBlock,
} from './zalo.work-report-parser.js';

export { parseZaloDailyPlanBlock, parseZaloWorkReportBlock } from './zalo.work-report-parser.js';

export type LeaveCommandCode =
  | 'xnt'
  | 'xnp'
  | 'xnol'
  | 'xnb'
  | 'xnl'
  | 'xnbl'
  | 'xnbt'
  | 'xnbh'
  | 'xnts'
  | 'xnct'
  | 'xbl'
  | 'xbt'
  | 'xbh'
  | 'xts'
  | 'xct'
  | 'xl';

export type ZaloCommandCode =
  | LeaveCommandCode
  | 'dk'
  | 'hd'
  | 'intro'
  | 'dc'
  | 'huy'
  | 'tracuu'
  | 'tc'
  | 'bc'
  | 'kh'
  | 'khbs'
  | 'baocaongay'
  | 'baocaongaybs'
  | 'kehoachngay'
  | 'kehoachngaybs';

export interface ParsedZaloLeaveDateRange {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  /** Populated when per-date sessions differ across entries (e.g. 11/12 0,5 chiều, 12/12 0,5 sáng). */
  session?: LeaveSession;
}

export interface ParsedZaloLeaveCommand {
  kind: 'PARSED';
  command: LeaveCommandCode;
  leaveType: LeaveType;
  employeeRef: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  session: LeaveSession;
  reason: string | null;
  /** Populated when multiple non-consecutive dates/ranges are separated by commas (e.g. 11/12,13/12). */
  dateRanges?: ParsedZaloLeaveDateRange[];
}

export interface ParsedZaloRegisterCommand {
  kind: 'REGISTER';
  command: 'dk';
  employeeCode: string;
  fullName: string;
}

export interface ParsedZaloHelpCommand {
  kind: 'HELP';
  command: 'hd';
}

export interface ParsedZaloIntroCommand {
  kind: 'INTRO';
  command: 'intro';
}

export interface ParsedZaloAmendCommand {
  kind: 'AMEND';
  command: 'dc';
  employeeRef: string;
  leaveType: LeaveType;
  oldStartDate: string;
  oldEndDate: string;
  oldSession: LeaveSession;
  newStartDate: string;
  newEndDate: string;
  newSession: LeaveSession;
}

export interface ParsedZaloLookupCommand {
  kind: 'LOOKUP';
  command: 'tracuu';
  employeeRef: string | null;
}

export interface ParsedZaloCancelCommand {
  kind: 'CANCEL';
  command: 'huy';
  employeeRef: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  session: LeaveSession | null;
}

export interface ParsedZaloOvertimeCommand {
  kind: 'OVERTIME';
  command: 'tc';
  employeeRefs: string[];
  workDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  hours: number;
  workDescription: string;
}

export interface ParsedZaloCompLeaveEntry {
  compHours: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  session: LeaveSession;
}

export interface ParsedZaloCompLeaveCommand {
  kind: 'COMP_LEAVE';
  command: 'xnb';
  employeeRefs: string[];
  compHours: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  session: LeaveSession;
  reason: string;
  /** Populated when multiple `[số giờ] [ngày]` pairs are given on one `xnb` line. */
  entries?: ParsedZaloCompLeaveEntry[];
}

export interface ParsedZaloWorkReportCommand {
  kind: 'WORK_REPORT';
  command: 'bc' | 'baocaongay' | 'baocaongaybs';
  isSupplement: boolean;
  teamHint: string | null;
  reportDate: string; // YYYY-MM-DD
  doneItems: Array<{
    employeeRefs: string[];
    content: string;
    timeRange: string | null;
    completionPct: string | null;
    adjustmentNote: string | null;
  }>;
  nextPlanItems: Array<{ content: string }>;
}

export interface ParsedZaloDailyPlanCommand {
  kind: 'DAILY_PLAN';
  command: 'kh' | 'khbs' | 'kehoachngay' | 'kehoachngaybs';
  isSupplement?: boolean;
  teamHint: string | null;
  planDate: string; // YYYY-MM-DD
  rows: Array<{
    employeeRef: string;
    task1: string | null;
    task2: string | null;
    task3: string | null;
    note: string | null;
  }>;
}

export interface InvalidSyntaxResult {
  kind: 'INVALID_SYNTAX';
  command: ZaloCommandCode;
  message: string;
}

export interface NotACommandResult {
  kind: 'NOT_A_COMMAND';
}

export type ZaloParseResult =
  | ParsedZaloLeaveCommand
  | ParsedZaloCompLeaveCommand
  | ParsedZaloOvertimeCommand
  | ParsedZaloWorkReportCommand
  | ParsedZaloDailyPlanCommand
  | ParsedZaloRegisterCommand
  | ParsedZaloHelpCommand
  | ParsedZaloIntroCommand
  | ParsedZaloAmendCommand
  | ParsedZaloCancelCommand
  | ParsedZaloLookupCommand
  | InvalidSyntaxResult
  | NotACommandResult;

export type ZaloMultiLineResult =
  | { kind: 'NOT_A_COMMAND' }
  | { kind: 'SINGLE'; result: Exclude<ZaloParseResult, NotACommandResult> }
  | {
      kind: 'BATCH';
      items: Array<{
        lineNumber: number;
        rawLine: string;
        parsed: ZaloParseResult;
      }>;
    };

export interface ZaloCommandParserOptions {
  botNames?: string[];
  businessTimezone: string;
  now?: Date;
}

const COMMAND_TO_TYPE: Record<LeaveCommandCode, LeaveType> = {
  xnt: 'WEEKLY',
  xnp: 'ANNUAL',
  xnol: 'UNPAID',
  xnb: 'COMPENSATORY',
  xnl: 'HOLIDAY',
  xnbl: 'HOLIDAY_COMP',
  xnbt: 'WEEKLY_COMP',
  xnbh: 'INSURANCE',
  xnts: 'MATERNITY',
  xnct: 'BUSINESS_TRIP',
  xbl: 'HOLIDAY_COMP',
  xbt: 'WEEKLY_COMP',
  xbh: 'INSURANCE',
  xts: 'MATERNITY',
  xct: 'BUSINESS_TRIP',
  xl: 'HOLIDAY',
};

export type ParsedSingleDateResult =
  | { ok: true; iso: string }
  | { ok: false; code: 'MISSING_YEAR' | 'INVALID_DATE'; raw: string };

export type ParsedDateRangeResult =
  | { ok: true; startDate: string; endDate: string }
  | { ok: false; code: 'MISSING_YEAR' | 'INVALID_DATE' | 'INVALID_RANGE'; raw: string };

export function formatDateParseError(
  res: Exclude<ParsedSingleDateResult | ParsedDateRangeResult, { ok: true }>,
  label = 'Ngày',
): string {
  if (res.code === 'MISSING_YEAR') {
    return `${label} "${res.raw}" thiếu năm. Vui lòng nhập đủ Ngày/Tháng/Năm (ví dụ: 1/1/27 hoặc 01/01/2027).`;
  }
  if (res.code === 'INVALID_RANGE') {
    return `Khoảng ngày "${res.raw}" không hợp lệ (ngày kết thúc phải >= ngày bắt đầu, định dạng DD/MM/YY-DD/MM/YY).`;
  }
  return `${label} "${res.raw}" không hợp lệ (vui lòng nhập đủ Ngày/Tháng/Năm, ví dụ: 1/1/27 hoặc 01/01/2027).`;
}

const HINT_XNL =
  'Mẫu đúng: xnl [Họ và Tên] [Ngày/Tháng/Năm hoặc Khoảng ngày] [0,5 Sáng/Chiều hoặc Cả ngày] [Lý do (tùy chọn)]\nVí dụ: xnl Trần Thị Thơm 1/1/27 (bắt buộc nhập đủ năm; không bắt buộc lý do; ghi "Cả ngày" hoặc bỏ trống buổi đều tính Cả ngày)';
const HINT_XNBL =
  'Mẫu đúng: xnbl [Họ và Tên] [Ngày/Tháng/Năm hoặc Khoảng ngày] [0,5 Sáng/Chiều hoặc Cả ngày] [Lý do (tùy chọn)]\nVí dụ: xnbl Lưu Văn Công 20/11/26 (bắt buộc nhập đủ năm; không bắt buộc lý do; ghi "Cả ngày" hoặc bỏ trống buổi đều được)';
const HINT_XNBT =
  'Mẫu đúng: xnbt [Họ và Tên] [Ngày/Tháng/Năm hoặc Khoảng ngày] [0,5 Sáng/Chiều hoặc Cả ngày] [Lý do (tùy chọn)]\nVí dụ: xnbt Hoàng Văn Thiết 20/11/26 (bắt buộc nhập đủ năm; không bắt buộc lý do; ghi "Cả ngày" hoặc bỏ trống buổi đều được)';
const HINT_XNBH =
  'Mẫu đúng: xnbh [Họ và Tên] [Ngày/Tháng/Năm hoặc Khoảng ngày] [0,5 Sáng/Chiều hoặc Cả ngày] Lý do [Nội dung]\nVí dụ: xnbh Đỗ Thị Thủy 20/11/26 Lý do Nghỉ ốm hưởng BHXH';
const HINT_XNTS =
  'Mẫu đúng: xnts [Họ và Tên] [Ngày/Tháng/Năm hoặc Khoảng ngày] [0,5 Sáng/Chiều hoặc Cả ngày] Lý do [Nội dung]\nVí dụ: xnts Nguyễn Thị Lê 20/11/26-25/11/26 Lý do Nghỉ thai sản';
const HINT_XNCT =
  'Mẫu đúng: xnct [Họ và Tên] [Ngày/Tháng/Năm hoặc Khoảng ngày] [0,5 Sáng/Chiều hoặc Cả ngày] Lý do [Nội dung]\nVí dụ: xnct Nguyễn Nhật Minh 20/11/26 Lý do Công tác Hà Nội';

const USAGE_HINTS: Record<ZaloCommandCode, string> = {
  xnt: 'Mẫu đúng: xnt [Họ và Tên] [Ngày/Tháng/Năm]\nVí dụ: xnt Nguyễn Thị Chinh 1/1/27 (bắt buộc nhập đủ năm; nghỉ cả ngày; tối đa 1 ngày/tuần)',
  xnp:
    'Mẫu đúng: xnp [Họ và Tên] [Ngày/Tháng/Năm / Nhiều ngày] [0,5 Sáng/Chiều hoặc Cả ngày] Lý do [Nội dung]\nVí dụ: xnp Nguyễn Thị Chinh 11/12/26 0,5 chiều, 12/12/26 0,5 sáng Lý do Việc gia đình (bắt buộc đủ năm; ngày liền dùng 30/12/26-02/01/27; bỏ trống buổi = Cả ngày; "Lý do" không bắt buộc dấu ":")',
  xnol:
    'Mẫu đúng: xnol [Họ và Tên] [Ngày/Tháng/Năm] [0,5 Sáng/Chiều hoặc Cả ngày] Lý do [Nội dung]\nVí dụ: xnol Bùi Thị Hương 1/1/27 cả ngày Lý do Việc cá nhân (bắt buộc đủ năm; ghi "Cả ngày" hoặc bỏ trống buổi đều tính Cả ngày; "Lý do" không bắt buộc dấu ":")',
  xnb: 'Mẫu đúng: xnb [Tên] [Số giờ] [Ngày/Tháng/Năm] hoặc xnb [Tên] [Ngày/Tháng/Năm] [Số giờ] (0.5 <= giờ < 24) [Lý do: ... (tùy chọn)]\nVí dụ: xnb Nguyễn Thị Lê 2.5 6/10/26, 2,5 12/10/26 (hoặc xnb Nguyễn Thị Yến 07/12/26 0.5 Lý do: ...)',
  xnl: HINT_XNL,
  xnbl: HINT_XNBL,
  xnbt: HINT_XNBT,
  xnbh: HINT_XNBH,
  xnts: HINT_XNTS,
  xnct: HINT_XNCT,
  xbl: HINT_XNBL,
  xbt: HINT_XNBT,
  xbh: HINT_XNBH,
  xts: HINT_XNTS,
  xct: HINT_XNCT,
  xl: HINT_XNL,
  dk: 'Mẫu đúng: dk [Họ và Tên]\nVí dụ: dk Nguyễn Thị Chinh',
  hd: 'Mẫu đúng: hd',
  intro: 'Mẫu đúng: intro',
  dc:
    'Mẫu đúng: dc [Họ và Tên] [Loại nghỉ: xnt/xnp/xnol/xnb/xnl/xnbl/xnbt/xnbh/xnts/xnct] [Ngày/Tháng/Năm cũ (Buổi)] - [Ngày/Tháng/Năm mới (Buổi)]\nVí dụ: dc Nguyễn Thị Chinh xnp 20/11/26 0,5 sáng - 1/1/27 0,5 chiều (bắt buộc đủ năm; không nhập buổi = Cả ngày)',
  huy: 'Mẫu đúng: huy [Họ và Tên] [Loại nghỉ: xnt/xnp/xnol/xnb/xnl/xnbl/xnbt/xnbh/xnts/xnct] [Ngày/Tháng/Năm]\nVí dụ: huy Nguyễn Thị Chinh xnp 1/1/27 (hoặc huy Nguyễn Thị Chinh xnp 20/11/26 0,5 sáng)',
  tracuu: 'Mẫu đúng: tracuu [Họ và Tên] (hoặc bỏ trống để tự tra cứu)\nVí dụ: tracuu Nguyễn Nhật Minh',
  tc: 'Mẫu đúng: tc [Tên 1, Tên 2] [Ngày/Tháng/Năm] [Từ giờ-Đến giờ] [Công việc]\nVí dụ: tc Lưu Văn Công, Hoàng Văn Thiết 28/11/26 17:00-21:00 Sửa máy cắt green (bắt buộc đủ năm; hỗ trợ 17h-21h, 17h30-21h30, từ 17:00 đến 21:00)',
  ...WORK_REPORT_USAGE_HINTS,
};

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function sanitizeZaloInputText(text: string): string {
  return text
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ');
}

export function stripBotMentionPrefix(text: string, botNames: string[] = []): string {
  let current = sanitizeZaloInputText(text).trim();
  if (!current.startsWith('@')) return current;

  const cleanNames = [...new Set(botNames.map((n) => n.trim()).filter((n) => n.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  const cmdLookahead =
    '(?=\\/?(?:xnt|xnp|xnol|xnb|xnl|xnbl|xnbt|xnbh|xnts|xnct|xbl|xbt|xbh|xts|xct|xl|dk|hd|intro|dc|huy|tracuu|tc|baocaongaybs|baocaongay|kehoachngaybs|kehoachngay|khbs|bc|kh)(?:\\s|:|$))';
  const repeatedFallbackRe = new RegExp(
    `^(?:@[^\\r\\n/@]{1,80}?\\s+){1,5}${cmdLookahead}`,
    'i',
  );

  // Loop so repeated @Bot mentions (e.g. "@Bot Nghỉ phép @Bot Nghỉ phép baocaongay ...") are all stripped.
  for (let pass = 0; pass < 5 && current.startsWith('@'); pass++) {
    let matchedConfigured = false;
    for (const name of cleanNames) {
      const re = new RegExp(`^@${escapeRegex(name)}(?=[\\s,.:;!?]|$)`, 'i');
      if (re.test(current)) {
        current = current.replace(re, '').replace(/^[,.:;!?]+\s*/, '').trim();
        matchedConfigured = true;
        break;
      }
    }
    if (matchedConfigured) continue;

    if (repeatedFallbackRe.test(current)) {
      current = current.replace(repeatedFallbackRe, '').trim();
    }
    break;
  }

  return current;
}

function cleanEmployeeRef(raw: string): string {
  let s = raw
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/^[,.:;!?]+\s*/, '')
    .replace(/\s*[,:;!?]+$/, '');
  // Strip trailing sentence period only when not a single-letter initial (e.g. "C." or "A.")
  if (/(?:^|\s)\p{L}{2,}\.$/u.test(s)) {
    s = s.slice(0, -1).trim();
  }
  return s;
}

function normalizeDateSlashes(text: string): string {
  return text.replace(
    /(\d{1,2})\s*\/\s*(\d{1,2})(?:\s*\/\s*(\d{4}|\d{2}))?/g,
    (_m, d: string, mo: string, y?: string) => (y ? `${d}/${mo}/${y}` : `${d}/${mo}`),
  );
}

function parseSingleDate(raw: string): ParsedSingleDateResult {
  const s = normalizeDateSlashes(raw.trim())
    .replace(/^[([{<]+/, '')
    .replace(/[.,:;!?)\]}>]+$/, '');
  const dmyFull = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(s);
  if (dmyFull) {
    const dd = dmyFull[1]!.padStart(2, '0');
    const mm = dmyFull[2]!.padStart(2, '0');
    const yyyyNum = dmyFull[3]!.length === 2 ? 2000 + Number(dmyFull[3]!) : Number(dmyFull[3]!);
    if (yyyyNum < 2020 || yyyyNum > 2099) {
      return { ok: false, code: 'INVALID_DATE', raw: s || raw.trim() };
    }
    const iso = `${String(yyyyNum).padStart(4, '0')}-${mm}-${dd}`;
    return isValidIsoDate(iso)
      ? { ok: true, iso }
      : { ok: false, code: 'INVALID_DATE', raw: s || raw.trim() };
  }

  const dmyShort = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (dmyShort) {
    return { ok: false, code: 'MISSING_YEAR', raw: s };
  }

  return { ok: false, code: 'INVALID_DATE', raw: s || raw.trim() };
}

function parseDateOrRange(raw: string): ParsedDateRangeResult {
  const s = normalizeDateSlashes(raw.trim()).replace(/[–—]/g, '-');
  if (s.includes('-')) {
    const parts = s.split('-').map((p) => p.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      return { ok: false, code: 'INVALID_DATE', raw: raw.trim() };
    }
    const start = parseSingleDate(parts[0]);
    if (!start.ok) return start;
    const end = parseSingleDate(parts[1]);
    if (!end.ok) return end;

    if (compareIsoDates(end.iso, start.iso) < 0) {
      return { ok: false, code: 'INVALID_RANGE', raw: raw.trim() };
    }
    return { ok: true, startDate: start.iso, endDate: end.iso };
  }

  const single = parseSingleDate(s);
  if (!single.ok) return single;
  return { ok: true, startDate: single.iso, endDate: single.iso };
}

function parseSessionToken(raw: string): LeaveSession | null {
  const normalized = raw
    .trim()
    .replace(/^[\s.,:;!?()[\]]+|[\s.,:;!?()[\]]+$/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (/^(?:(?:0[.,]5|1\/2)\s*)?(?:sáng|sang)$/.test(normalized)) return 'MORNING';
  if (/^(?:(?:0[.,]5|1\/2)\s*)?(?:chiều|chieu)$/.test(normalized)) return 'AFTERNOON';
  if (/^(?:cả\s*ngày|ca\s*ngay|1\s*ngày|1\s*ngay)$/.test(normalized)) return 'FULL_DAY';
  return null;
}

const REASON_SECTION_RE = /(?:^|[\s.,:;!?])l[ýyíi]\s*do(?:\s*[:\-,;.–—]+\s*|\s+)([\s\S]*)$/i;

const LEAVE_TYPE_ALIAS_MATCHERS: ReadonlyArray<{ type: LeaveType; pattern: RegExp }> = [
  { type: 'WEEKLY', pattern: /^(\/?x?nt|ngh[ỉi]\s*tu[ầa]n|nghi\s*tuan)(?=[\s,:;.]|$)/i },
  {
    type: 'ANNUAL',
    pattern: /^(\/?x?np|ngh[ỉi]\s*ph[eé]p(?:\s*n[ăa]m)?|nghi\s*phep(?:\s*nam)?)(?=[\s,:;.]|$)/i,
  },
  {
    type: 'UNPAID',
    pattern: /^(\/?xnol|\/?ol|ngh[ỉi]\s*kh[ôo]ng\s*l[ươu][ơo]ng|nghi\s*khong\s*luong)(?=[\s,:;.]|$)/i,
  },
  { type: 'HOLIDAY_COMP', pattern: /^(\/?(?:xn|x)?bl|ngh[ỉi]\s*b[ùu]\s*l[ễe]|nghi\s*bu\s*le)(?=[\s,:;.]|$)/i },
  { type: 'WEEKLY_COMP', pattern: /^(\/?(?:xn|x)?bt|b[ùu]\s*tu[ầa]n|bu\s*tuan)(?=[\s,:;.]|$)/i },
  { type: 'COMPENSATORY', pattern: /^(\/?x?nb|ngh[ỉi]\s*b[ùu]|nghi\s*bu)(?=[\s,:;.]|$)/i },
  {
    type: 'INSURANCE',
    pattern: /^(\/?(?:xn|x)?bh|ngh[ỉi]\s*b[ảa]o\s*hi[ểe]m|nghi\s*bao\s*hiem)(?=[\s,:;.]|$)/i,
  },
  {
    type: 'MATERNITY',
    pattern: /^(\/?(?:xn|x)?ts|ngh[ỉi]\s*thai\s*s[ảa]n|nghi\s*thai\s*san)(?=[\s,:;.]|$)/i,
  },
  { type: 'BUSINESS_TRIP', pattern: /^(\/?(?:xn|x)?ct|c[ôo]ng\s*t[áa]c|cong\s*tac)(?=[\s,:;.]|$)/i },
  { type: 'HOLIDAY', pattern: /^(\/?(?:xn|x)?l|ngh[ỉi]\s*l[ễe]|nghi\s*le)(?=[\s,:;.]|$)/i },
];

function extractLeaveTypePrefix(input: string): { leaveType: LeaveType; rest: string } | null {
  const trimmed = input.trim();
  for (const matcher of LEAVE_TYPE_ALIAS_MATCHERS) {
    const match = matcher.pattern.exec(trimmed);
    if (match) {
      return {
        leaveType: matcher.type,
        rest: trimmed.slice(match[0].length).replace(/^[\s,:;]+/, '').trim(),
      };
    }
  }
  return null;
}

function parseDateAndOptionalSession(
  rawSide: string,
): { startDate: string; endDate: string; session: LeaveSession } | { error: string } {
  const normalized = normalizeDateSlashes(rawSide.trim()).replace(
    /(\d{1,2}\/\d{1,2}(?:\/(?:\d{4}|\d{2}))?)\s*[-–—]\s*(\d{1,2}\/\d{1,2}(?:\/(?:\d{4}|\d{2}))?)/,
    '$1-$2',
  );
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { error: 'Thiếu ngày nghỉ.' };
  }
  const range = parseDateOrRange(tokens[0]!);
  if (!range.ok) {
    return { error: formatDateParseError(range, 'Ngày') };
  }
  const sessionRaw = tokens.slice(1).join(' ').trim();
  if (!sessionRaw) {
    return { startDate: range.startDate, endDate: range.endDate, session: 'FULL_DAY' };
  }
  const session = parseSessionToken(sessionRaw);
  if (!session) {
    return { error: `Buổi nghỉ "${sessionRaw}" không hợp lệ (chọn 0,5 Sáng, 0,5 Chiều hoặc Cả ngày).` };
  }
  return { startDate: range.startDate, endDate: range.endDate, session };
}

const EXPLICIT_CODE_TOKEN_RE =
  /^(?:\d{2,10}|[A-Za-z]{1,6}\d+[A-Za-z0-9._-]*|[A-Za-z0-9]+_[A-Za-z0-9_]+)$/;

const LEAVE_TYPE_ANCHOR_RE =
  /(?:^|[\s,:;])(\/?(?:xnt|xnp|xnol|xnb|xnl|xnbl|xnbt|xnbh|xnts|xnct|xbl|xbt|xbh|xts|xct|xl|nt|np|ol|nb|bl|bt|bh|ts|ct)|ngh[ỉi]\s+(?:tu[ầa]n|ph[eé]p(?:\s+n[ăa]m)?|kh[ôo]ng\s+l[ươu][ơo]ng|b[ùu]\s+l[ễe]|b[ùu]|b[ảa]o\s+hi[ểe]m|thai\s+s[ảa]n|l[ễe])|nghi\s+(?:tuan|phep(?:\s+nam)?|khong\s+luong|bu\s+le|bu|bao\s+hiem|thai\s+san|le)|b[ùu]\s+tu[ầa]n|bu\s+tuan|c[ôo]ng\s+t[áa]c|cong\s+tac)(?=[\s,:;.]|$)/i;

function splitBeforeLeaveTypeAnchor(rest: string): { employeeRef: string; afterEmp: string } | null {
  const m = LEAVE_TYPE_ANCHOR_RE.exec(rest);
  if (!m) return null;
  const anchorStart = m.index + (m[0].length - m[1]!.length);
  const employeeRef = cleanEmployeeRef(rest.slice(0, anchorStart));
  const afterEmp = rest.slice(anchorStart).trim();
  return { employeeRef, afterEmp };
}

function parseZaloAmendCommand(rest: string): ZaloParseResult {
  if (!rest) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Thiếu thông tin đính chính.\n${USAGE_HINTS['dc']}`,
    };
  }

  const split = splitBeforeLeaveTypeAnchor(rest);
  if (!split) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Thiếu hoặc sai loại nghỉ cần đính chính (dùng xnt, xnp, xnol, xnb, xnl, xnbl, xnbt, xnbh, xnts, xnct).\n${USAGE_HINTS['dc']}`,
    };
  }

  const employeeRef = split.employeeRef;
  if (!employeeRef) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Thiếu họ và tên nhân viên.\n${USAGE_HINTS['dc']}`,
    };
  }

  const typeExtracted = extractLeaveTypePrefix(split.afterEmp);
  if (!typeExtracted) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Loại nghỉ không hợp lệ (dùng xnt, xnp, xnol, xnb, xnl, xnbl, xnbt, xnbh, xnts, xnct).\n${USAGE_HINTS['dc']}`,
    };
  }

  const { leaveType, rest: datePart } = typeExtracted;
  if (!datePart) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Thiếu ngày cũ và ngày mới cần đính chính.\n${USAGE_HINTS['dc']}`,
    };
  }

  let sides: string[];
  if (/->|→|⇒/.test(datePart)) {
    sides = datePart.split(/\s*(?:->|→|⇒)\s*/);
  } else if (/\s+[-–—]\s+|\s+[-–—]|[-–—]\s+/.test(datePart)) {
    sides = datePart.split(/\s+[-–—]\s+|\s+[-–—]|[-–—]\s+/);
  } else {
    sides = datePart.split(/[-–—]/);
  }

  if (sides.length !== 2 || !sides[0]?.trim() || !sides[1]?.trim()) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Cú pháp ngày cũ - ngày mới chưa đúng.\n${USAGE_HINTS['dc']}`,
    };
  }

  const oldSide = parseDateAndOptionalSession(sides[0]!);
  if ('error' in oldSide) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Ngày cũ không hợp lệ: ${oldSide.error}\n${USAGE_HINTS['dc']}`,
    };
  }

  const newSide = parseDateAndOptionalSession(sides[1]!);
  if ('error' in newSide) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Ngày mới không hợp lệ: ${newSide.error}\n${USAGE_HINTS['dc']}`,
    };
  }

  if (leaveType === 'WEEKLY') {
    if (oldSide.startDate !== oldSide.endDate || newSide.startDate !== newSide.endDate) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'dc',
        message: `Nghỉ tuần chỉ hỗ trợ một ngày duy nhất.\n${USAGE_HINTS['dc']}`,
      };
    }
    if (oldSide.session !== 'FULL_DAY' || newSide.session !== 'FULL_DAY') {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'dc',
        message: `Nghỉ tuần (xnt) chỉ hỗ trợ nghỉ cả ngày, không hỗ trợ nghỉ nửa buổi.\n${USAGE_HINTS['dc']}`,
      };
    }
  }

  return {
    kind: 'AMEND',
    command: 'dc',
    employeeRef,
    leaveType,
    oldStartDate: oldSide.startDate,
    oldEndDate: oldSide.endDate,
    oldSession: oldSide.session,
    newStartDate: newSide.startDate,
    newEndDate: newSide.endDate,
    newSession: newSide.session,
  };
}

function parseZaloCancelCommand(rest: string): ZaloParseResult {
  if (!rest) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Thiếu thông tin hủy đơn.\n${USAGE_HINTS['huy']}`,
    };
  }

  const split = splitBeforeLeaveTypeAnchor(rest);
  if (!split) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Thiếu hoặc sai loại nghỉ cần hủy (dùng xnt, xnp, xnol, xnb, xnl, xnbl, xnbt, xnbh, xnts, xnct).\n${USAGE_HINTS['huy']}`,
    };
  }

  const employeeRef = split.employeeRef;
  if (!employeeRef) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Thiếu họ và tên nhân viên.\n${USAGE_HINTS['huy']}`,
    };
  }

  const typeExtracted = extractLeaveTypePrefix(split.afterEmp);
  if (!typeExtracted) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Loại nghỉ không hợp lệ (dùng xnt, xnp, xnol, xnb, xnl, xnbl, xnbt, xnbh, xnts, xnct).\n${USAGE_HINTS['huy']}`,
    };
  }

  const { leaveType, rest: rawDatePart } = typeExtracted;
  const reasonMatch = REASON_SECTION_RE.exec(rawDatePart);
  const datePart = (reasonMatch ? rawDatePart.slice(0, reasonMatch.index) : rawDatePart).trim();
  if (!datePart) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Thiếu ngày cần hủy.\n${USAGE_HINTS['huy']}`,
    };
  }

  const normalized = normalizeDateSlashes(datePart).replace(
    /(\d{1,2}\/\d{1,2}(?:\/(?:\d{4}|\d{2}))?)\s*[-–—]\s*(\d{1,2}\/\d{1,2}(?:\/(?:\d{4}|\d{2}))?)/,
    '$1-$2',
  );
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const range = parseDateOrRange(tokens[0]!);
  if (!range.ok) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `${formatDateParseError(range, 'Ngày')}\n${USAGE_HINTS['huy']}`,
    };
  }

  const sessionRaw = tokens.slice(1).join(' ').trim();
  let session: LeaveSession | null = null;
  if (sessionRaw) {
    session = parseSessionToken(sessionRaw);
    if (!session) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'huy',
        message: `Buổi nghỉ "${sessionRaw}" không hợp lệ (chọn 0,5 Sáng, 0,5 Chiều hoặc Cả ngày).\n${USAGE_HINTS['huy']}`,
      };
    }
  }

  return {
    kind: 'CANCEL',
    command: 'huy',
    employeeRef,
    leaveType,
    startDate: range.startDate,
    endDate: range.endDate,
    session,
  };
}

function parseEmployeeRefList(rawRefs: string): string[] | { error: string } {
  const trimmed = rawRefs.trim();
  if (!trimmed) {
    return { error: 'Thiếu họ và tên nhân viên.' };
  }
  const chunks = trimmed
    .split(/[,;]+/)
    .map((s) => cleanEmployeeRef(s))
    .filter(Boolean);
  if (chunks.length === 0) {
    return { error: 'Thiếu họ và tên nhân viên.' };
  }

  const expanded: string[] = [];
  for (const chunk of chunks) {
    const tokens = chunk.split(/\s+/).filter(Boolean);
    if (tokens.length > 1 && tokens.every((t) => EXPLICIT_CODE_TOKEN_RE.test(t))) {
      expanded.push(...tokens);
    } else {
      expanded.push(chunk);
    }
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const ref of expanded) {
    if (ref.length > 80) {
      return { error: `Tên nhân viên "${ref.slice(0, 30)}..." quá dài.` };
    }
    const key = ref.toLocaleLowerCase('vi-VN');
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(ref);
    }
  }
  return unique;
}

function parseHoursToken(raw: string): number | null {
  const m = /^(\d+(?:[.,]\d+)?)\s*(?:h|gi[ờo])?$/i.exec(raw.trim());
  if (!m) return null;
  const val = Number(m[1]!.replace(',', '.'));
  if (!Number.isFinite(val) || val <= 0 || val > 24) return null;
  return Math.round(val * 100) / 100;
}

const COMP_HOURS_TOKEN_LIKE_RE = /^[+-]?\d+(?:[.,]\d+)?(?:\s*(?:h|gi[ờo]))?$/i;

function parseCompHoursToken(raw: string): number | null {
  const m = /^(\d+(?:[.,]\d+)?)\s*(?:h|gi[ờo])?$/i.exec(raw.trim());
  if (!m) return null;
  const val = Number(m[1]!.replace(',', '.'));
  if (!Number.isFinite(val)) return null;
  const rounded = Math.round(val * 100) / 100;
  if (rounded < 0.5 || rounded >= 24) return null;
  return rounded;
}

function parseZaloOvertimeCommand(rest: string): ZaloParseResult {
  if (!rest) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'tc',
      message: `Thiếu thông tin tăng ca.\n${USAGE_HINTS['tc']}`,
    };
  }

  // Locate first date token (D/M, DD/MM, or DD/MM/YYYY, tolerant of accidental spaces around '/' and trailing punctuation)
  const dateMatch =
    /(?:^|\s)(\d{1,2}\s*\/\s*\d{1,2}(?:\s*\/\s*(?:\d{4}|\d{2}))?)[.,:;!?()[\]]*(?=\s|$)/.exec(rest);
  if (!dateMatch) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'tc',
      message: `Thiếu hoặc sai định dạng ngày tăng ca (bắt buộc nhập đủ Ngày/Tháng/Năm, vd: 28/11/26).\n${USAGE_HINTS['tc']}`,
    };
  }

  const dateStr = dateMatch[1]!;
  const dateStartIdx = dateMatch.index + (dateMatch[0].startsWith(' ') || dateMatch[0].startsWith('\t') ? 1 : 0);
  const beforeDate = rest.slice(0, dateStartIdx).trim();
  const afterDate = rest.slice(dateMatch.index + dateMatch[0].length).trim();

  const refsResult = parseEmployeeRefList(beforeDate);
  if (!Array.isArray(refsResult)) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'tc',
      message: `${refsResult.error}\n${USAGE_HINTS['tc']}`,
    };
  }

  const parsedDate = parseSingleDate(dateStr);
  if (!parsedDate.ok) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'tc',
      message: `${formatDateParseError(parsedDate, 'Ngày tăng ca')}\n${USAGE_HINTS['tc']}`,
    };
  }

  const parsedRange = parseLeadingOvertimeTimeRange(afterDate);
  if (!parsedRange) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'tc',
      message: `Thiếu hoặc sai định dạng khung giờ tăng ca (cần ghi Từ giờ-Đến giờ, vd: 17:00-21:00 hoặc 17h-21h).\n${USAGE_HINTS['tc']}`,
    };
  }

  const workDescription = parsedRange.rest
    .replace(/^[-–—:;,.\s]+/, '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!workDescription) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'tc',
      message: `Thiếu nội dung công việc tăng ca.\n${USAGE_HINTS['tc']}`,
    };
  }

  return {
    kind: 'OVERTIME',
    command: 'tc',
    employeeRefs: refsResult,
    workDate: parsedDate.iso,
    startTime: parsedRange.startTime,
    endTime: parsedRange.endTime,
    hours: parsedRange.hours,
    workDescription,
  };
}

function splitLeadingSessionAndNote(raw: string): {
  session: LeaveSession | null;
  note: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { session: null, note: '' };
  const whole = parseSessionToken(trimmed);
  if (whole) return { session: whole, note: '' };
  const leading =
    /^((?:(?:0[.,]5|1\/2)\s*)?(?:sáng|sang|chiều|chieu)|cả\s*ngày|ca\s*ngay|1\s*ngày|1\s*ngay)[\s.,:;!?]+([\s\S]+)$/i.exec(
      trimmed,
    );
  if (leading) {
    return { session: parseSessionToken(leading[1]!), note: leading[2]!.trim() };
  }
  return { session: null, note: trimmed };
}

function parseZaloCompLeaveCommand(rest: string): ZaloParseResult {
  if (!rest) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'xnb',
      message: `Thiếu thông tin nghỉ bù.\n${USAGE_HINTS['xnb']}`,
    };
  }

  const reasonMatch = REASON_SECTION_RE.exec(rest);
  const beforeReason = reasonMatch ? rest.slice(0, reasonMatch.index).trim() : rest;
  const explicitReason = reasonMatch ? reasonMatch[1]!.trim() : '';

  const dateRe =
    /(?:^|[\s,;+(])(\d{1,2}\s*\/\s*\d{1,2}(?:\s*\/\s*(?:\d{4}|\d{2}))?)(?=[.,:;!?)\]]*(?:[\s,;+]|$))/g;
  const dateMatches: Array<{ rawDate: string; startIdx: number; endIdx: number }> = [];
  let dm: RegExpExecArray | null;
  while ((dm = dateRe.exec(beforeReason)) !== null) {
    const leadingLen = dm[0].length - dm[1]!.length;
    const startIdx = dm.index + leadingLen;
    const endIdx = startIdx + dm[1]!.length;
    dateMatches.push({ rawDate: dm[1]!, startIdx, endIdx });
  }

  if (dateMatches.length === 0) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'xnb',
      message: `Thiếu hoặc sai định dạng ngày nghỉ bù (bắt buộc nhập đủ Ngày/Tháng/Năm, vd: 1/1/27).\n${USAGE_HINTS['xnb']}`,
    };
  }

  const firstMatch = dateMatches[0]!;
  const beforeFirstDate = beforeReason
    .slice(0, firstMatch.startIdx)
    .replace(/[\s,;+(–—-]+$/, '')
    .trim();

  if (!beforeFirstDate) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'xnb',
      message: `Thiếu tên nhân viên hoặc số giờ nghỉ bù.\n${USAGE_HINTS['xnb']}`,
    };
  }

  // Hỗ trợ cả 2 thứ tự:
  // - Order A (cũ): xnb [Tên] [Giờ] [Ngày], [Giờ] [Ngày]...
  // - Order B (mới): xnb [Tên] [Ngày] [Giờ], [Ngày] [Giờ]...
  const trailingHoursCandidate = /^([\s\S]+?)\s+(\S+(?:\s+gi[ờo])?)$/i.exec(beforeFirstDate);
  const candidateHoursClean = trailingHoursCandidate?.[2]?.replace(/[,;:.!?]+$/, '').trim() ?? '';
  const hasHoursBeforeFirstDate = Boolean(
    trailingHoursCandidate &&
      COMP_HOURS_TOKEN_LIKE_RE.test(candidateHoursClean) &&
      !/[,;+]\s*$/.test(trailingHoursCandidate[1]!),
  );

  let namesRaw: string;
  let firstHoursFromPrefix: number | null = null;

  if (hasHoursBeforeFirstDate && trailingHoursCandidate) {
    namesRaw = trailingHoursCandidate[1]!.replace(/[\s,;+-]+$/, '').trim();
    const firstRawHours = candidateHoursClean;
    const firstHours = parseCompHoursToken(firstRawHours);
    if (firstHours === null) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'xnb',
        message: `Số giờ nghỉ bù "${firstRawHours}" không hợp lệ (0.5 <= giờ < 24).\n${USAGE_HINTS['xnb']}`,
      };
    }
    firstHoursFromPrefix = firstHours;
  } else {
    namesRaw = beforeFirstDate;
  }

  const refsResult = parseEmployeeRefList(namesRaw);
  if (!Array.isArray(refsResult)) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'xnb',
      message: `${refsResult.error}\n${USAGE_HINTS['xnb']}`,
    };
  }

  const parsedEntries: ParsedZaloCompLeaveEntry[] = [];
  let inlineNote = '';

  if (firstHoursFromPrefix !== null) {
    for (let i = 0; i < dateMatches.length; i += 1) {
      const cur = dateMatches[i]!;
      let compHours: number;

      if (i === 0) {
        compHours = firstHoursFromPrefix;
      } else {
        const prev = dateMatches[i - 1]!;
        let between = beforeReason
          .slice(prev.endIdx, cur.startIdx)
          .replace(/^[\s.,:;+-]+/, '')
          .replace(/[\s.,:;+-]+$/, '')
          .trim();

        // Check if `between` starts with an optional session for the previous entry (e.g. "sáng, 4")
        const leadingSessionMatch =
          /^((?:0[.,]5\s+)?(?:sáng|sang|chiều|chieu)|cả\s*ngày|ca\s*ngay)[\s,;+-]+([\s\S]+)$/i.exec(
            between,
          );
        if (leadingSessionMatch) {
          const prevSession = parseSessionToken(leadingSessionMatch[1]!);
          if (prevSession && parsedEntries[i - 1]) {
            parsedEntries[i - 1]!.session = prevSession;
          }
          between = leadingSessionMatch[2]!.trim();
        }

        const parsedHours = parseCompHoursToken(between);
        if (parsedHours === null) {
          return {
            kind: 'INVALID_SYNTAX',
            command: 'xnb',
            message: `Số giờ nghỉ bù "${between || '(trống)'}" trước ngày "${cur.rawDate}" không hợp lệ (0.5 <= giờ < 24).\n${USAGE_HINTS['xnb']}`,
          };
        }
        compHours = parsedHours;
      }

      const parsedDate = parseSingleDate(cur.rawDate);
      if (!parsedDate.ok) {
        return {
          kind: 'INVALID_SYNTAX',
          command: 'xnb',
          message: `${formatDateParseError(parsedDate, 'Ngày nghỉ bù')}\n${USAGE_HINTS['xnb']}`,
        };
      }

      parsedEntries.push({
        compHours,
        startDate: parsedDate.iso,
        endDate: parsedDate.iso,
        session: compHours <= 4 ? 'MORNING' : 'FULL_DAY',
      });
    }

    const lastMatch = dateMatches[dateMatches.length - 1]!;
    const afterLastDate = beforeReason
      .slice(lastMatch.endIdx)
      .replace(/^[.,:;\s]+/, '')
      .trim();

    if (afterLastDate) {
      const parsedTail = splitLeadingSessionAndNote(afterLastDate);
      if (parsedTail.session) {
        parsedEntries[parsedEntries.length - 1]!.session = parsedTail.session;
      }
      inlineNote = parsedTail.note;
    }
  } else {
    for (let i = 0; i < dateMatches.length; i += 1) {
      const cur = dateMatches[i]!;
      const parsedDate = parseSingleDate(cur.rawDate);
      if (!parsedDate.ok) {
        return {
          kind: 'INVALID_SYNTAX',
          command: 'xnb',
          message: `${formatDateParseError(parsedDate, 'Ngày nghỉ bù')}\n${USAGE_HINTS['xnb']}`,
        };
      }

      const nextStart = i + 1 < dateMatches.length ? dateMatches[i + 1]!.startIdx : beforeReason.length;
      let segment = beforeReason
        .slice(cur.endIdx, nextStart)
        .replace(/^[\s.,:;+-]+/, '')
        .replace(/[\s.,:;+-]+$/, '')
        .trim();

      if (!segment) {
        return {
          kind: 'INVALID_SYNTAX',
          command: 'xnb',
          message: `Thiếu số giờ nghỉ bù sau ngày "${cur.rawDate}" (0.5 <= giờ < 24).\n${USAGE_HINTS['xnb']}`,
        };
      }

      let explicitSession: LeaveSession | null = null;
      const wordSessionPrefix = /^(sáng|sang|chiều|chieu|cả\s*ngày|ca\s*ngay)\s+([\s\S]+)$/i.exec(
        segment,
      );
      if (wordSessionPrefix) {
        explicitSession = parseSessionToken(wordSessionPrefix[1]!);
        segment = wordSessionPrefix[2]!.trim();
      }

      const leadingHoursMatch =
        /^([+-]?\d+(?:[.,]\d+)?(?:\s*(?:h|gi[ờo]))?)(?:\s+([\s\S]+))?$/i.exec(segment);
      if (!leadingHoursMatch) {
        return {
          kind: 'INVALID_SYNTAX',
          command: 'xnb',
          message: `Số giờ nghỉ bù "${segment}" sau ngày "${cur.rawDate}" không hợp lệ (0.5 <= giờ < 24).\n${USAGE_HINTS['xnb']}`,
        };
      }

      const rawHours = leadingHoursMatch[1]!.trim();
      const compHours = parseCompHoursToken(rawHours);
      if (compHours === null) {
        return {
          kind: 'INVALID_SYNTAX',
          command: 'xnb',
          message: `Số giờ nghỉ bù "${rawHours}" sau ngày "${cur.rawDate}" không hợp lệ (0.5 <= giờ < 24).\n${USAGE_HINTS['xnb']}`,
        };
      }

      const trailing = (leadingHoursMatch[2] ?? '').trim();
      if (trailing) {
        let remainingNote = trailing;
        if (!explicitSession) {
          const parsedTail = splitLeadingSessionAndNote(trailing);
          explicitSession = parsedTail.session;
          remainingNote = parsedTail.note;
        }
        if (remainingNote && i === dateMatches.length - 1) {
          inlineNote = remainingNote;
        }
      }

      parsedEntries.push({
        compHours,
        startDate: parsedDate.iso,
        endDate: parsedDate.iso,
        session: explicitSession ?? (compHours <= 4 ? 'MORNING' : 'FULL_DAY'),
      });
    }
  }

  const firstEntry = parsedEntries[0]!;
  const totalHours =
    Math.round(parsedEntries.reduce((sum, e) => sum + e.compHours, 0) * 100) / 100;
  const hoursLabel = Number.isInteger(totalHours) ? String(totalHours) : String(totalHours);
  const reason = explicitReason || inlineNote || `Nghỉ bù ${hoursLabel}h`;

  return {
    kind: 'COMP_LEAVE',
    command: 'xnb',
    employeeRefs: refsResult,
    compHours: firstEntry.compHours,
    startDate: firstEntry.startDate,
    endDate: firstEntry.endDate,
    session: firstEntry.session,
    reason,
    ...(parsedEntries.length > 1 ? { entries: parsedEntries } : {}),
  };
}

export function parseZaloLeaveCommand(
  rawText: string,
  opts: ZaloCommandParserOptions,
): ZaloParseResult {
  const stripped = stripBotMentionPrefix(rawText, opts.botNames ?? []);
  if (/^\/?(?:baocaongaybs|baocaongay|bc)(?:\s|:|$)/i.test(stripped)) {
    return parseZaloWorkReportBlock(stripped, opts, {
      parseSingleDate,
      formatDateParseError,
      parseEmployeeRefList,
    });
  }
  if (/^\/?(?:kehoachngaybs|kehoachngay|khbs|kh)(?:\s|:|$)/i.test(stripped)) {
    return parseZaloDailyPlanBlock(stripped, opts, {
      parseSingleDate,
      formatDateParseError,
      parseEmployeeRefList,
    });
  }
  const cmdMatch =
    /^\/?(xnt|xnp|xnol|xnb|xnl|xnbl|xnbt|xnbh|xnts|xnct|xbl|xbt|xbh|xts|xct|xl|dk|hd|intro|dc|huy|tracuu|tc)(?:[:.,;!?]+\s*([\s\S]*)|\s+([\s\S]*)|$)$/i.exec(
      stripped,
    );
  if (!cmdMatch) {
    return { kind: 'NOT_A_COMMAND' };
  }

  const command = cmdMatch[1]!.toLowerCase() as Exclude<
    ZaloCommandCode,
    'bc' | 'kh' | 'khbs' | 'baocaongay' | 'baocaongaybs' | 'kehoachngay' | 'kehoachngaybs'
  >;
  const rest = (cmdMatch[2] ?? cmdMatch[3] ?? '').trim();

  if (command === 'hd') {
    return { kind: 'HELP', command: 'hd' };
  }

  if (command === 'intro') {
    return { kind: 'INTRO', command: 'intro' };
  }

  if (command === 'tracuu') {
    if (!rest) {
      return { kind: 'LOOKUP', command: 'tracuu', employeeRef: null };
    }
    const employeeRef = cleanEmployeeRef(rest);
    if (!employeeRef) {
      return { kind: 'LOOKUP', command: 'tracuu', employeeRef: null };
    }
    if (employeeRef.length > 80) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'tracuu',
        message: `Tên nhân viên quá dài.\n${USAGE_HINTS['tracuu']}`,
      };
    }
    return { kind: 'LOOKUP', command: 'tracuu', employeeRef };
  }

  if (command === 'dc') {
    return parseZaloAmendCommand(rest);
  }

  if (command === 'huy') {
    return parseZaloCancelCommand(rest);
  }

  if (command === 'tc') {
    return parseZaloOvertimeCommand(rest);
  }

  if (command === 'xnb') {
    return parseZaloCompLeaveCommand(rest);
  }

  if (command === 'dk') {
    if (!rest) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'dk',
        message: `Thiếu họ và tên nhân viên.\n${USAGE_HINTS['dk']}`,
      };
    }
    const cleanRest = cleanEmployeeRef(rest);
    if (EXPLICIT_CODE_TOKEN_RE.test(cleanRest)) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'dk',
        message: `Thiếu họ và tên nhân viên.\n${USAGE_HINTS['dk']}`,
      };
    }
    const dkMatch = /^(\S+)\s+([\s\S]+)$/.exec(cleanRest);
    if (dkMatch && EXPLICIT_CODE_TOKEN_RE.test(dkMatch[1]!)) {
      const employeeCode = dkMatch[1]!.trim();
      const fullName = dkMatch[2]!.trim().replace(/\s+/g, ' ');
      return {
        kind: 'REGISTER',
        command: 'dk',
        employeeCode,
        fullName,
      };
    }
    return {
      kind: 'REGISTER',
      command: 'dk',
      employeeCode: '',
      fullName: cleanRest,
    };
  }

  const leaveType = COMMAND_TO_TYPE[command];

  if (!rest) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Thiếu thông tin đăng ký.\n${USAGE_HINTS[command]}`,
    };
  }

  // Split optional/mandatory "Lý do:" section
  const reasonMatch = REASON_SECTION_RE.exec(rest);
  const beforeReason = reasonMatch ? rest.slice(0, reasonMatch.index).trim() : rest;
  const reason = reasonMatch ? reasonMatch[1]!.trim() : null;

  if (TYPES_REQUIRING_REASON.includes(leaveType) && (!reason || reason.length === 0)) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Thiếu lý do nghỉ (bắt buộc đối với loại nghỉ này).\n${USAGE_HINTS[command]}`,
    };
  }

  // Anchor on date/range tokens (supports shared session like "11/12, 13/12 0,5 sáng"
  // as well as per-date sessions like "11/12 0,5 chiều, 12/12 0,5 sáng").
  const singleDatePattern = '\\d{1,2}\\s*\\/\\s*\\d{1,2}(?:\\s*\\/\\s*(?:\\d{4}|\\d{2}))?';
  const dateOrRangePattern = `${singleDatePattern}(?:\\s*[-–—]\\s*${singleDatePattern})?`;
  const segmentDateRe = new RegExp(
    `(?:^|[\\s,;+(])(${dateOrRangePattern})(?=(?:[.,:;!?\\])]+(?=[\\s,;+]|$))|[\\s,;+]|$)`,
    'g',
  );
  const dateMatches: Array<{ rawDate: string; startIdx: number; endIdx: number }> = [];
  let dm: RegExpExecArray | null;
  while ((dm = segmentDateRe.exec(beforeReason)) !== null) {
    const leadingLen = dm[0].length - dm[1]!.length;
    const startIdx = dm.index + leadingLen;
    const endIdx = startIdx + dm[1]!.length;
    const rawDate = dm[1]!;
    // Do not misread half-day session shorthand ("1/2 sáng", "1/2 chiều") after a date as a date token
    if (
      dateMatches.length > 0 &&
      /^1\s*\/\s*2$/.test(rawDate) &&
      /^\s*(?:s[áa]ng|chi[ềe]u)(?=[\s.,:;!?+()[\]]|$)/i.test(beforeReason.slice(endIdx))
    ) {
      continue;
    }
    dateMatches.push({ rawDate, startIdx, endIdx });
  }

  if (dateMatches.length === 0) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Thiếu hoặc sai định dạng ngày nghỉ (bắt buộc nhập đủ Ngày/Tháng/Năm, vd: 1/1/27, 30/12/26-02/01/27 hoặc 1/1/27,2/1/27).\n${USAGE_HINTS[command]}`,
    };
  }

  const firstMatch = dateMatches[0]!;
  const employeeRef = cleanEmployeeRef(
    beforeReason.slice(0, firstMatch.startIdx).replace(/\s*\(\s*$/, ''),
  );
  if (!employeeRef) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Thiếu họ và tên nhân viên.\n${USAGE_HINTS[command]}`,
    };
  }

  const rawEntries: Array<{ startDate: string; endDate: string; explicitSession: LeaveSession | null }> = [];
  for (let i = 0; i < dateMatches.length; i += 1) {
    const cur = dateMatches[i]!;
    const normalizedDate = cur.rawDate.replace(/\s*[-–—]\s*/, '-').trim();
    const parsedRange = parseDateOrRange(normalizedDate);
    if (!parsedRange.ok) {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `${formatDateParseError(parsedRange, 'Ngày nghỉ')}\n${USAGE_HINTS[command]}`,
      };
    }

    const nextStart = i + 1 < dateMatches.length ? dateMatches[i + 1]!.startIdx : beforeReason.length;
    const sessionRaw = beforeReason
      .slice(cur.endIdx, nextStart)
      .replace(/^[\s.,:;!?+()[\]]+/, '')
      .replace(/[\s.,:;!?+()[\]]+$/, '')
      .replace(/\s+/g, ' ')
      .trim();

    let explicitSession: LeaveSession | null = null;
    if (sessionRaw) {
      explicitSession = parseSessionToken(sessionRaw);
      if (!explicitSession) {
        return {
          kind: 'INVALID_SYNTAX',
          command,
          message: `Buổi nghỉ "${sessionRaw}" không hợp lệ (chọn 0,5 Sáng, 0,5 Chiều hoặc Cả ngày).\n${USAGE_HINTS[command]}`,
        };
      }
    }

    rawEntries.push({
      startDate: parsedRange.startDate,
      endDate: parsedRange.endDate,
      explicitSession,
    });
  }

  // If multiple dates are listed without sessions except a single trailing session (e.g. "11/12, 13/12, 15/12 0,5 sáng"),
  // apply that trailing session to all dates; otherwise omitted sessions default to FULL_DAY.
  const hasLeadingExplicitSession = rawEntries.slice(0, -1).some((e) => e.explicitSession !== null);
  const trailingSession = rawEntries[rawEntries.length - 1]!.explicitSession;
  const resolvedEntries = rawEntries.map((entry) => ({
    startDate: entry.startDate,
    endDate: entry.endDate,
    session:
      rawEntries.length > 1 && !hasLeadingExplicitSession && trailingSession !== null
        ? trailingSession
        : (entry.explicitSession ?? ('FULL_DAY' as LeaveSession)),
  }));

  const dedupedEntries: Array<{ startDate: string; endDate: string; session: LeaveSession }> = [];
  const seenKeys = new Set<string>();
  for (const entry of resolvedEntries) {
    const key = `${entry.startDate}:${entry.endDate}:${entry.session}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      dedupedEntries.push(entry);
    }
  }

  const firstEntry = dedupedEntries[0]!;
  if (
    leaveType === 'WEEKLY' &&
    (dedupedEntries.length > 1 || firstEntry.startDate !== firstEntry.endDate)
  ) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Nghỉ tuần chỉ được đăng ký cho một ngày duy nhất.\n${USAGE_HINTS[command]}`,
    };
  }

  if (leaveType === 'WEEKLY' && firstEntry.session !== 'FULL_DAY') {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Nghỉ tuần (xnt) chỉ hỗ trợ nghỉ cả ngày, không hỗ trợ nghỉ nửa buổi.\n${USAGE_HINTS[command]}`,
    };
  }

  const hasMixedSessions = dedupedEntries.some((e) => e.session !== firstEntry.session);
  const dateRanges: ParsedZaloLeaveDateRange[] | undefined =
    dedupedEntries.length > 1
      ? dedupedEntries.map((e) =>
          hasMixedSessions
            ? { startDate: e.startDate, endDate: e.endDate, session: e.session }
            : { startDate: e.startDate, endDate: e.endDate },
        )
      : undefined;

  return {
    kind: 'PARSED',
    command,
    leaveType,
    employeeRef,
    startDate: firstEntry.startDate,
    endDate: firstEntry.endDate,
    session: firstEntry.session,
    reason: reason && reason.length > 0 ? reason : null,
    ...(dateRanges ? { dateRanges } : {}),
  };
}

/**
 * Parses a potentially multi-line Zalo message (e.g. a Team Leader submitting
 * multiple leave/overtime commands in one message after `@Bot`).
 */
export function parseZaloMultiLineMessage(
  rawText: string,
  opts: ZaloCommandParserOptions,
): ZaloMultiLineResult {
  const stripped = stripBotMentionPrefix(rawText, opts.botNames ?? []);
  if (/^\/?(?:bc|kh|khbs|baocaongay|baocaongaybs|kehoachngay|kehoachngaybs)(?:\s|:|$)/i.test(stripped)) {
    const block = parseZaloLeaveCommand(stripped, { ...opts, botNames: [] });
    if (block.kind === 'NOT_A_COMMAND') return { kind: 'NOT_A_COMMAND' };
    return { kind: 'SINGLE', result: block };
  }
  const lines = stripped
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) {
    return { kind: 'NOT_A_COMMAND' };
  }

  if (lines.length === 1) {
    const single = parseZaloLeaveCommand(lines[0]!, { ...opts, botNames: [] });
    if (single.kind === 'NOT_A_COMMAND') {
      return { kind: 'NOT_A_COMMAND' };
    }
    return { kind: 'SINGLE', result: single };
  }

  const items = lines.map((rawLine, idx) => ({
    lineNumber: idx + 1,
    rawLine,
    parsed: parseZaloLeaveCommand(rawLine, { ...opts, botNames: [] }),
  }));

  const hasAnyCommand = items.some((item) => item.parsed.kind !== 'NOT_A_COMMAND');
  if (!hasAnyCommand) {
    return { kind: 'NOT_A_COMMAND' };
  }

  return { kind: 'BATCH', items };
}
