import { compareIsoDates, isValidIsoDate, todayIn, yearOf } from '../../domain/calendar.js';
import type { LeaveSession, LeaveType } from '../../domain/leave.js';

export type ZaloCommandCode =
  | 'xnt'
  | 'xnp'
  | 'xnol'
  | 'xnb'
  | 'dk'
  | 'hd'
  | 'intro'
  | 'dc'
  | 'huy'
  | 'tracuu';

export interface ParsedZaloLeaveCommand {
  kind: 'PARSED';
  command: 'xnt' | 'xnp' | 'xnol' | 'xnb';
  leaveType: LeaveType;
  employeeCode: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  session: LeaveSession;
  reason: string | null;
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
  employeeCode: string;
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
  employeeCode: string | null;
}

export interface ParsedZaloCancelCommand {
  kind: 'CANCEL';
  command: 'huy';
  employeeCode: string;
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
  session: LeaveSession | null;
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
  | ParsedZaloRegisterCommand
  | ParsedZaloHelpCommand
  | ParsedZaloIntroCommand
  | ParsedZaloAmendCommand
  | ParsedZaloCancelCommand
  | ParsedZaloLookupCommand
  | InvalidSyntaxResult
  | NotACommandResult;

export interface ZaloCommandParserOptions {
  botNames?: string[];
  businessTimezone: string;
  now?: Date;
}

type LeaveCommandCode = 'xnt' | 'xnp' | 'xnol' | 'xnb';

const COMMAND_TO_TYPE: Record<LeaveCommandCode, LeaveType> = {
  xnt: 'WEEKLY',
  xnp: 'ANNUAL',
  xnol: 'UNPAID',
  xnb: 'COMPENSATORY',
};

const USAGE_HINTS: Record<ZaloCommandCode, string> = {
  xnt: 'Mẫu đúng: xnt [Mã NV] [Ngày/Tháng]\nVí dụ: xnt NV001 20/11 (nghỉ cả ngày; tối đa 1 ngày/tuần)',
  xnp:
    'Mẫu đúng: xnp [Mã NV] [Ngày hoặc Khoảng ngày] [0,5 Sáng/Chiều hoặc Cả ngày] Lý do: [Nội dung]\nVí dụ: xnp NV001 25/11 0,5 sáng Lý do: Việc gia đình (không nhập buổi = Cả ngày)',
  xnol: 'Mẫu đúng: xnol [Mã NV] [Ngày/Tháng] [0,5 Sáng/Chiều] Lý do: [Nội dung]\nVí dụ: xnol NV001 20/11 Lý do: Việc cá nhân',
  xnb: 'Mẫu đúng: xnb [Mã NV] [Ngày/Tháng] [0,5 Sáng/Chiều] Lý do: [Nội dung]\nVí dụ: xnb NV001 20/11 Lý do: Làm thêm cuối tuần',
  dk: 'Mẫu đúng: dk [Mã NV] [Họ và Tên]\nVí dụ: dk 3012 Nguyễn Nhật Minh',
  hd: 'Mẫu đúng: hd',
  intro: 'Mẫu đúng: intro',
  dc:
    'Mẫu đúng: dc [Mã NV] [Loại nghỉ: xnt/xnp/xnol/xnb] [Ngày cũ (Buổi)] - [Ngày mới (Buổi)]\nVí dụ: dc 3001 xnp 20/11 0,5 sáng - 21/11 0,5 chiều (không nhập buổi = Cả ngày)',
  huy: 'Mẫu đúng: huy [Mã NV] [Loại nghỉ: xnt/xnp/xnol/xnb] [Ngày/Tháng]\nVí dụ: huy 3012 xnp 20/11 (hoặc huy 3012 xnp 20/11 0,5 sáng)',
  tracuu: 'Mẫu đúng: tracuu [Mã NV]\nVí dụ: tracuu 3012',
};

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function stripBotMentionPrefix(text: string, botNames: string[] = []): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('@')) return trimmed;

  // 1. Try exact configured bot names first (longest first so "Bot quản lý lịch nghỉ" wins over "Bot")
  const cleanNames = [...new Set(botNames.map((n) => n.trim()).filter((n) => n.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  for (const name of cleanNames) {
    const re = new RegExp(`^@${escapeRegex(name)}(?=\\s|$)`, 'i');
    if (re.test(trimmed)) {
      return trimmed.replace(re, '').trim();
    }
  }

  // 2. Fallback: only strip leading @mention if it is immediately followed by one of our commands.
  // This avoids accidentally altering non-command text or user content inside reasons.
  const fallbackRe = /^@[^\r\n/]{1,80}?\s+(?=\/?(?:xnt|xnp|xnol|xnb|dk|hd|intro|dc|huy|tracuu)(?:\s|$))/i;
  if (fallbackRe.test(trimmed)) {
    return trimmed.replace(fallbackRe, '').trim();
  }

  return trimmed;
}

function parseSingleDate(raw: string, defaultYear: number): { iso: string; explicitYear: boolean } | null {
  const s = raw.trim();
  const dmyFull = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (dmyFull) {
    const dd = dmyFull[1]!.padStart(2, '0');
    const mm = dmyFull[2]!.padStart(2, '0');
    const yyyy = dmyFull[3]!;
    const iso = `${yyyy}-${mm}-${dd}`;
    return isValidIsoDate(iso) ? { iso, explicitYear: true } : null;
  }

  const dmyShort = /^(\d{1,2})\/(\d{1,2})$/.exec(s);
  if (dmyShort) {
    const dd = dmyShort[1]!.padStart(2, '0');
    const mm = dmyShort[2]!.padStart(2, '0');
    const iso = `${defaultYear}-${mm}-${dd}`;
    return isValidIsoDate(iso) ? { iso, explicitYear: false } : null;
  }

  return null;
}

function parseDateOrRange(
  raw: string,
  defaultYear: number,
): { startDate: string; endDate: string } | null {
  const s = raw.trim();
  if (s.includes('-')) {
    const parts = s.split('-').map((p) => p.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
    const start = parseSingleDate(parts[0], defaultYear);
    if (!start) return null;
    const startYear = yearOf(start.iso);
    let end = parseSingleDate(parts[1], startYear);
    if (!end) return null;

    // Support cross-year shorthand like 30/12-02/01 when year was not explicitly specified on endDate
    if (!end.explicitYear && compareIsoDates(end.iso, start.iso) < 0) {
      const startMonth = Number(start.iso.slice(5, 7));
      const endMonth = Number(end.iso.slice(5, 7));
      if (startMonth === 12 && endMonth === 1) {
        const nextYearEnd = parseSingleDate(parts[1], startYear + 1);
        if (nextYearEnd) end = nextYearEnd;
      }
    }

    if (compareIsoDates(end.iso, start.iso) < 0) return null;
    return { startDate: start.iso, endDate: end.iso };
  }

  const single = parseSingleDate(s, defaultYear);
  if (!single) return null;
  return { startDate: single.iso, endDate: single.iso };
}

function parseSessionToken(raw: string): LeaveSession | null {
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (/^(?:0[.,]5\s+)?(?:sáng|sang)$/.test(normalized)) return 'MORNING';
  if (/^(?:0[.,]5\s+)?(?:chiều|chieu)$/.test(normalized)) return 'AFTERNOON';
  if (normalized === 'cả ngày' || normalized === 'ca ngay') return 'FULL_DAY';
  return null;
}

const AMEND_LEAVE_TYPE_RE =
  /^(?:(\/?xnt|ngh[ỉi]\s*tu[ầa]n|nghi\s*tuan)|(\/?xnp|ngh[ỉi]\s*ph[eé]p(?:\s*n[ăa]m)?|nghi\s*phep(?:\s*nam)?)|(\/?xnol|ngh[ỉi]\s*kh[ôo]ng\s*l[ươu][ơo]ng|nghi\s*khong\s*luong)|(\/?xnb|ngh[ỉi]\s*b[ùu]|nghi\s*bu))(?:\s+([\s\S]*))?$/i;

function parseDateAndOptionalSession(
  rawSide: string,
  defaultYear: number,
): { startDate: string; endDate: string; session: LeaveSession } | { error: string } {
  const normalized = rawSide
    .trim()
    .replace(/(\d{1,2}\/\d{1,2}(?:\/\d{4})?)\s*-\s*(\d{1,2}\/\d{1,2}(?:\/\d{4})?)/, '$1-$2');
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return { error: 'Thiếu ngày nghỉ.' };
  }
  const range = parseDateOrRange(tokens[0]!, defaultYear);
  if (!range) {
    return { error: `Ngày "${tokens[0]}" không hợp lệ (định dạng DD/MM hoặc DD/MM/YYYY).` };
  }
  const sessionRaw = tokens.slice(1).join(' ').trim();
  if (!sessionRaw) {
    return { ...range, session: 'FULL_DAY' };
  }
  const session = parseSessionToken(sessionRaw);
  if (!session) {
    return { error: `Buổi nghỉ "${sessionRaw}" không hợp lệ (chọn 0,5 Sáng, 0,5 Chiều hoặc Cả ngày).` };
  }
  return { ...range, session };
}

function parseZaloAmendCommand(
  rest: string,
  opts: ZaloCommandParserOptions,
): ZaloParseResult {
  if (!rest) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Thiếu thông tin đính chính.\n${USAGE_HINTS['dc']}`,
    };
  }

  const empMatch = /^(\S+)\s+([\s\S]+)$/.exec(rest);
  if (!empMatch) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Thiếu loại nghỉ và ngày cần đính chính.\n${USAGE_HINTS['dc']}`,
    };
  }

  const employeeCode = empMatch[1]!.trim();
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(employeeCode)) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Mã nhân viên "${employeeCode}" không hợp lệ.\n${USAGE_HINTS['dc']}`,
    };
  }

  const afterEmp = empMatch[2]!.trim();
  const typeMatch = AMEND_LEAVE_TYPE_RE.exec(afterEmp);
  if (!typeMatch) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Loại nghỉ không hợp lệ (dùng xnt, xnp, xnol, xnb).\n${USAGE_HINTS['dc']}`,
    };
  }

  let leaveType: LeaveType;
  if (typeMatch[1]) leaveType = 'WEEKLY';
  else if (typeMatch[2]) leaveType = 'ANNUAL';
  else if (typeMatch[3]) leaveType = 'UNPAID';
  else leaveType = 'COMPENSATORY';

  const datePart = (typeMatch[5] ?? '').trim();
  if (!datePart) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Thiếu ngày cũ và ngày mới cần đính chính.\n${USAGE_HINTS['dc']}`,
    };
  }

  let sides: string[];
  if (datePart.includes('->')) {
    sides = datePart.split('->');
  } else if (/\s+-\s+|\s+-|-\s+/.test(datePart)) {
    sides = datePart.split(/\s+-\s+|\s+-|-\s+/);
  } else {
    sides = datePart.split('-');
  }

  if (sides.length !== 2 || !sides[0]?.trim() || !sides[1]?.trim()) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Cú pháp ngày cũ - ngày mới chưa đúng.\n${USAGE_HINTS['dc']}`,
    };
  }

  const today = todayIn(opts.businessTimezone, opts.now ?? new Date());
  const defaultYear = yearOf(today);

  const oldSide = parseDateAndOptionalSession(sides[0]!, defaultYear);
  if ('error' in oldSide) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'dc',
      message: `Ngày cũ không hợp lệ: ${oldSide.error}\n${USAGE_HINTS['dc']}`,
    };
  }

  const newSide = parseDateAndOptionalSession(sides[1]!, defaultYear);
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
    employeeCode,
    leaveType,
    oldStartDate: oldSide.startDate,
    oldEndDate: oldSide.endDate,
    oldSession: oldSide.session,
    newStartDate: newSide.startDate,
    newEndDate: newSide.endDate,
    newSession: newSide.session,
  };
}

