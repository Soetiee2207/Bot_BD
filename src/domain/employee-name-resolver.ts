import { stripVietnameseDiacritics } from '../shared/text.js';
import type { Employee } from './entities.js';

export type EmployeeMatchType =
  | 'CODE'
  | 'EXACT_ACCENT'
  | 'EXACT_ASCII'
  | 'SUBSET'
  | 'GIVEN_NAME_TEAM'
  | 'FUZZY';

export type EmployeeResolveResult =
  | {
      status: 'MATCHED';
      employee: Employee;
      matchType: EmployeeMatchType;
      confidence: number;
    }
  | {
      status: 'AMBIGUOUS';
      query: string;
      candidates: Employee[];
      message: string;
    }
  | {
      status: 'NOT_FOUND';
      query: string;
      suggestions: Employee[];
      message: string;
    };

export interface ResolveEmployeeOptions {
  /** Tổ của người gửi (tổ trưởng) chỉ dùng khi có >= 2 người trùng 100% họ tên đầy đủ có dấu */
  senderTeamName?: string | null;
  /** Lọc chỉ nhân viên đang hoạt động (mặc định true) */
  activeOnly?: boolean;
}

const HONORIFIC_PREFIX_RE = /^(?:(?:a|c)\.?\s+|(?:anh|chị|chi|cô|co|chú|chu|bà|ba|ông|ong)\s+)+/i;
const SINGLE_LETTER_SUFFIX_RE = /^[a-z0-9]$/;

/**
 * Canonicalizes Vietnamese old/new tone placement on oa/oe/uy diphthongs
 * (e.g., Thuý <-> Thúy, Thuỷ <-> Thủy, Hoà <-> Hòa) while keeping distinct tones separate
 * (e.g., Lê != Lệ, Hưng != Hùng, Thuý != Thuỷ).
 */
function canonicalizeTonePlacement(nfcLower: string): string {
  return nfcLower
    .replace(/(^|[^q])u([yY])([\u0300\u0301\u0303\u0309\u0323])/g, (_, prev: string, _y: string, mark: string) => {
      const map: Record<string, string> = {
        '\u0300': 'ùy',
        '\u0301': 'úy',
        '\u0303': 'ũy',
        '\u0309': 'ủy',
        '\u0323': 'ụy',
      };
      return `${prev}${map[mark] ?? 'uy'}`;
    })
    .replace(/u([ýỳỷỹỵ])/g, (_, yTone: string) => {
      const map: Record<string, string> = {
        ỳ: 'ùy',
        ý: 'úy',
        ỹ: 'ũy',
        ỷ: 'ủy',
        ỵ: 'ụy',
      };
      return map[yTone] ?? `u${yTone}`;
    })
    .replace(/([o])([áàảãạéèẻẽẹ])/g, (_, _o: string, vTone: string) => {
      const map: Record<string, string> = {
        à: 'òa',
        á: 'óa',
        ả: 'ỏa',
        ã: 'õa',
        ạ: 'ọa',
        è: 'òe',
        é: 'óe',
        ẻ: 'ỏe',
        ẽ: 'õe',
        ẹ: 'ọe',
      };
      return map[vTone] ?? `o${vTone}`;
    });
}

export function stripHonorificPrefix(text: string): string {
  let current = text.normalize('NFC').trim().replace(/\s+/g, ' ');
  current = current.replace(/^([ac])\.(\S)/i, '$1. $2');
  const stripped = current.replace(HONORIFIC_PREFIX_RE, '').trim();
  return stripped.length > 0 ? stripped : current;
}

