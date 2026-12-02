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
  'Mẫu đúng:\nbaocaongay [Tên Tổ] [Ngày]:\n- Việc chung: [Nội dung]\n- [Tên 1, Tên 2]: [Công việc] [4h30 - 9h30] Hoàn thành: [Số] Ghi chú: [Nội dung]';
const HINT_BAOCAONGAYBS =
  'Mẫu đúng:\nbaocaongaybs [Tên Tổ] [Ngày]:\n- [Tên 1, Tên 2]: [Công việc] [17h30 - 19h00] Hoàn thành: [Số] Ghi chú: [Nội dung]';
const HINT_KH =
  'Mẫu đúng:\nkehoachngay [Tên Tổ] [Ngày]:\n- Việc chung: [Nội dung]\n- [Tên 1, Tên 2]: [Công việc 1] | [Công việc 2]';
const HINT_KHBS =
  'Mẫu đúng:\nkehoachngaybs [Tên Tổ] [Ngày]:\n- [Tên 1, Tên 2]: [Công việc 1] | [Công việc 2]';

export const WORK_REPORT_USAGE_HINTS = {
  bc: HINT_BC,
  baocaongay: HINT_BC,
  baocaongaybs: HINT_BAOCAONGAYBS,
  kh: HINT_KH,
  khbs: HINT_KHBS,
  kehoachngay: HINT_KH,
  kehoachngaybs: HINT_KHBS,
} as const;

const NON_EMP_COLON_LABEL_RE =
  /^(?:l[ýy]\s*do|ghi\s*ch[úu]|l[ưu]u\s*[ýy]|ch[úu]\s*[ýy]|th[ờo]i\s*gian|n[ộo]i\s*dung|t[ừu]|k[eế]\s*ho[ạa]ch|kh|qu[âa]n\s*s[ốo]|t[ổo]ng\s*qu[âa]n\s*s[ốo]|lo[ạa]i\s*thu[ốo]c|thu[ốo]c|ph[âa]n\s*b[óo]n)$/i;
const QUANTITY_UNIT_PREFIX_RE =
  /^\d+(?:[.,]\d+)?\s*(?:kg|g|gr|mg|l|l[íi]t|ml|chai|g[óo]i|bao|t[úu]i|ph[úu]t|ng[ươu][ờo]i)\b/i;

const LIST_PREFIX_RE = /^(?:[-•*–—]+\s+|\d+[.)]\s+)/;
const CLEAN_PREFIX_RE = /^(?:[-•*–—]+\s*|\d+[.)]\s*)/;
const LOWERCASE_VN_START_RE =
  /^[a-zàáảãạăằắẳẵặâầấẩẫậđèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵ]/;

const TEAM_HEADER_RE =
  /^(?:t[ổo]\s+(?:l[áa]i\s*m[áa]y|m[áa]y|c[ảa]nh\s*quan|phun\s*t[ươu][ơo]i|t[ươu][ơo]i|bvtv)|nh[óo]m\s+(?:bvtv|phun\s*t[ươu][ơo]i|c[ảa]nh\s*quan|l[áa]i\s*m[áa]y))(?:\s*[.:])?$/i;
const SLOT_1_HEADER_RE =
  /^(?:bu[ổo]i\s*s[áa]ng|s[áa]ng|ca\s*s[áa]ng|ca\s*1|c[ôo]ng\s*vi[ệe]c\s*1|cv\s*1)\s*:?$/i;
const SLOT_2_HEADER_RE =
  /^(?:c[ắa]t\s*green\s*xong|sau\s*khi\s*c[ắa]t\s*green|sau\s*khi\s*t[ướu][ơo]i(?:\s*xong)?|ca\s*2|c[ôo]ng\s*vi[ệe]c\s*2|cv\s*2)\s*:?$/i;
const SLOT_3_HEADER_RE =
  /^(?:bu[ổo]i\s*chi[ềe]u|chi[ềe]u|ca\s*chi[ềe]u|ca\s*3|c[ôo]ng\s*vi[ệe]c\s*3|cv\s*3)\s*:?$/i;

function classifySectionHeader(cleaned: string): { slot?: 1 | 2 | 3; isTeamHeader?: boolean } | null {
  const s = cleaned.replace(/[.:]+$/, '').trim();
  if (!s) return null;
  if (TEAM_HEADER_RE.test(s)) return { isTeamHeader: true };
  if (SLOT_1_HEADER_RE.test(s)) return { slot: 1 };
  if (SLOT_2_HEADER_RE.test(s)) return { slot: 2 };
  if (SLOT_3_HEADER_RE.test(s)) return { slot: 3 };
  return null;
}

