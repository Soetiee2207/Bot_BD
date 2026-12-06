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
  /** Tổ của người gửi (tổ trưởng) để ưu tiên giải quyết trùng tên ngắn khi trong tổ chỉ có 1 người */
  senderTeamName?: string | null;
  /** Lọc chỉ nhân viên đang hoạt động (mặc định true) */
  activeOnly?: boolean;
}

const HONORIFIC_PREFIX_RE = /^(?:(?:a|c)\.?\s+|(?:anh|chị|chi|cô|co|chú|chu|bà|ba|ông|ong)\s+)+/i;
const SINGLE_LETTER_SUFFIX_RE = /^[a-z0-9]$/;

/**
 * Canonicalizes Vietnamese old/new tone placement on oa/oe/uy diphthongs
 * (e.g., Thuý <-> Thúy, Thuỷ <-> Thủy, Hoà <-> Hòa) while keeping distinct tones separate.
 */
function canonicalizeTonePlacement(nfcLower: string): string {
  return nfcLower
    .replace(/(^|[^q])u([yY])([\u0300\u0301\u0303\u0309\u0323])/g, (_, prev: string, _y: string, mark: string) => {
      // Shift mark onto u so both Thuý/Thúy and Thuỷ/Thủy converge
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
  // Handle tightly joined "A.Công" or "C.Chinh"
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

function isOrderedSubsequence(
  queryTokens: string[],
  targetTokens: string[],
): { matched: boolean; matchedIndices: number[] } {
  if (queryTokens.length === 0 || queryTokens.length > targetTokens.length) {
    return { matched: false, matchedIndices: [] };
  }
  const indices: number[] = [];
  let tIdx = 0;
  for (const qToken of queryTokens) {
    let found = false;
    while (tIdx < targetTokens.length) {
      if (targetTokens[tIdx] === qToken) {
        indices.push(tIdx);
        tIdx += 1;
        found = true;
        break;
      }
      tIdx += 1;
    }
    if (!found) return { matched: false, matchedIndices: [] };
  }
  return { matched: true, matchedIndices: indices };
}

function matchesGivenNameEnd(queryLastToken: string, targetTokens: string[]): boolean {
  if (targetTokens.length === 0) return false;
  const lastIdx = targetTokens.length - 1;
  if (targetTokens[lastIdx] === queryLastToken) return true;
  // Support "Trần Thị Thơm A" / "Trần Thị Thơm B" when queried as "Thơm" or "Trần Thơm"
  if (
    targetTokens.length >= 2 &&
    SINGLE_LETTER_SUFFIX_RE.test(targetTokens[lastIdx]!) &&
    targetTokens[lastIdx - 1] === queryLastToken
  ) {
    return true;
  }
  return false;
}

/** Damerau-Levenshtein (optimal string alignment) so adjacent char swaps cost 1 edit. */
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
      let val = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2]![j - 2]! + cost);
      }
      dp[i]![j] = val;
    }
  }
  return dp[la]![lb]!;
}

