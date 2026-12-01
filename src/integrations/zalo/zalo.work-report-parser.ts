import { addDaysIso, todayIn, yearOf } from '../../domain/calendar.js';
import type {
  ParsedZaloDailyPlanCommand,
  ParsedZaloWorkReportCommand,
  ZaloCommandParserOptions,
  ZaloParseResult,
} from './zalo.parser.js';

export interface WorkReportParserHelpers {
  parseSingleDate: (raw: string, defaultYear: number) => { iso: string; explicitYear: boolean } | null;
  parseEmployeeRefList: (rawRefs: string) => string[] | { error: string };
}

const HINT_BC =
  'Mẫu đúng:\nbaocaongay [Ngày]:\n1. [Tên 1, Tên 2]: [Làm việc gì] [Từ mấy giờ - mấy giờ]\nVí dụ:\nbaocaongay 28/11:\n1. Lưu Văn Công, Hoàng Văn Thiết: Cắt green 1-9 4h30 - 9h30';
const HINT_BAOCAONGAYBS =
  'Mẫu đúng:\nbaocaongaybs [Ngày]:\n1. [Tên 1, Tên 2]: [Làm việc gì] [Từ mấy giờ - mấy giờ]\nVí dụ:\nbaocaongaybs 28/11:\n1. Hoàng Văn Thiết: Sửa máy phát điện 17h30 - 19h00';
const HINT_KH =
  'Mẫu đúng:\n@Bot kehoachngay [Ngày]:\n1. Công việc 1\n2. [Họ và Tên]: Công việc 1 | Công việc 2';

export const WORK_REPORT_USAGE_HINTS = {
  bc: HINT_BC,
  baocaongay: HINT_BC,
  baocaongaybs: HINT_BAOCAONGAYBS,
  kh: HINT_KH,
  kehoachngay: HINT_KH,
} as const;

const NON_EMP_COLON_LABEL_RE =
  /^(?:l[ýy]\s*do|ghi\s*ch[úu]|th[ờo]i\s*gian|n[ộo]i\s*dung|t[ừu]|k[eế]\s*ho[ạa]ch|kh)$/i;

function findEmployeePrefixColonIndex(text: string): number {
  let idx = 0;
  while (idx < text.length) {
    const colonIdx = text.indexOf(':', idx);
    if (colonIdx === -1) return -1;
    const prev = colonIdx > 0 ? text[colonIdx - 1]! : '';
    const next = colonIdx + 1 < text.length ? text[colonIdx + 1]! : '';
    if (/\d/.test(prev) && /\d/.test(next)) {
      idx = colonIdx + 1;
      continue;
    }
    const left = text.slice(0, colonIdx).trim();
    if (!left || NON_EMP_COLON_LABEL_RE.test(left)) {
      return -1;
    }
    return colonIdx;
  }
  return -1;
}

function parseDoneWorkReportLine(
  cleaned: string,
  parseEmployeeRefList: WorkReportParserHelpers['parseEmployeeRefList'],
): ParsedZaloWorkReportCommand['doneItems'][number] | null {
  const parts = cleaned.split('|').map((p) => p.trim());
  let body = parts[0] ?? '';
  if (!body) return null;
  const completionPct = parts[1] && parts[1].length > 0 ? parts[1] : null;
  const adjustmentNote = parts[2] && parts[2].length > 0 ? parts[2] : null;

  let employeeRefs: string[] = [];
  const colonIdx = findEmployeePrefixColonIndex(body);
  if (colonIdx > 0) {
    const rawPrefix = body.slice(0, colonIdx).trim();
    const afterColon = body.slice(colonIdx + 1).trim();
    if (rawPrefix && afterColon) {
      const refsParsed = parseEmployeeRefList(rawPrefix);
      employeeRefs = Array.isArray(refsParsed) ? refsParsed : [rawPrefix];
      body = afterColon;
    }
  }

  let timeRange: string | null = null;
  const timeMatch =
    /^(.+?)\s+(?:t[ừu]\s+(\d{1,2}(?:[:hH]\d{1,2}|[hH])?\s*(?:-|–|đến)\s*\d{1,2}(?:[:hH]\d{1,2}|[hH])?)|(\d{1,2}[:hH]\d{0,2}\s*(?:-|–|đến)\s*\d{1,2}(?:[:hH]\d{0,2})?))\s*$/i.exec(
      body,
    );
  if (timeMatch) {
    const taskBody = timeMatch[1]!.trim();
    const rawRange = (timeMatch[2] ?? timeMatch[3] ?? '').replace(/\s+/g, ' ').trim();
    if (taskBody && rawRange) {
      body = taskBody;
      timeRange = rawRange;
    }
  }

  if (!body) return null;
  return {
    employeeRefs,
    content: body,
    timeRange,
    completionPct,
    adjustmentNote,
  };
}