function hasUnclosedParen(text: string): boolean {
  let depth = 0;
  for (const ch of text) {
    if (ch === '(') depth += 1;
    else if (ch === ')' && depth > 0) depth -= 1;
  }
  return depth > 0;
}

function stripLeadingListMarker(text: string): string {
  return text.replace(CLEAN_PREFIX_RE, '').trim();
}

/**
 * Merges wrapped continuation lines inside multi-line Zalo plans/reports while keeping
 * explicit list items, employee-prefixed rows, pipe-delimited rows, and section headers separate.
 */
function mergeWrappedBodyLines(rawBodyLines: string[]): string[] {
  const merged: Array<{
    text: string;
    isHeader: boolean;
    canWrapTarget: boolean;
    hasColonPrefix: boolean;
  }> = [];

  for (const rawLine of rawBodyLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    const startsWithListMarker = LIST_PREFIX_RE.test(trimmed);
    const cleaned = stripLeadingListMarker(trimmed);
    const isNextPlanHeader = /^(?:k[eế]\s*ho[ạa]ch|kh)\s*:?(?:\s|$)/i.test(cleaned);
    const isSectionHeader = Boolean(classifySectionHeader(cleaned));
    const colonIdx = findEmployeePrefixColonIndex(cleaned);
    const hasPipe = cleaned.includes('|');
    const isIndented = /^[ \t]{2,}/.test(rawLine);

    if (
      merged.length > 0 &&
      !startsWithListMarker &&
      !isNextPlanHeader &&
      !isSectionHeader &&
      colonIdx <= 0
    ) {
      const prev = merged[merged.length - 1]!;
      const prevText = prev.text;
      const endsWithContinuation =
        /[,;+/(]$/.test(prevText) || hasUnclosedParen(prevText);
      const startsLowercase = LOWERCASE_VN_START_RE.test(cleaned);

      const canMergeWithoutPipe =
        !hasPipe && (endsWithContinuation || isIndented || (prev.canWrapTarget && startsLowercase));
      const canMergeWithPipe =
        hasPipe &&
        (cleaned.startsWith('|') ||
          (prev.hasColonPrefix && (endsWithContinuation || startsLowercase)));

      if (!prev.isHeader && (canMergeWithoutPipe || canMergeWithPipe)) {
        prev.text = `${prev.text} ${trimmed}`;
        continue;
      }
    }

    merged.push({
      text: trimmed,
      isHeader: isNextPlanHeader || isSectionHeader,
      canWrapTarget: startsWithListMarker || colonIdx > 0,
      hasColonPrefix: colonIdx > 0,
    });
  }

  return merged.map((m) => m.text);
}

function splitPlanEmployeeRefs(
  rawRefs: string,
  parseEmployeeRefList?: WorkReportParserHelpers['parseEmployeeRefList'],
): string[] {
  const chunks = rawRefs
    .split(/[,;+]+/)
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter(Boolean);
  if (chunks.length === 0) return [];
  if (!parseEmployeeRefList) return chunks;

  const out: string[] = [];
  const seen = new Set<string>();
  for (const chunk of chunks) {
    const parsed = parseEmployeeRefList(chunk);
    const refs = Array.isArray(parsed) ? parsed : [chunk];
    for (const ref of refs) {
      const key = ref.toLocaleLowerCase('vi-VN');
      if (!seen.has(key)) {
        seen.add(key);
        out.push(ref);
      }
    }
  }
  return out;
}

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

const GENERAL_TASK_PREFIX_RE = /^vi[ệe]c\s*chung\s*:\s*/i;
const BY_PERSON_PREFIX_RE = /^theo\s*ng[ươu][ờo]i\s*:?\s*/i;

function normalizeCompletionPct(raw: string | null): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  if (/^\d+(?:[.,]\d+)?$/.test(s)) {
    return `${s.replace(',', '.')}%`;
  }
  return s;
}