export function formatAmbiguousEmployeeMessage(query: string, candidates: Employee[]): string {
  const lines = [
    `⚠️ Không xác định rõ nhân viên "${query}" vì trùng ${candidates.length} người:`,
    ...candidates.map((emp, idx) => `${idx + 1}. ${emp.fullName}${emp.teamName ? ` (${emp.teamName})` : ''}`),
  ];
  const shortHints = candidates.slice(0, 2).map((emp) => {
    const parts = emp.fullName.trim().split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0]} ${parts[parts.length - 1]}`;
    }
    return emp.fullName;
  });
  const hasDuplicateShortHint = new Set(shortHints.map((h) => normAscii(h))).size < shortHints.length;
  const exampleHint = (hasDuplicateShortHint ? candidates.slice(0, 2).map((e) => e.fullName) : shortHints).join(
    ' hoặc ',
  );
  lines.push(`👉 Vui lòng ghi rõ hơn họ và tên đệm (vd: ${exampleHint}).`);
  return lines.join('\n');
}

export function formatNotFoundEmployeeMessage(query: string, suggestions: Employee[]): string {
  const base = `❌ Không nhận dạng được nhân viên "${query}" trong danh sách hệ thống.`;
  if (suggestions.length === 0) return base;
  const list = suggestions.map((s) => s.fullName).join(', ');
  return `${base}\n💡 Có phải bạn muốn nhập: ${list}?`;
}

function buildAmbiguousResult(query: string, candidates: Employee[]): EmployeeResolveResult {
  return {
    status: 'AMBIGUOUS',
    query,
    candidates,
    message: formatAmbiguousEmployeeMessage(query, candidates),
  };
}

function buildNotFoundResult(query: string, suggestions: Employee[]): EmployeeResolveResult {
  return {
    status: 'NOT_FOUND',
    query,
    suggestions,
    message: formatNotFoundEmployeeMessage(query, suggestions),
  };
}

function filterByParenHint(candidates: Employee[], parenHint?: string | null): Employee[] {
  const hint = normAscii(parenHint ?? '');
  if (!hint) return [];
  const direct = candidates.filter((emp) => {
    const team = normAscii(emp.teamName ?? '');
    const pos = normAscii(emp.position ?? '');
    const name = normAscii(emp.fullName);
    return team.includes(hint) || pos.includes(hint) || name.includes(hint);
  });
  if (direct.length > 0) return direct;

  if (hint.includes('bunker')) {
    return candidates.filter((emp) => normAscii(emp.fullName).includes('mai'));
  }
  if (hint.includes('green')) {
    return candidates.filter((emp) => normAscii(emp.fullName).includes('bui thi huong'));
  }
  return [];
}

function extractParenHint(rawQuery: string): { cleanQuery: string; parenHint: string | null } {
  const match = /\(([^)]+)\)/.exec(rawQuery);
  if (match) {
    const hint = match[1]!.trim();
    const normHint = normAscii(hint);
    if (normHint === 'a' || normHint === 'b') {
      return {
        cleanQuery: rawQuery.replace(/\([^)]*\)/g, ` ${hint}`).replace(/\s+/g, ' ').trim(),
        parenHint: null,
      };
    }
    const cleanQuery = rawQuery.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();
    return {
      cleanQuery: cleanQuery || rawQuery,
      parenHint: hint || null,
    };
  }

  // Also recognize unparenthesized trailing role hints like "bà Hương bunker" or "Hương green"
  const trailingHint = /^(.+?)\s+(bunker|green)\s*$/i.exec(rawQuery.trim());
  if (trailingHint) {
    return {
      cleanQuery: trailingHint[1]!.trim(),
      parenHint: trailingHint[2]!.trim(),
    };
  }

  return { cleanQuery: rawQuery, parenHint: null };
}

const KNOWN_EMPLOYEE_ALIASES: ReadonlyArray<{
  aliasAscii: string;
  targetFullNameAscii: string;
}> = [
  { aliasAscii: 'nga a', targetFullNameAscii: 'pham thi nga' },
  { aliasAscii: 'nga b', targetFullNameAscii: 'luong thi nga' },
];

const BA_HONORIFIC_RE = /^b[àa]\s+/i;

function resolveKnownAlias(
  rawQuery: string,
  cleanAscii: string,
  parenHint: string | null,
  indexed: IndexedEmployee[],
): Employee | null {
  for (const entry of KNOWN_EMPLOYEE_ALIASES) {
    if (cleanAscii === entry.aliasAscii) {
      const hit = indexed.find((i) => i.fullAscii === entry.targetFullNameAscii);
      if (hit) return hit.emp;
    }
  }
  // "bà Hương" / "bà Hương bunker" / "Hương bunker" / "C. Hương( bunker)" -> Hoàng Thị Mai Hương
  if (cleanAscii === 'huong') {
    const hintAscii = normAscii(parenHint ?? '');
    if (hintAscii.includes('bunker') || BA_HONORIFIC_RE.test(rawQuery.trim())) {
      const hit = indexed.find((i) => i.fullAscii === 'hoang thi mai huong');
      if (hit) return hit.emp;
    }
  }
  return null;
}

function resolveWithTeamDisambiguation(
  rawQuery: string,
  candidates: Employee[],
  matchType: EmployeeMatchType,
  confidence: number,
  senderTeamName?: string | null,
  parenHint?: string | null,
): EmployeeResolveResult {
  if (candidates.length === 1) {
    return { status: 'MATCHED', employee: candidates[0]!, matchType, confidence };
  }
  const hintMatches = filterByParenHint(candidates, parenHint);
  if (hintMatches.length === 1) {
    return {
      status: 'MATCHED',
      employee: hintMatches[0]!,
      matchType,
      confidence: Math.max(0.75, confidence - 0.02),
    };
  }
  const narrowed = hintMatches.length >= 2 ? hintMatches : candidates;
  const teamMatches = filterBySenderTeam(narrowed, senderTeamName);
  if (teamMatches.length === 1) {
    return {
      status: 'MATCHED',
      employee: teamMatches[0]!,
      matchType,
      confidence: Math.max(0.75, confidence - 0.03),
    };
  }
  const toShow = teamMatches.length >= 2 ? teamMatches : narrowed;
  // In Tổ Máy, Hoàng Thị Mai Hương is referred to as "bà Hương bunker" / "Hương (bunker)",
  // so plain "C. Hương" / "Hương" without "bunker"/"bà" resolves to Bùi Thị Hương.
  if (
    toShow.length === 2 &&
    !parenHint &&
    !BA_HONORIFIC_RE.test(rawQuery.trim())
  ) {
    const names = new Set(toShow.map((e) => normAscii(e.fullName)));
    if (names.has('bui thi huong') && names.has('hoang thi mai huong')) {
      const buiHuong = toShow.find((e) => normAscii(e.fullName) === 'bui thi huong');
      if (buiHuong) {
        return {
          status: 'MATCHED',
          employee: buiHuong,
          matchType,
          confidence: Math.max(0.75, confidence - 0.04),
        };
      }
    }
  }
  return buildAmbiguousResult(rawQuery, toShow);
}

interface IndexedEmployee {
  emp: Employee;
  fullAccented: string;
  accentTokens: string[];
  fullAscii: string;
  asciiTokens: string[];
  variantsMulti: string[];
  variantsSingle: string[];
}

function buildIndex(emp: Employee): IndexedEmployee {
  const fullAccented = normAccented(emp.fullName);
  const accentTokens = fullAccented.split(' ').filter(Boolean);
  const fullAscii = normAscii(emp.fullName);
  const asciiTokens = fullAscii.split(' ').filter(Boolean);

  const variantsMulti = new Set<string>();
  variantsMulti.add(fullAscii);
  if (asciiTokens.length >= 2) {
    variantsMulti.add(`${asciiTokens[0]} ${asciiTokens[asciiTokens.length - 1]}`);
    variantsMulti.add(asciiTokens.slice(1).join(' '));
    variantsMulti.add(asciiTokens.slice(-2).join(' '));
  }
  if (asciiTokens.length >= 4) {
    variantsMulti.add(`${asciiTokens[0]} ${asciiTokens.slice(2).join(' ')}`);
  }
  if (asciiTokens.length >= 3 && SINGLE_LETTER_SUFFIX_RE.test(asciiTokens[asciiTokens.length - 1]!)) {
    const baseGiven = asciiTokens[asciiTokens.length - 2]!;
    variantsMulti.add(`${asciiTokens[0]} ${baseGiven}`);
    variantsMulti.add(`${baseGiven} ${asciiTokens[asciiTokens.length - 1]}`);
  }

  const variantsSingle = new Set<string>();
  if (asciiTokens.length >= 1) {
    const last = asciiTokens[asciiTokens.length - 1]!;
    variantsSingle.add(last);
    if (asciiTokens.length >= 2 && SINGLE_LETTER_SUFFIX_RE.test(last)) {
      variantsSingle.add(asciiTokens[asciiTokens.length - 2]!);
    }
  }

  return {
    emp,
    fullAccented,
    accentTokens,
    fullAscii,
    asciiTokens,
    variantsMulti: [...variantsMulti].filter((v) => v.includes(' ')),
    variantsSingle: [...variantsSingle].filter((v) => v.length > 0),
  };
}

export function resolveEmployeeName(
  rawQuery: string,
  employees: Employee[],
  opts: ResolveEmployeeOptions = {},
): EmployeeResolveResult {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return buildNotFoundResult(rawQuery, []);
  }

  const activeOnly = opts.activeOnly ?? true;
  const pool = activeOnly ? employees.filter((e) => e.isActive) : employees;

  // Tier 0: Exact employeeCode match (backward compatibility)
  const codeLower = trimmed.toLowerCase();
  const codeMatches = pool.filter((e) => e.employeeCode.trim().toLowerCase() === codeLower);
  if (codeMatches.length === 1) {
    return { status: 'MATCHED', employee: codeMatches[0]!, matchType: 'CODE', confidence: 1 };
  }
  if (codeMatches.length > 1) {
    return resolveWithTeamDisambiguation(trimmed, codeMatches, 'CODE', 1, opts.senderTeamName);
  }

  const indexed = pool.map(buildIndex);
  const { cleanQuery, parenHint } = extractParenHint(trimmed);
  const rawAccented = normAccented(cleanQuery);
  const stripped = stripHonorificPrefix(cleanQuery);
  const cleanAccented = normAccented(stripped);
  const cleanAscii = normAscii(stripped);

  if (!cleanAscii) {
    return buildNotFoundResult(trimmed, []);
  }

  // Tier 0.5: Known team aliases (Nga A, Nga B, bà Hương / Hương bunker)
  const aliasMatch = resolveKnownAlias(trimmed, cleanAscii, parenHint, indexed);
  if (aliasMatch) {
    return { status: 'MATCHED', employee: aliasMatch, matchType: 'EXACT_ASCII', confidence: 0.98 };
  }

  // Tier 1: EXACT_ACCENT (check raw accented first, then honorific-stripped)
  const exactRawMatches = indexed.filter((i) => i.fullAccented === rawAccented).map((i) => i.emp);
  if (exactRawMatches.length > 0) {
    return resolveWithTeamDisambiguation(trimmed, exactRawMatches, 'EXACT_ACCENT', 1, opts.senderTeamName, parenHint);
  }
  if (cleanAccented !== rawAccented) {
    const exactStrippedMatches = indexed.filter((i) => i.fullAccented === cleanAccented).map((i) => i.emp);
    if (exactStrippedMatches.length > 0) {
      return resolveWithTeamDisambiguation(
        trimmed,
        exactStrippedMatches,
        'EXACT_ACCENT',
        0.99,
        opts.senderTeamName,
        parenHint,
      );
    }
  }

  const queryDiacritics = hasDiacritics(stripped);
  const qAccentedTokens = cleanAccented.split(' ').filter(Boolean);
  const qAsciiTokens = cleanAscii.split(' ').filter(Boolean);

  // Tier 2: EXACT_ASCII (check raw first so names starting with Anh/Ba match verbatim)
  const rawAscii = normAscii(cleanQuery);
  const exactAsciiRaw = indexed.filter((i) => i.fullAscii === rawAscii);
  const exactAsciiIndexed =
    exactAsciiRaw.length > 0
      ? exactAsciiRaw
      : rawAscii !== cleanAscii
        ? indexed.filter((i) => i.fullAscii === cleanAscii)
        : [];
  if (exactAsciiIndexed.length > 0) {
    let candidates = exactAsciiIndexed;
    const compareTokens = exactAsciiRaw.length > 0 ? rawAccented.split(' ').filter(Boolean) : qAccentedTokens;
    const hasDiacriticsForCompare = exactAsciiRaw.length > 0 ? hasDiacritics(trimmed) : queryDiacritics;
    if (hasDiacriticsForCompare && candidates.length > 1) {
      const scored = candidates.map((item) => {
        let accentMatches = 0;
        for (let idx = 0; idx < compareTokens.length; idx += 1) {
          if (item.accentTokens[idx] === compareTokens[idx]) accentMatches += 1;
        }
        return { item, accentMatches };
      });
      const maxAccent = Math.max(...scored.map((s) => s.accentMatches));
      if (maxAccent > 0) {
        candidates = scored.filter((s) => s.accentMatches === maxAccent).map((s) => s.item);
      }
    }
    return resolveWithTeamDisambiguation(
      trimmed,
      candidates.map((c) => c.emp),
      'EXACT_ASCII',
      0.96,
      opts.senderTeamName,
      parenHint,
    );
  }

  // Tier 3: SUBSET (2+ tokens, ordered subsequence, ends at given name or "given + A/B")
  if (qAsciiTokens.length >= 2) {
    const queryLastAscii = qAsciiTokens[qAsciiTokens.length - 1]!;
    const subsetMatches: Array<{ item: IndexedEmployee; matchedIndices: number[] }> = [];

    for (const item of indexed) {
      if (!matchesGivenNameEnd(queryLastAscii, item.asciiTokens)) continue;
      const sub = isOrderedSubsequence(qAsciiTokens, item.asciiTokens);
      if (!sub.matched) continue;
      // Ensure the final matched index is actually the given name position (last or second-to-last before A/B)
      const lastMatchedIdx = sub.matchedIndices[sub.matchedIndices.length - 1]!;
      const lastTargetIdx = item.asciiTokens.length - 1;
      const validEnd =
        lastMatchedIdx === lastTargetIdx ||
        (item.asciiTokens.length >= 2 &&
          SINGLE_LETTER_SUFFIX_RE.test(item.asciiTokens[lastTargetIdx]!) &&
          lastMatchedIdx === lastTargetIdx - 1);
      if (!validEnd) continue;
      subsetMatches.push({ item, matchedIndices: sub.matchedIndices });
    }

    if (subsetMatches.length > 0) {
      let filtered = subsetMatches;
      if (queryDiacritics) {
        const accentScored = subsetMatches.map((m) => {
          let exactTokenCount = 0;
          let accentedTokenMismatch = false;
          for (let qIdx = 0; qIdx < qAccentedTokens.length; qIdx += 1) {
            const qt = qAccentedTokens[qIdx]!;
            const targetIdx = m.matchedIndices[qIdx]!;
            const tt = m.item.accentTokens[targetIdx];
            if (qt === tt) {
              exactTokenCount += 1;
            } else if (hasDiacritics(qt)) {
              accentedTokenMismatch = true;
            }
          }
          return { m, exactTokenCount, accentedTokenMismatch };
        });

        const cleanAccentMatches = accentScored.filter((s) => !s.accentedTokenMismatch);
        if (cleanAccentMatches.length > 0) {
          filtered = cleanAccentMatches.map((s) => s.m);
        } else {
          const maxExact = Math.max(...accentScored.map((s) => s.exactTokenCount));
          if (maxExact > 0) {
            filtered = accentScored.filter((s) => s.exactTokenCount === maxExact).map((s) => s.m);
          }
        }
      }

      return resolveWithTeamDisambiguation(
        trimmed,
        filtered.map((f) => f.item.emp),
        'SUBSET',
        0.92,
        opts.senderTeamName,
        parenHint,
      );
    }
  }

  // Tier 4: GIVEN_NAME_TEAM (single token matching given name)
  if (qAsciiTokens.length === 1) {
    const targetSingle = qAsciiTokens[0]!;
    const singleAccented = qAccentedTokens[0]!;
    const matchedSingle: Array<{ item: IndexedEmployee; accentedMatch: boolean }> = [];

    for (const item of indexed) {
      if (!matchesGivenNameEnd(targetSingle, item.asciiTokens)) continue;
      const lastIdx = item.accentTokens.length - 1;
      const accentedMatch =
        item.accentTokens[lastIdx] === singleAccented ||
        (item.accentTokens.length >= 2 &&
          SINGLE_LETTER_SUFFIX_RE.test(item.asciiTokens[lastIdx]!) &&
          item.accentTokens[lastIdx - 1] === singleAccented);
      matchedSingle.push({ item, accentedMatch });
    }

    if (matchedSingle.length > 0) {
      let candidates = matchedSingle;
      if (queryDiacritics) {
        const accentExact = matchedSingle.filter((c) => c.accentedMatch);
        if (accentExact.length > 0) {
          candidates = accentExact;
        }
      }
      return resolveWithTeamDisambiguation(
        trimmed,
        candidates.map((c) => c.item.emp),
        'GIVEN_NAME_TEAM',
        0.88,
        opts.senderTeamName,
        parenHint,
      );
    }
  }

  // Tier 5: FUZZY (typos / minor missing characters)
  if (cleanAscii.length >= 3) {
    const fuzzyHits: Array<{ item: IndexedEmployee; score: number }> = [];
    const qLast = qAsciiTokens[qAsciiTokens.length - 1]!;
    const qHasSuffix = qAsciiTokens.length >= 2 && SINGLE_LETTER_SUFFIX_RE.test(qLast);
    const qGiven = qHasSuffix ? qAsciiTokens[qAsciiTokens.length - 2]! : qLast;

    for (const item of indexed) {
      let bestScore = 0;
      if (qAsciiTokens.length >= 2) {
        const allowedDist = cleanAscii.length >= 6 ? 2 : 1;
        const minSim = cleanAscii.length >= 6 ? 0.8 : 0.78;
        for (const variant of item.variantsMulti) {
          const vTokens = variant.split(' ');
          const vLast = vTokens[vTokens.length - 1]!;
          const vHasSuffix = vTokens.length >= 2 && SINGLE_LETTER_SUFFIX_RE.test(vLast);
          if (qHasSuffix && (!vHasSuffix || vLast !== qLast)) continue;
          const vGiven = vHasSuffix ? vTokens[vTokens.length - 2]! : vLast;

          // Guard: never fuzzy-match two distinct Vietnamese given names (e.g. "Nguyễn Văn Sang" != "Nguyễn Văn Tùng")
          const givenDist = damerauLevenshtein(qGiven, vGiven);
          const givenMaxLen = Math.max(qGiven.length, vGiven.length);
          const givenSim = givenMaxLen > 0 ? 1 - givenDist / givenMaxLen : 0;
          if (!(givenDist === 0 || (givenDist <= 1 && givenSim >= 0.78))) {
            continue;
          }

          const dist = damerauLevenshtein(cleanAscii, variant);
          const maxLen = Math.max(cleanAscii.length, variant.length);
          const sim = 1 - dist / maxLen;
          if (dist <= allowedDist && sim >= minSim && sim > bestScore) {
            bestScore = sim;
          }
        }
      } else if (cleanAscii.length >= 4) {
        for (const variant of item.variantsSingle) {
          const dist = damerauLevenshtein(cleanAscii, variant);
          const maxLen = Math.max(cleanAscii.length, variant.length);
          const sim = 1 - dist / maxLen;
          if (dist <= 1 && sim >= 0.78 && sim > bestScore) {
            bestScore = sim;
          }
        }
      }
      if (bestScore > 0) {
        fuzzyHits.push({ item, score: bestScore });
      }
    }

    if (fuzzyHits.length > 0) {
      fuzzyHits.sort((a, b) => b.score - a.score);
      const topScore = fuzzyHits[0]!.score;
      const closeHits = fuzzyHits.filter((h) => topScore - h.score < 0.12);

      if (closeHits.length === 1) {
        return {
          status: 'MATCHED',
          employee: closeHits[0]!.item.emp,
          matchType: 'FUZZY',
          confidence: Number(topScore.toFixed(3)),
        };
      }

      // If all close hits have essentially identical score (e.g. "thuyy" -> 3 "Thủy" in diff teams)
      const secondScore = closeHits[1]!.score;
      if (topScore - secondScore < 0.02) {
        const tiedTop = closeHits.filter((h) => topScore - h.score < 0.02).map((h) => h.item.emp);
        return resolveWithTeamDisambiguation(
          trimmed,
          tiedTop,
          'FUZZY',
          Number(topScore.toFixed(3)),
          opts.senderTeamName,
          parenHint,
        );
      }

      return buildAmbiguousResult(
        trimmed,
        closeHits.map((h) => h.item.emp),
      );
    }
  }

  // Tier 6: NOT_FOUND with top 3 suggestions (similarity >= 0.55)
  const suggestionScored: Array<{ emp: Employee; score: number }> = [];
  const qFirstAscii = qAsciiTokens[0]!;
  const qLastAscii = qAsciiTokens[qAsciiTokens.length - 1]!;
  for (const item of indexed) {
    let best = 0;
    const targets =
      qAsciiTokens.length >= 2
        ? [...item.variantsMulti]
        : [...item.variantsSingle, ...item.variantsMulti];
    for (const target of targets) {
      const dist = damerauLevenshtein(cleanAscii, target);
      const maxLen = Math.max(cleanAscii.length, target.length);
      if (maxLen === 0) continue;
      const sim = 1 - dist / maxLen;
      if (sim > best) best = sim;
    }
    // Prioritize same surname + exact given name (e.g. "Nguyễn Văn Sang" -> suggest "Nguyễn Minh Sang")
    if (
      qAsciiTokens.length >= 2 &&
      item.asciiTokens.length >= 2 &&
      item.asciiTokens[0] === qFirstAscii &&
      matchesGivenNameEnd(qLastAscii, item.asciiTokens)
    ) {
      best = Math.max(best, 0.9);
    }
    if (best >= 0.55) {
      suggestionScored.push({ emp: item.emp, score: best });
    }
  }
  suggestionScored.sort((a, b) => b.score - a.score);
  const suggestions = suggestionScored.slice(0, 3).map((s) => s.emp);
  return buildNotFoundResult(trimmed, suggestions);
}