/** Parses `bc` / `baocaongay` / `baocaongaybs` multi-line work report blocks. */
export function parseZaloWorkReportBlock(
  fullStrippedText: string,
  opts: ZaloCommandParserOptions,
  helpers: WorkReportParserHelpers,
): ZaloParseResult {
  const rawLines = fullStrippedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const firstLine = rawLines[0] ?? '';
  const cmdMatch = /^\/?(baocaongaybs|baocaongay|bc)\b([\s\S]*)$/i.exec(firstLine);
  const cmdLower = cmdMatch?.[1]?.toLowerCase() ?? 'bc';
  const command: 'bc' | 'baocaongay' | 'baocaongaybs' =
    cmdLower === 'baocaongaybs'
      ? 'baocaongaybs'
      : cmdLower === 'baocaongay'
        ? 'baocaongay'
        : 'bc';
  const isSupplement = command === 'baocaongaybs';
  const headerRest = (cmdMatch?.[2] ?? '').replace(/^\s*:+\s*/, '').replace(/\s*:+\s*$/, '').trim();

  const today = todayIn(opts.businessTimezone, opts.now ?? new Date());
  const defaultYear = yearOf(today);
  let reportDate = today;
  let teamHint: string | null = headerRest || null;

  if (headerRest) {
    const dateAtEnd = /(\d{1,2}\/\d{1,2}(?:\/\d{4})?)\s*$/.exec(headerRest);
    if (dateAtEnd) {
      const parsed = helpers.parseSingleDate(dateAtEnd[1]!, defaultYear);
      if (!parsed) {
        return {
          kind: 'INVALID_SYNTAX',
          command,
          message: `Ngày báo cáo "${dateAtEnd[1]}" không hợp lệ.\n${WORK_REPORT_USAGE_HINTS[command]}`,
        };
      }
      reportDate = parsed.iso;
      const hint = headerRest.slice(0, dateAtEnd.index).trim();
      teamHint = hint || null;
    } else if (/^\d+\/\d+/.test(headerRest)) {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `Ngày báo cáo "${headerRest}" không hợp lệ.\n${WORK_REPORT_USAGE_HINTS[command]}`,
      };
    }
  }

  const doneItems: ParsedZaloWorkReportCommand['doneItems'] = [];
  const nextPlanItems: ParsedZaloWorkReportCommand['nextPlanItems'] = [];
  let section: 'DONE' | 'NEXT_PLAN' = 'DONE';

  for (const line of rawLines.slice(1)) {
    if (/^(?:k[eế]\s*ho[ạa]ch|kh)\s*:?$/i.test(line)) {
      section = 'NEXT_PLAN';
      continue;
    }
    const inlineKh = /^(?:k[eế]\s*ho[ạa]ch|kh)\s*:\s*(.+)$/i.exec(line);
    if (inlineKh) {
      section = 'NEXT_PLAN';
      const content = inlineKh[1]!.replace(/^[-•*]\s*/, '').replace(/^\d+[.)]\s*/, '').trim();
      if (content) nextPlanItems.push({ content });
      continue;
    }

    const cleaned = line.replace(/^[-•*]\s*/, '').replace(/^\d+[.)]\s*/, '').trim();
    if (!cleaned) continue;

    if (section === 'NEXT_PLAN') {
      nextPlanItems.push({ content: cleaned });
    } else {
      const parsedLine = parseDoneWorkReportLine(cleaned, helpers.parseEmployeeRefList);
      if (parsedLine) doneItems.push(parsedLine);
    }
  }

  if (doneItems.length === 0 && nextPlanItems.length === 0) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Thiếu danh sách công việc báo cáo.\n${WORK_REPORT_USAGE_HINTS[command]}`,
    };
  }

  return {
    kind: 'WORK_REPORT',
    command,
    isSupplement,
    teamHint,
    reportDate,
    doneItems,
    nextPlanItems,
  };
}

/** Parses `kh` / `kehoachngay` multi-line daily work plan blocks. */
export function parseZaloDailyPlanBlock(
  fullStrippedText: string,
  opts: ZaloCommandParserOptions,
  helpers: Pick<WorkReportParserHelpers, 'parseSingleDate'>,
): ZaloParseResult {
  const rawLines = fullStrippedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const firstLine = rawLines[0] ?? '';
  const cmdMatch = /^\/?(kehoachngay|kh)\b([\s\S]*)$/i.exec(firstLine);
  const command: 'kh' | 'kehoachngay' =
    cmdMatch?.[1]?.toLowerCase() === 'kehoachngay' ? 'kehoachngay' : 'kh';
  const headerRest = (cmdMatch?.[2] ?? '').replace(/^\s*:+\s*/, '').replace(/\s*:+\s*$/, '').trim();

  const today = todayIn(opts.businessTimezone, opts.now ?? new Date());
  const defaultYear = yearOf(today);
  let planDate = addDaysIso(today, 1);
  let teamHint: string | null = headerRest || null;

  if (headerRest) {
    const dateAtEnd = /(\d{1,2}\/\d{1,2}(?:\/\d{4})?)\s*$/.exec(headerRest);
    if (dateAtEnd) {
      const parsed = helpers.parseSingleDate(dateAtEnd[1]!, defaultYear);
      if (!parsed) {
        return {
          kind: 'INVALID_SYNTAX',
          command,
          message: `Ngày kế hoạch "${dateAtEnd[1]}" không hợp lệ.\n${WORK_REPORT_USAGE_HINTS[command]}`,
        };
      }
      planDate = parsed.iso;
      const hint = headerRest.slice(0, dateAtEnd.index).trim();
      teamHint = hint || null;
    } else if (/^\d+\/\d+/.test(headerRest)) {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `Ngày kế hoạch "${headerRest}" không hợp lệ.\n${WORK_REPORT_USAGE_HINTS[command]}`,
      };
    }
  }

  const rows: ParsedZaloDailyPlanCommand['rows'] = [];
  for (const line of rawLines.slice(1)) {
    const cleaned = line.replace(/^[-•*]\s*/, '').replace(/^\d+[.)]\s*/, '').trim();
    if (!cleaned) continue;
    const colonIdx = findEmployeePrefixColonIndex(cleaned);
    const pipeIdx = cleaned.indexOf('|');
    if (colonIdx > 0 && (pipeIdx === -1 || colonIdx < pipeIdx)) {
      const employeeRef = cleaned.slice(0, colonIdx).trim().replace(/\s+/g, ' ');
      const restTasks = cleaned.slice(colonIdx + 1).trim();
      const parts = restTasks.split('|').map((p) => p.trim());
      const task1 = parts[0] || null;
      const task2 = parts[1] || null;
      const task3 = parts[2] || null;
      const note = parts[3] || null;
      if (!task1 && !task2 && !task3 && !note) continue;
      rows.push({ employeeRef, task1, task2, task3, note });
    } else if (cleaned.includes('|')) {
      const parts = cleaned.split('|').map((p) => p.trim());
      const employeeRef = parts[0] ?? '';
      if (!employeeRef) continue;
      const task1 = parts[1] || null;
      const task2 = parts[2] || null;
      const task3 = parts[3] || null;
      const note = parts[4] || null;
      if (!task1 && !task2 && !task3 && !note) continue;
      rows.push({ employeeRef, task1, task2, task3, note });
    } else {
      rows.push({
        employeeRef: '',
        task1: cleaned,
        task2: null,
        task3: null,
        note: null,
      });
    }
  }

  if (rows.length === 0) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Thiếu danh sách công việc kế hoạch.\n${WORK_REPORT_USAGE_HINTS[command]}`,
    };
  }

  return {
    kind: 'DAILY_PLAN',
    command,
    teamHint,
    planDate,
    rows,
  };
}