function parseDoneWorkReportLine(
  cleaned: string,
  parseEmployeeRefList: WorkReportParserHelpers['parseEmployeeRefList'],
): ParsedZaloWorkReportCommand['doneItems'][number] | null {
  const parts = cleaned.split('|').map((p) => p.trim());
  let body = parts[0] ?? '';
  if (!body) return null;
  let completionPct = normalizeCompletionPct(parts[1] && parts[1].length > 0 ? parts[1] : null);
  let adjustmentNote = parts[2] && parts[2].length > 0 ? parts[2] : null;

  let forceGeneral = false;
  if (GENERAL_TASK_PREFIX_RE.test(body)) {
    body = body.replace(GENERAL_TASK_PREFIX_RE, '').trim();
    forceGeneral = true;
  } else if (BY_PERSON_PREFIX_RE.test(body)) {
    body = body.replace(BY_PERSON_PREFIX_RE, '').trim();
  }

  // Extract inline "Ghi chú: ..." and "Hoàn thành: ..." (supports either order, optional %)
  const noteMatch = /(?:^|\s)ghi\s*ch[úu]\s*:\s*([\s\S]*?)(?=(?:\s+ho[àa]n\s*th[àa]nh\s*:)|$)/i.exec(body);
  if (noteMatch) {
    const extracted = noteMatch[1]!.trim();
    if (extracted && !adjustmentNote) adjustmentNote = extracted;
    body = `${body.slice(0, noteMatch.index)} ${body.slice(noteMatch.index + noteMatch[0].length)}`.trim();
  }

  const pctMatch = /(?:^|\s)ho[àa]n\s*th[àa]nh\s*:\s*([^\r\n]+?)(?=(?:\s+ghi\s*ch[úu]\s*:)|$)/i.exec(body);
  if (pctMatch) {
    const extracted = normalizeCompletionPct(pctMatch[1]!);
    if (extracted && !completionPct) completionPct = extracted;
    body = `${body.slice(0, pctMatch.index)} ${body.slice(pctMatch.index + pctMatch[0].length)}`.trim();
  }

  let employeeRefs: string[] = [];
  if (!forceGeneral) {
    const colonIdx = findEmployeePrefixColonIndex(body);
    if (colonIdx > 0) {
      const rawPrefix = body.slice(0, colonIdx).trim();
      const afterColon = body.slice(colonIdx + 1).trim();
      const isSessionPrefix =
        SLOT_1_HEADER_RE.test(rawPrefix) || SLOT_3_HEADER_RE.test(rawPrefix);
      const isQuantitySpec = QUANTITY_UNIT_PREFIX_RE.test(afterColon);
      if (rawPrefix && afterColon && !isSessionPrefix && !isQuantitySpec) {
        const refsParsed = parseEmployeeRefList(rawPrefix);
        employeeRefs = Array.isArray(refsParsed) ? refsParsed : [rawPrefix];
        body = afterColon;
      }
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
  const nonEmptyLines = fullStrippedText
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  const firstLine = (nonEmptyLines[0] ?? '').trim();
  const bodyLines = mergeWrappedBodyLines(nonEmptyLines.slice(1));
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

  for (const line of bodyLines) {
    if (/^(?:k[eế]\s*ho[ạa]ch|kh)\s*:?$/i.test(line)) {
      section = 'NEXT_PLAN';
      continue;
    }
    const inlineKh = /^(?:k[eế]\s*ho[ạa]ch|kh)\s*:\s*(.+)$/i.exec(line);
    if (inlineKh) {
      section = 'NEXT_PLAN';
      const content = stripLeadingListMarker(inlineKh[1]!);
      if (content) nextPlanItems.push({ content });
      continue;
    }

    const cleaned = stripLeadingListMarker(line);
    if (!cleaned) continue;

    const sectionInfo = classifySectionHeader(cleaned);
    if (sectionInfo?.isTeamHeader) {
      if (!teamHint) teamHint = cleaned.replace(/[.:]+$/, '').trim();
      continue;
    }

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

/** Parses `kh` / `khbs` / `kehoachngay` / `kehoachngaybs` multi-line daily work plan blocks. */
export function parseZaloDailyPlanBlock(
  fullStrippedText: string,
  opts: ZaloCommandParserOptions,
  helpers: Pick<WorkReportParserHelpers, 'parseSingleDate'> &
    Partial<Pick<WorkReportParserHelpers, 'parseEmployeeRefList'>>,
): ZaloParseResult {
  const nonEmptyLines = fullStrippedText
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  const firstLine = (nonEmptyLines[0] ?? '').trim();
  const bodyLines = mergeWrappedBodyLines(nonEmptyLines.slice(1));
  const cmdMatch = /^\/?(kehoachngaybs|kehoachngay|khbs|kh)\b([\s\S]*)$/i.exec(firstLine);
  const cmdLower = cmdMatch?.[1]?.toLowerCase() ?? 'kh';
  const command: 'kh' | 'khbs' | 'kehoachngay' | 'kehoachngaybs' =
    cmdLower === 'kehoachngaybs'
      ? 'kehoachngaybs'
      : cmdLower === 'kehoachngay'
        ? 'kehoachngay'
        : cmdLower === 'khbs'
          ? 'khbs'
          : 'kh';
  const isSupplement = command === 'kehoachngaybs' || command === 'khbs';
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
  let currentSlot: 1 | 2 | 3 = 1;

  for (const line of bodyLines) {
    let cleaned = stripLeadingListMarker(line);
    if (!cleaned) continue;

    const sectionInfo = classifySectionHeader(cleaned);
    if (sectionInfo) {
      if (sectionInfo.isTeamHeader && !teamHint) {
        teamHint = cleaned.replace(/[.:]+$/, '').trim();
      }
      if (sectionInfo.slot) {
        currentSlot = sectionInfo.slot;
      }
      continue;
    }

    let effectiveSlot: 1 | 2 | 3 = currentSlot;
    if (GENERAL_TASK_PREFIX_RE.test(cleaned)) {
      const generalTask = cleaned.replace(GENERAL_TASK_PREFIX_RE, '').trim();
      if (generalTask) {
        rows.push({
          employeeRef: '',
          task1: effectiveSlot === 1 ? generalTask : null,
          task2: effectiveSlot === 2 ? generalTask : null,
          task3: effectiveSlot === 3 ? generalTask : null,
          note: null,
        });
      }
      continue;
    }
    if (BY_PERSON_PREFIX_RE.test(cleaned)) {
      cleaned = cleaned.replace(BY_PERSON_PREFIX_RE, '').trim();
      if (!cleaned) continue;
    }

    const firstColon = findEmployeePrefixColonIndex(cleaned);
    if (firstColon > 0) {
      const maybePrefix = cleaned.slice(0, firstColon).trim();
      const afterFirstColon = cleaned.slice(firstColon + 1).trim();
      const prefixSection = classifySectionHeader(maybePrefix);
      if (prefixSection && afterFirstColon) {
        if (prefixSection.slot) {
          effectiveSlot = prefixSection.slot;
        }
        cleaned = stripLeadingListMarker(afterFirstColon);
      }
    }

    const colonIdx = findEmployeePrefixColonIndex(cleaned);
    const pipeIdx = cleaned.indexOf('|');
    if (colonIdx > 0 && (pipeIdx === -1 || colonIdx < pipeIdx)) {
      const rawEmployeeRefs = cleaned.slice(0, colonIdx).trim().replace(/\s+/g, ' ');
      const restTasks = cleaned.slice(colonIdx + 1).trim();
      const parts = restTasks.split('|').map((p) => p.trim());
      const hasPipe = restTasks.includes('|');
      let task1: string | null = null;
      let task2: string | null = null;
      let task3: string | null = null;
      const note = parts[3] || null;
      if (hasPipe) {
        task1 = parts[0] || null;
        task2 = parts[1] || null;
        task3 = parts[2] || null;
      } else {
        const singleTask = parts[0] || null;
        if (effectiveSlot === 2) task2 = singleTask;
        else if (effectiveSlot === 3) task3 = singleTask;
        else task1 = singleTask;
      }
      if (!task1 && !task2 && !task3 && !note) continue;
      const empRefs = splitPlanEmployeeRefs(rawEmployeeRefs, helpers.parseEmployeeRefList);
      for (const employeeRef of empRefs) {
        rows.push({ employeeRef, task1, task2, task3, note });
      }
    } else if (cleaned.includes('|')) {
      const parts = cleaned.split('|').map((p) => p.trim());
      const rawEmployeeRefs = parts[0] ?? '';
      if (!rawEmployeeRefs) continue;
      const task1 = parts[1] || null;
      const task2 = parts[2] || null;
      const task3 = parts[3] || null;
      const note = parts[4] || null;
      if (!task1 && !task2 && !task3 && !note) continue;
      const empRefs = splitPlanEmployeeRefs(rawEmployeeRefs, helpers.parseEmployeeRefList);
      for (const employeeRef of empRefs) {
        rows.push({ employeeRef, task1, task2, task3, note });
      }
    } else {
      rows.push({
        employeeRef: '',
        task1: effectiveSlot === 1 ? cleaned : null,
        task2: effectiveSlot === 2 ? cleaned : null,
        task3: effectiveSlot === 3 ? cleaned : null,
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
    ...(isSupplement ? { isSupplement: true } : {}),
    teamHint,
    planDate,
    rows,
  };
}
