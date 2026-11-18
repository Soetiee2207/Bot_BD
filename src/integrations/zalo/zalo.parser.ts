import { compareIsoDates, isValidIsoDate, todayIn, yearOf } from '../../domain/calendar.js';
import type { LeaveSession, LeaveType } from '../../domain/leave.js';

export type ZaloCommandCode = '/xnt' | '/xnp' | '/xnol' | '/xnb';

export interface ParsedZaloLeaveCommand {
  kind: 'PARSED';
  command: ZaloCommandCode;
  leaveType: LeaveType;
  employeeCode: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  session: LeaveSession;
  reason: string | null;
}

export interface InvalidSyntaxResult {
  kind: 'INVALID_SYNTAX';
  command: ZaloCommandCode;
  message: string;
}

export interface NotACommandResult {
  kind: 'NOT_A_COMMAND';
}

export type ZaloParseResult = ParsedZaloLeaveCommand | InvalidSyntaxResult | NotACommandResult;

export interface ZaloCommandParserOptions {
  botNames?: string[];
  businessTimezone: string;
  now?: Date;
}

const COMMAND_TO_TYPE: Record<ZaloCommandCode, LeaveType> = {
  '/xnt': 'WEEKLY',
  '/xnp': 'ANNUAL',
  '/xnol': 'UNPAID',
  '/xnb': 'COMPENSATORY',
};

const USAGE_HINTS: Record<ZaloCommandCode, string> = {
  '/xnt': 'Mẫu đúng: /xnt [Mã NV] [Ngày/Tháng] [Sáng/Chiều]\nVí dụ: /xnt NV001 20/11 Sáng',
  '/xnp':
    'Mẫu đúng: /xnp [Mã NV] [Ngày hoặc Khoảng ngày] [Sáng/Chiều/Cả ngày] Lý do: [Nội dung]\nVí dụ: /xnp NV001 25/11-28/11 Cả ngày Lý do: Việc gia đình',
  '/xnol': 'Mẫu đúng: /xnol [Mã NV] [Ngày/Tháng] Lý do: [Nội dung]\nVí dụ: /xnol NV001 20/11 Lý do: Việc cá nhân',
  '/xnb': 'Mẫu đúng: /xnb [Mã NV] [Ngày/Tháng] Lý do: [Nội dung]\nVí dụ: /xnb NV001 20/11 Lý do: Làm thêm cuối tuần',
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
  const fallbackRe = /^@[^\r\n/]{1,80}?\s+(?=\/(?:xnt|xnp|xnol|xnb)(?:\s|$))/i;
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
  if (normalized === 'sáng' || normalized === 'sang') return 'MORNING';
  if (normalized === 'chiều' || normalized === 'chieu') return 'AFTERNOON';
  if (normalized === 'cả ngày' || normalized === 'ca ngay') return 'FULL_DAY';
  return null;
}

export function parseZaloLeaveCommand(
  rawText: string,
  opts: ZaloCommandParserOptions,
): ZaloParseResult {
  const stripped = stripBotMentionPrefix(rawText, opts.botNames ?? []);
  const cmdMatch = /^(\/(?:xnt|xnp|xnol|xnb))(?:\s+([\s\S]*))?$/i.exec(stripped);
  if (!cmdMatch) {
    return { kind: 'NOT_A_COMMAND' };
  }

  const command = cmdMatch[1]!.toLowerCase() as ZaloCommandCode;
  const leaveType = COMMAND_TO_TYPE[command];
  const rest = (cmdMatch[2] ?? '').trim();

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

  if (leaveType === 'WEEKLY') {
    if (!sessionRaw) {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `Thiếu buổi nghỉ (chọn Sáng hoặc Chiều).\n${USAGE_HINTS[command]}`,
      };
    }
    const parsedSession = parseSessionToken(sessionRaw);
    if (!parsedSession || parsedSession === 'FULL_DAY') {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `Nghỉ tuần chỉ hỗ trợ buổi "Sáng" hoặc "Chiều" (tối đa 1 buổi/tuần).\n${USAGE_HINTS[command]}`,
      };
    }
    session = parsedSession;
  } else if (leaveType === 'ANNUAL') {
    if (!sessionRaw) {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `Thiếu buổi nghỉ (chọn Sáng, Chiều hoặc Cả ngày).\n${USAGE_HINTS[command]}`,
      };
    }
    const parsedSession = parseSessionToken(sessionRaw);
    if (!parsedSession) {
      return {
        kind: 'INVALID_SYNTAX',
        command,
        message: `Buổi nghỉ "${sessionRaw}" không hợp lệ (chọn Sáng, Chiều hoặc Cả ngày).\n${USAGE_HINTS[command]}`,
      };
    }
    session = parsedSession;
  } else {
    // UNPAID & COMPENSATORY default to FULL_DAY when session is omitted (per confirmed templates)
    if (!sessionRaw) {
      session = 'FULL_DAY';
    } else {
      const parsedSession = parseSessionToken(sessionRaw);
      if (!parsedSession) {
        return {
          kind: 'INVALID_SYNTAX',
          command,
          message: `Buổi nghỉ "${sessionRaw}" không hợp lệ (chọn Sáng, Chiều hoặc Cả ngày).\n${USAGE_HINTS[command]}`,
        };
      }
      session = parsedSession;
    }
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