function parseZaloCancelCommand(
  rest: string,
  opts: ZaloCommandParserOptions,
): ZaloParseResult {
  if (!rest) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Thiếu thông tin hủy đơn.\n${USAGE_HINTS['huy']}`,
    };
  }

  const empMatch = /^(\S+)\s+([\s\S]+)$/.exec(rest);
  if (!empMatch) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Thiếu loại nghỉ và ngày cần hủy.\n${USAGE_HINTS['huy']}`,
    };
  }

  const employeeCode = empMatch[1]!.trim();
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(employeeCode)) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Mã nhân viên "${employeeCode}" không hợp lệ.\n${USAGE_HINTS['huy']}`,
    };
  }

  const afterEmp = empMatch[2]!.trim();
  const typeMatch = AMEND_LEAVE_TYPE_RE.exec(afterEmp);
  if (!typeMatch) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Loại nghỉ không hợp lệ (dùng xnt, xnp, xnol, xnb).\n${USAGE_HINTS['huy']}`,
    };
  }

  let leaveType: LeaveType;
  if (typeMatch[1]) leaveType = 'WEEKLY';
  else if (typeMatch[2]) leaveType = 'ANNUAL';
  else if (typeMatch[3]) leaveType = 'UNPAID';
  else leaveType = 'COMPENSATORY';

  const datePart = (typeMatch[5] ?? '').trim();
  if (!datePart) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Thiếu ngày cần hủy.\n${USAGE_HINTS['huy']}`,
    };
  }

  const normalized = datePart
    .replace(/(\d{1,2}\/\d{1,2}(?:\/\d{4})?)\s*-\s*(\d{1,2}\/\d{1,2}(?:\/\d{4})?)/, '$1-$2');
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const today = todayIn(opts.businessTimezone, opts.now ?? new Date());
  const defaultYear = yearOf(today);
  const range = parseDateOrRange(tokens[0]!, defaultYear);
  if (!range) {
    return {
      kind: 'INVALID_SYNTAX',
      command: 'huy',
      message: `Ngày "${tokens[0]}" không hợp lệ (định dạng DD/MM hoặc DD/MM/YYYY).\n${USAGE_HINTS['huy']}`,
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
    employeeCode,
    leaveType,
    startDate: range.startDate,
    endDate: range.endDate,
    session,
  };
}

export function parseZaloLeaveCommand(
  rawText: string,
  opts: ZaloCommandParserOptions,
): ZaloParseResult {
  const stripped = stripBotMentionPrefix(rawText, opts.botNames ?? []);
  const cmdMatch = /^\/?(xnt|xnp|xnol|xnb|dk|hd|intro|dc|huy|tracuu)(?:\s+([\s\S]*))?$/i.exec(stripped);
  if (!cmdMatch) {
    return { kind: 'NOT_A_COMMAND' };
  }

  const command = cmdMatch[1]!.toLowerCase() as ZaloCommandCode;
  const rest = (cmdMatch[2] ?? '').trim();

  if (command === 'hd') {
    return { kind: 'HELP', command: 'hd' };
  }

  if (command === 'intro') {
    return { kind: 'INTRO', command: 'intro' };
  }

  if (command === 'tracuu') {
    if (!rest) {
      return { kind: 'LOOKUP', command: 'tracuu', employeeCode: null };
    }
    const code = rest.split(/\s+/)[0]!.trim();
    if (!/^[A-Za-z0-9._-]{1,32}$/.test(code)) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'tracuu',
        message: `Mã nhân viên "${code}" không hợp lệ.\n${USAGE_HINTS['tracuu']}`,
      };
    }
    return { kind: 'LOOKUP', command: 'tracuu', employeeCode: code };
  }

  if (command === 'dc') {
    return parseZaloAmendCommand(rest, opts);
  }

  if (command === 'huy') {
    return parseZaloCancelCommand(rest, opts);
  }

  if (command === 'dk') {
    if (!rest) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'dk',
        message: `Thiếu mã nhân viên và họ tên.\n${USAGE_HINTS['dk']}`,
      };
    }
    const dkMatch = /^(\S+)\s+([\s\S]+)$/.exec(rest);
    if (!dkMatch) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'dk',
        message: `Thiếu họ và tên nhân viên.\n${USAGE_HINTS['dk']}`,
      };
    }
    const employeeCode = dkMatch[1]!.trim();
    const fullName = dkMatch[2]!.trim().replace(/\s+/g, ' ');
    if (!employeeCode || !fullName) {
      return {
        kind: 'INVALID_SYNTAX',
        command: 'dk',
        message: `Thông tin đăng ký chưa đầy đủ.\n${USAGE_HINTS['dk']}`,
      };
    }
    return {
      kind: 'REGISTER',
      command: 'dk',
      employeeCode,
      fullName,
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
  const reasonMatch = /(?:^|\s)l[ýy]\s*do\s*:\s*([\s\S]*)$/i.exec(rest);
  const beforeReason = reasonMatch ? rest.slice(0, reasonMatch.index).trim() : rest;
  const reason = reasonMatch ? reasonMatch[1]!.trim() : null;

  if (leaveType !== 'WEEKLY' && (!reason || reason.length === 0)) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Thiếu lý do nghỉ (bắt buộc đối với loại nghỉ này).\n${USAGE_HINTS[command]}`,
    };
  }

  // Normalize spaces around '-' inside date ranges like "25/11 - 28/11" -> "25/11-28/11"
  const normalizedBeforeReason = beforeReason.replace(/(\d{1,2}\/\d{1,2}(?:\/\d{4})?)\s*-\s*(\d{1,2}\/\d{1,2}(?:\/\d{4})?)/, '$1-$2');
  const tokens = normalizedBeforeReason.split(/\s+/).filter(Boolean);

  if (tokens.length < 2) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Thiếu mã nhân viên hoặc ngày nghỉ.\n${USAGE_HINTS[command]}`,
    };
  }

  const employeeCode = tokens[0]!;
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(employeeCode)) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Mã nhân viên "${employeeCode}" không hợp lệ.\n${USAGE_HINTS[command]}`,
    };
  }

  const today = todayIn(opts.businessTimezone, opts.now ?? new Date());
  const defaultYear = yearOf(today);
  const dateRange = parseDateOrRange(tokens[1]!, defaultYear);
  if (!dateRange) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Ngày nghỉ "${tokens[1]}" không hợp lệ (dùng định dạng DD/MM hoặc DD/MM/YYYY).\n${USAGE_HINTS[command]}`,
    };
  }

  if (leaveType === 'WEEKLY' && dateRange.startDate !== dateRange.endDate) {
    return {
      kind: 'INVALID_SYNTAX',
      command,
      message: `Nghỉ tuần chỉ được đăng ký cho một ngày duy nhất.\n${USAGE_HINTS[command]}`,
    };
  }

  const sessionRaw = tokens.slice(2).join(' ').trim();
  let session: LeaveSession;

  if (!sessionRaw) {
    session = 'FULL_DAY';
  } else {
    const parsedSession = parseSessionToken(sessionRaw);
    if (!parsedSession) {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `Buổi nghỉ "${sessionRaw}" không hợp lệ (chọn 0,5 Sáng, 0,5 Chiều hoặc Cả ngày).\n${USAGE_HINTS[command]}`,
      };
    }
    if (leaveType === 'WEEKLY' && parsedSession !== 'FULL_DAY') {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `Nghỉ tuần (xnt) chỉ hỗ trợ nghỉ cả ngày, không hỗ trợ nghỉ nửa buổi.\n${USAGE_HINTS[command]}`,
      };
    }
    session = parsedSession;
  }

  return {
    kind: 'PARSED',
    command,
    leaveType,
    employeeCode,
    startDate: dateRange.startDate,
    endDate: dateRange.endDate,
    session,
    reason: reason && reason.length > 0 ? reason : null,
  };
}