export function normAccented(text: string): string {
  const lowered = text
    .normalize('NFC')
    .trim()
    .replace(/[.,;:!?()[\]{}"'`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('vi-VN');
  return canonicalizeTonePlacement(lowered).normalize('NFC');
}

export function normAscii(text: string): string {
  return stripVietnameseDiacritics(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasDiacritics(text: string): boolean {
  const accented = normAccented(text).replace(/\s+/g, '');
  const ascii = normAscii(text).replace(/\s+/g, '');
  return accented !== ascii;
}

function canonicalTeamGroup(teamName: string | null | undefined): string {
  const norm = normAscii(teamName ?? '');
  if (!norm) return '';
  if (norm.includes('may') || norm === 'lm') return 'TO_MAY';
  if (norm.includes('canh quan') || norm === 'cq') return 'TO_CANH_QUAN';
  if (norm.includes('phun') || norm.includes('tuoi') || norm.includes('bvtv') || norm === 'pt') {
    return 'TO_PHUN_TUOI';
  }
  return norm;
}

function filterBySenderTeam(candidates: Employee[], senderTeamName?: string | null): Employee[] {
  const targetTeam = canonicalTeamGroup(senderTeamName);
  if (!targetTeam) return [];
  return candidates.filter((emp) => canonicalTeamGroup(emp.teamName ?? emp.position) === targetTeam);
}

function isOrderedSubsequence(queryTokens: string[], targetTokens: string[]): boolean {
  if (queryTokens.length === 0 || queryTokens.length > targetTokens.length) return false;
  let tIdx = 0;
  for (const qToken of queryTokens) {
    let found = false;
    while (tIdx < targetTokens.length) {
      if (targetTokens[tIdx] === qToken) {
        tIdx += 1;
        found = true;
        break;
      }
      tIdx += 1;
    }
    if (!found) return false;
  }
  return true;
}

function matchesGivenNameEnd(queryLastToken: string, targetTokens: string[]): boolean {
  if (targetTokens.length === 0) return false;
  const lastIdx = targetTokens.length - 1;
  if (targetTokens[lastIdx] === queryLastToken) return true;
  if (
    targetTokens.length >= 2 &&
    SINGLE_LETTER_SUFFIX_RE.test(targetTokens[lastIdx]!) &&
    targetTokens[lastIdx - 1] === queryLastToken
  ) {
    return true;
  }
  return false;
}

function damerauLevenshtein(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;

  const dp: number[][] = Array.from({ length: la + 1 }, () => Array<number>(lb + 1).fill(0));
  for (let i = 0; i <= la; i += 1) dp[i]![0] = i;
  for (let j = 0; j <= lb; j += 1) dp[0]![j] = j;

  for (let i = 1; i <= la; i += 1) {
    for (let j = 1; j <= lb; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + cost);
      }
      dp[i]![j] = val;
    }
  }
  return dp[la]![lb]!;
}

function formatSuggestionList(suggestions: Employee[]): string {
  return suggestions.map((s) => `${s.fullName} (${s.employeeCode})`).join(', ');
}

export function formatAmbiguousEmployeeMessage(query: string, candidates: Employee[]): string {
  const lines = [
    `⚠️ Không xác định rõ nhân viên "${query}" vì trùng ${candidates.length} người có cùng họ tên đầy đủ:`,
    ...candidates.map(
      (emp, idx) =>
        `${idx + 1}. ${emp.fullName} (${emp.employeeCode})${emp.teamName ? ` — ${emp.teamName}` : ''}`,
    ),
    `👉 Vui lòng nhập bằng Mã NV (vd: ${candidates[0]?.employeeCode ?? 'Mã NV'}).`,
  ];
  return lines.join('\n');
}

export function formatNotFoundEmployeeMessage(
  query: string,
  suggestions: Employee[],
  reason: 'DIACRITICS' | 'ABBREVIATED' | 'UNKNOWN' = 'UNKNOWN',
): string {
  let base: string;
  if (reason === 'DIACRITICS') {
    base = `❌ Không nhận dạng được "${query}" — vui lòng nhập đầy đủ HỌ VÀ TÊN CÓ DẤU (không bỏ dấu, không viết tắt) hoặc Mã NV.`;
  } else if (reason === 'ABBREVIATED') {
    base = `❌ Không được viết tắt tên "${query}" — vui lòng ghi đầy đủ HỌ VÀ TÊN CÓ DẤU (hoặc Mã NV).`;
  } else {
    base = `❌ Không nhận dạng được nhân viên "${query}". Vui lòng nhập đầy đủ HỌ VÀ TÊN CÓ DẤU (không viết tắt) hoặc Mã NV.`;
  }
  if (suggestions.length === 0) return base;
  const label = reason === 'ABBREVIATED' ? '💡 Gợi ý:' : '💡 Có phải bạn muốn nhập:';
  return `${base}\n${label} ${formatSuggestionList(suggestions)}${reason === 'ABBREVIATED' ? '' : '?'}`;
}

interface IndexedEmployee {
  emp: Employee;
  fullAccented: string;
  accentTokens: string[];
  fullAscii: string;
  asciiTokens: string[];
}

function buildIndex(emp: Employee): IndexedEmployee {
  const fullAccented = normAccented(emp.fullName);
  const accentTokens = fullAccented.split(' ').filter(Boolean);
  const fullAscii = normAscii(emp.fullName);
  const asciiTokens = fullAscii.split(' ').filter(Boolean);
  return { emp, fullAccented, accentTokens, fullAscii, asciiTokens };
}

/**
 * Strict Vietnamese employee resolver:
 * ONLY returns `MATCHED` for:
 *  1) Exact `employeeCode` match (case-insensitive)
 *  2) Exact accented full-name match (`EXACT_ACCENT`, distinguishing tones like Lê vs Lệ, Hưng vs Hùng)
 *
 * Rejects unaccented names, abbreviations, honorific-prefixed short names, and typos with `NOT_FOUND`
 * while returning up to 5 helpful suggestions containing full accented names & employee codes.
 */
export function resolveEmployeeName(
  rawQuery: string,
  employees: Employee[],
  opts: ResolveEmployeeOptions = {},
): EmployeeResolveResult {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return {
      status: 'NOT_FOUND',
      query: rawQuery,
      suggestions: [],
      message: formatNotFoundEmployeeMessage(rawQuery, []),
    };
  }

  const activeOnly = opts.activeOnly ?? true;
  const pool = activeOnly ? employees.filter((e) => e.isActive) : employees;

  // Tier 0: Exact employeeCode match (case-insensitive)
  const codeLower = trimmed.toLowerCase();
  const codeMatches = pool.filter((e) => e.employeeCode.trim().toLowerCase() === codeLower);
  if (codeMatches.length === 1) {
    return { status: 'MATCHED', employee: codeMatches[0]!, matchType: 'CODE', confidence: 1 };
  }
  if (codeMatches.length > 1) {
    const teamMatches = filterBySenderTeam(codeMatches, opts.senderTeamName);
    if (teamMatches.length === 1) {
      return { status: 'MATCHED', employee: teamMatches[0]!, matchType: 'CODE', confidence: 1 };
    }
    return {
      status: 'AMBIGUOUS',
      query: trimmed,
      candidates: teamMatches.length >= 2 ? teamMatches : codeMatches,
      message: formatAmbiguousEmployeeMessage(trimmed, teamMatches.length >= 2 ? teamMatches : codeMatches),
    };
  }

  const indexed = pool.map(buildIndex);
  const queryAccented = normAccented(trimmed);

  // Tier 1: Exact accented FULL name match ONLY (no stripping honorifics, no stripping diacritics)
  const exactMatches = indexed.filter((i) => i.fullAccented === queryAccented).map((i) => i.emp);
  if (exactMatches.length === 1) {
    return { status: 'MATCHED', employee: exactMatches[0]!, matchType: 'EXACT_ACCENT', confidence: 1 };
  }
  if (exactMatches.length > 1) {
    const teamMatches = filterBySenderTeam(exactMatches, opts.senderTeamName);
    if (teamMatches.length === 1) {
      return {
        status: 'MATCHED',
        employee: teamMatches[0]!,
        matchType: 'EXACT_ACCENT',
        confidence: 0.99,
      };
    }
    const candidates = teamMatches.length >= 2 ? teamMatches : exactMatches;
    return {
      status: 'AMBIGUOUS',
      query: trimmed,
      candidates,
      message: formatAmbiguousEmployeeMessage(trimmed, candidates),
    };
  }

  // Everything below is STRICTLY REJECTED (NOT_FOUND) — only compute helpful suggestions & reason
  const cleanNoParen = trimmed.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
  const stripped = stripHonorificPrefix(cleanNoParen);
  const strippedAscii = normAscii(stripped);
  const strippedAccented = normAccented(stripped);
  const qAsciiTokens = strippedAscii.split(' ').filter(Boolean);
  const qAccentedTokens = strippedAccented.split(' ').filter(Boolean);
  const hasHonorific = stripped !== cleanNoParen;

  const suggestionMap = new Map<string, { emp: Employee; score: number }>();
  const addSuggestion = (emp: Employee, score: number) => {
    const prev = suggestionMap.get(emp.id);
    if (!prev || score > prev.score) {
      suggestionMap.set(emp.id, { emp, score });
    }
  };

  let exactAsciiHit = false;
  let subsetOrGivenHit = false;

  if (strippedAscii) {
    // 1. Exact ASCII full-name matches (missing or wrong Vietnamese diacritics, e.g. "nguyen thi le")
    for (const item of indexed) {
      if (item.fullAscii === strippedAscii) {
        exactAsciiHit = true;
        addSuggestion(item.emp, 1.0);
      }
    }

    // 2. Subset / given-name matches (abbreviated names, e.g. "Lê", "Bùi Hương", "A. Công", "Thơm A")
    if (qAsciiTokens.length >= 1) {
      const qLastAscii = qAsciiTokens[qAsciiTokens.length - 1]!;
      const qLastAccented = qAccentedTokens[qAccentedTokens.length - 1]!;
      for (const item of indexed) {
        const isSub =
          qAsciiTokens.length >= 2 &&
          matchesGivenNameEnd(qLastAscii, item.asciiTokens) &&
          isOrderedSubsequence(qAsciiTokens, item.asciiTokens);
        const isSingle =
          qAsciiTokens.length === 1 && matchesGivenNameEnd(qLastAscii, item.asciiTokens);
        if (isSub || isSingle) {
          subsetOrGivenHit = true;
          const lastIdx = item.accentTokens.length - 1;
          const accentExact =
            item.accentTokens[lastIdx] === qLastAccented ||
            (item.accentTokens.length >= 2 &&
              SINGLE_LETTER_SUFFIX_RE.test(item.asciiTokens[lastIdx]!) &&
              item.accentTokens[lastIdx - 1] === qLastAccented);
          addSuggestion(item.emp, accentExact ? 0.94 : 0.9);
        }
      }
    }

    // 3. Fuzzy similarity suggestions (for minor typos, >= 0.55)
    const qFirstAscii = qAsciiTokens[0] ?? '';
    const qLastAscii = qAsciiTokens[qAsciiTokens.length - 1] ?? '';
    for (const item of indexed) {
      const dist = damerauLevenshtein(strippedAscii, item.fullAscii);
      const maxLen = Math.max(strippedAscii.length, item.fullAscii.length);
      let sim = maxLen > 0 ? 1 - dist / maxLen : 0;
      if (
        qAsciiTokens.length >= 2 &&
        item.asciiTokens.length >= 2 &&
        item.asciiTokens[0] === qFirstAscii &&
        matchesGivenNameEnd(qLastAscii, item.asciiTokens)
      ) {
        sim = Math.max(sim, 0.85);
      }
      if (sim >= 0.55) {
        addSuggestion(item.emp, sim);
      }
    }
  }

  const suggestions = [...suggestionMap.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((s) => s.emp);

  let reason: 'DIACRITICS' | 'ABBREVIATED' | 'UNKNOWN' = 'UNKNOWN';
  if (exactAsciiHit || (qAsciiTokens.length >= 3 && !hasDiacritics(trimmed))) {
    reason = 'DIACRITICS';
  } else if (hasHonorific || qAsciiTokens.length < 3 || subsetOrGivenHit) {
    reason = 'ABBREVIATED';
  }

  return {
    status: 'NOT_FOUND',
    query: trimmed,
    suggestions,
    message: formatNotFoundEmployeeMessage(trimmed, suggestions, reason),
  };
}
