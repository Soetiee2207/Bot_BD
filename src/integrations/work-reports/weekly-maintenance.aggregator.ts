import { z } from 'zod';
import { newId } from '../../shared/ids.js';
import { stripVietnameseDiacritics } from '../../shared/text.js';
import type {
  MaintenanceWeekRange,
  ParsedWeeklyMaintenanceTemplate,
  WeeklyMaintenanceCatalogItem,
  WeeklyMaintenanceState,
  WeeklyMaintenanceUnmappedEntry,
} from './weekly-maintenance.excel.js';

export interface DailyEntryForWeeklyAggregation {
  reportDate: string; // YYYY-MM-DD
  teamKey: string;
  content: string;
  completionPct: string | null;
  adjustmentNote: string | null;
}

export interface AiAggregatorConfig {
  apiBaseUrl: string;
  apiKey: string | null;
  model: string;
  fallbackModels: string[];
  timeoutMs: number;
}

export interface WeeklyMaintenanceAggregationResult {
  mode: 'RULE_BASED' | 'AI_OPENROUTER';
  modelUsed: string | null;
  fallbackReason: string | null;
  state: WeeklyMaintenanceState;
}

function norm(text: string): string {
  return stripVietnameseDiacritics(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s/.,+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatDm(isoDate: string): string {
  const [, m, d] = isoDate.split('-');
  return `${d}/${m}`;
}

function parseCompletionNumber(pct: string | null): number | null {
  if (!pct) return null;
  const m = /(\d+(?:[.,]\d+)?)/.exec(pct);
  if (!m) return null;
  const val = Number(m[1]!.replace(',', '.'));
  return Number.isFinite(val) ? val : null;
}

/**
 * Returns true if the daily report entry indicates the work was skipped/postponed
 * (e.g. rain, heavy traffic, or completion < 20%), so it should only be logged in
 * the Ghi chú column rather than marked `X`.
 */
export function shouldSkipXMark(content: string, completionPct: string | null): boolean {
  const pctNum = parseCompletionNumber(completionPct);
  if (pctNum !== null && pctNum < 20) return true;
  const n = norm(content);
  return /(?:^|\s)(?:khong cat|khong phun|khong tuoi|chua lam|chua tuoi|chua bu|chua tich|hoan do mua|nghi do mua|moi dat \d)/.test(
    n,
  );
}

interface KeywordRule {
  taskNameIncludes: string[];
  sectionIncludes?: string;
  patterns: RegExp[];
}

const ROUTINE_KEYWORD_RULES: readonly KeywordRule[] = [
  // Green
  { taskNameIncludes: ['cat green'], sectionIncludes: 'green', patterns: [/\bcat green\b/] },
  {
    taskNameIncludes: ['gat suong green', 've sinh be mat green'],
    sectionIncludes: 'green',
    patterns: [/\bgat suong\b/, /\bve sinh (?:tren |be mat )?green\b/],
  },
  { taskNameIncludes: ['kiem tra do am'], sectionIncludes: 'green', patterns: [/\bdo am\b/] },
  {
    taskNameIncludes: ['tuoi diem kho cuc bo green'],
    sectionIncludes: 'green',
    patterns: [/\btuoi (?:day )?diem kho.*green\b/, /\bdiem kho.*green\b/],
  },
  { taskNameIncludes: ['tuoi green'], sectionIncludes: 'green', patterns: [/\btuoi green\b/] },
  { taskNameIncludes: ['xam', 'xoa cat green'], sectionIncludes: 'green', patterns: [/\bxam\b.*green|\bxoa cat\b.*green|\bxam diem reu\b/] },
  {
    taskNameIncludes: ['phun phan green'],
    sectionIncludes: 'green',
    patterns: [/\bphun phan\b.*green|\bcanzinc\b|\brootnew\b|\bphan.*green\b/],
  },
  {
    taskNameIncludes: ['xit nam benh green'],
    sectionIncludes: 'green',
    patterns: [/\b(?:xit|phun) (?:thuoc )?nam\b.*green|\bheritage\b|\bridomil\b.*green|\banvil\b.*green/],
  },
  {
    taskNameIncludes: ['xu ly giun', 'con trung'],
    sectionIncludes: 'green',
    patterns: [/\bbat de\b|\bgiun\b.*green|\bsec sai gon\b.*green|\bcon trung\b.*green/],
  },
  { taskNameIncludes: ['nho co dai green'], sectionIncludes: 'green', patterns: [/\bnho co(?: dai)?\b.*green/] },
  { taskNameIncludes: ['gat mun giun'], sectionIncludes: 'green', patterns: [/\bgat mun giun\b/] },

  // Cổ Green
  { taskNameIncludes: ['cat vong collar'], sectionIncludes: 'co green', patterns: [/\bcollar\b|\bco green\b/] },
  { taskNameIncludes: ['xen vien green'], sectionIncludes: 'co green', patterns: [/\bxen vien green\b/] },

  // Tee
  { taskNameIncludes: ['cat tee'], sectionIncludes: 'tee', patterns: [/\bcat tee\b/] },
  { taskNameIncludes: ['tuoi tee'], sectionIncludes: 'tee', patterns: [/\btuoi (?:day )?(?:diem kho )?tee\b/] },
  { taskNameIncludes: ['xit phan tee'], sectionIncludes: 'tee', patterns: [/\bphun phan\b.*tee|\bxit phan\b.*tee/] },
  { taskNameIncludes: ['xit nam benh tee'], sectionIncludes: 'tee', patterns: [/\b(?:phun|xit) (?:thuoc )?nam\b.*tee|\bridomil\b.*tee/] },

  // Fairway
  { taskNameIncludes: ['cat fairway'], sectionIncludes: 'fairway', patterns: [/\bcat (?:fairway|fw)\b/] },
  { taskNameIncludes: ['lu fairway'], sectionIncludes: 'fairway', patterns: [/\blu (?:to duong )?(?:fairway|fw)\b/] },
  {
    taskNameIncludes: ['tuoi fairway'],
    sectionIncludes: 'fairway',
    patterns: [/(?<!van\s)\btuoi (?:day )?(?:diem kho )?(?:fairway|fw)\b/],
  },

  // Rough / Đồi
  { taskNameIncludes: ['cat semi rough'], sectionIncludes: 'rough', patterns: [/\bsemi rough\b|\bcat vien rough\b/] },
  { taskNameIncludes: ['cat rough'], sectionIncludes: 'rough', patterns: [/\bcat rough\b/] },
  { taskNameIncludes: ['cat doi'], sectionIncludes: 'rough', patterns: [/\bcat doi\b/] },
  { taskNameIncludes: ['tuoi rough'], sectionIncludes: 'rough', patterns: [/\btuoi (?:rough|doi)\b/] },
  { taskNameIncludes: ['xit co dai rough'], sectionIncludes: 'rough', patterns: [/\b(?:xit|phun) co dai\b.*(?:rough|doi)|\bquinclorac\b/] },

  // Bunker
  { taskNameIncludes: ['thoi ve sinh bunker'], sectionIncludes: 'bunker', patterns: [/\b(?:thoi )?ve sinh bunker\b/] },
  { taskNameIncludes: ['cao cat long bunker'], sectionIncludes: 'bunker', patterns: [/\bcao (?:cat )?long bunker\b/] },
  { taskNameIncludes: ['cao mep bunker'], sectionIncludes: 'bunker', patterns: [/\bcao mep bunker\b/] },
  { taskNameIncludes: ['lam dep bunker', 'nho co mep bunker'], sectionIncludes: 'bunker', patterns: [/\blam(?: dep)? mep bunker\b|\bnho co mep bunker\b/] },
  { taskNameIncludes: ['sua bunker', 'bu cat trang bunker'], sectionIncludes: 'bunker', patterns: [/\bbu cat\b.*bunker|\bbu bunker\b|\bsua bunker\b/] },
  { taskNameIncludes: ['tuoi mep bunker'], sectionIncludes: 'bunker', patterns: [/\btuoi (?:day )?(?:mep |diem va co )?bunker\b/] },

  // Cảnh quan
  { taskNameIncludes: ['don dao cay'], sectionIncludes: 'canh quan', patterns: [/\bdon dao cay\b|\bdanh bau\b|\bchuyen bau cay\b/] },
  { taskNameIncludes: ['trong dam mang mau'], sectionIncludes: 'canh quan', patterns: [/\btrong (?:dam |hoa |dau tay|mang mau)/] },
  { taskNameIncludes: ['thu don rac'], sectionIncludes: 'canh quan', patterns: [/\b(?:thu )?don rac\b/] },
  { taskNameIncludes: ['tuoi bon hoa'], sectionIncludes: 'canh quan', patterns: [/\btuoi (?:bon )?hoa\b|\btuoi mang mau\b/] },
  { taskNameIncludes: ['lam co', 'cong chinh'], sectionIncludes: 'canh quan', patterns: [/\blam co.*(?:cong chinh|clb)\b/] },
  { taskNameIncludes: ['lam co mang mau'], sectionIncludes: 'canh quan', patterns: [/\blam co (?:bon )?hoa\b|\bcat tia la vang\b|\blam co mang mau\b/] },
  { taskNameIncludes: ['cat cay kho'], sectionIncludes: 'canh quan', patterns: [/\bcat cay kho\b|\bdao goc thong\b/] },
  { taskNameIncludes: ['thoi ve sinh duong golf'], sectionIncludes: 'canh quan', patterns: [/\bthoi ve sinh(?: tren san| duong golf)?\b/] },
  { taskNameIncludes: ['bu cat chum'], sectionIncludes: 'canh quan', patterns: [/\b(?:bu|do) cat chum\b|\bve sinh chum cat\b/] },
  { taskNameIncludes: ['cat co chan van'], sectionIncludes: 'canh quan', patterns: [/\bcat co (?:bc35 )?(?:chan van|chan cot dien)\b/] },
  { taskNameIncludes: ['bon phan hoa'], sectionIncludes: 'canh quan', patterns: [/\bbon phan\b.*(?:hoa|chuoi ngoc|xac phao|huyet du|15-15-15)/] },
  { taskNameIncludes: ['phun thuoc sau hoa'], sectionIncludes: 'canh quan', patterns: [/\bphun (?:thuoc )?sau\b.*(?:hoa|hong loc|cay)|\bsec sai gon\b.*(?:cong chinh|cay|hoa)/] },
  { taskNameIncludes: ['xen co doc mep duong cong chinh'], sectionIncludes: 'canh quan', patterns: [/\b(?:xen|cat) co.*cong chinh\b/] },
  { taskNameIncludes: ['xen co doc duong cart path'], sectionIncludes: 'canh quan', patterns: [/\b(?:xen|cat) (?:co )?(?:doc duong |mep duong|cart path)\b/] },

  // Vườn ươm
  { taskNameIncludes: ['phun phan vuon uom'], sectionIncludes: 'vuon uom co', patterns: [/\bphun phan\b.*(?:vuon uom|green uom)/] },
  { taskNameIncludes: ['phun xit co dai vuon uom'], sectionIncludes: 'vuon uom co', patterns: [/\b(?:phun|xit) co dai\b.*vuon uom/] },
  { taskNameIncludes: ['cat co vuon uom'], sectionIncludes: 'vuon uom co', patterns: [/\bcat co vuon uom\b/] },
  { taskNameIncludes: ['nho co dai'], sectionIncludes: 'vuon uom co', patterns: [/\bnho co\b.*vuon uom/] },
  { taskNameIncludes: ['bu cat goc cay'], sectionIncludes: 'vuon uom cay', patterns: [/\bbu cat.*vuon (?:cay )?uom\b/] },
];

function findMatchingRoutineItem(
  content: string,
  catalog: ParsedWeeklyMaintenanceTemplate,
): WeeklyMaintenanceCatalogItem | null {
  const n = norm(content);
  for (const rule of ROUTINE_KEYWORD_RULES) {
    if (!rule.patterns.some((re) => re.test(n))) continue;
    const found = catalog.routineItems.find((item) => {
      const itemTask = norm(item.taskName);
      const itemSec = norm(item.sectionName);
      if (rule.sectionIncludes && !itemSec.includes(rule.sectionIncludes)) return false;
      return rule.taskNameIncludes.some((kw) => itemTask.includes(kw));
    });
    if (found) return found;
  }
  return null;
}

/**
 * Pure attendance/leave lines that occasionally appear inside daily team work reports
 * (e.g. "Nghỉ phép 0,5 sáng", "Nghỉ tuần") — not maintenance work items.
 */
export function isNonWorkEntry(content: string): boolean {
  const n = norm(content);
  if (!n) return true;
  return /^(?:nghi\s+(?:phep|tuan|bu|le|om|khong luong|viec rieng|che do|bh|thai san|ca ngay|sang|chieu|0[.,]5)|xin\s+nghi|off\b)/.test(
    n,
  );
}

/**
 * Deterministic offline Rule-based aggregator (Tier 1 & fallback when AI is unavailable).
 */
export function aggregateWeeklyMaintenanceRuleBased(
  entries: ReadonlyArray<DailyEntryForWeeklyAggregation>,
  catalog: ParsedWeeklyMaintenanceTemplate,
  weekRange: MaintenanceWeekRange,
): WeeklyMaintenanceAggregationResult {
  const dateToIdx = new Map(weekRange.days.map((d, i) => [d.date, i]));
  const routineMarks: WeeklyMaintenanceState['routineMarks'] = {};
  const fiveSMarks: WeeklyMaintenanceState['fiveSMarks'] = {};
  const noteMap = new Map<string, string[]>();
  const unmappedEntries: WeeklyMaintenanceUnmappedEntry[] = [];
  const machineIssues: WeeklyMaintenanceState['machineIssues'] = [];

  for (const item of catalog.routineItems) {
    routineMarks[item.rowId] = { days: [0, 0, 0, 0, 0, 0, 0], note: '' };
  }
  for (const item of catalog.fiveSItems) {
    // 5S daily hygiene tasks default to maintained every day except workshop wash (Sunday)
    const isWorkshopWash = norm(item.taskName).includes('rua xuong');
    fiveSMarks[item.rowId] = {
      days: isWorkshopWash ? [0, 0, 0, 1, 0, 0, 0] : [1, 1, 1, 1, 1, 1, 1],
      note: '',
      assignee: item.defaultAssignee,
    };
  }

  for (const entry of entries) {
    const dayIdx = dateToIdx.get(entry.reportDate);
    if (dayIdx === undefined) continue;
    if (isNonWorkEntry(entry.content)) continue;
    const dm = formatDm(entry.reportDate);
    const fullText = [entry.content, entry.adjustmentNote].filter(Boolean).join(' — ');

    // Detect machine issues automatically
    if (/(?:hong may|su co may|ac quy|kich binh|vo lop|dut day|hong bom)/i.test(norm(fullText))) {
      machineIssues.push({
        id: newId(),
        content: `${dm}: ${entry.content}`,
        note: entry.adjustmentNote ?? '',
      });
    }

    const matched = findMatchingRoutineItem(entry.content, catalog);
    if (!matched) {
      unmappedEntries.push({
        reportDate: entry.reportDate,
        teamKey: entry.teamKey,
        content: entry.content,
        completionPct: entry.completionPct,
        reason: 'Chưa khớp từ khóa tác nghiệp thường quy',
      });
      continue;
    }

    const target = routineMarks[matched.rowId]!;
    const skipX = shouldSkipXMark(fullText, entry.completionPct);
    if (!skipX) {
      target.days[dayIdx] = 1;
    }

    const list = noteMap.get(matched.rowId) ?? [];
    const pctSuffix =
      entry.completionPct && entry.completionPct.trim() !== '100%'
        ? ` (${entry.completionPct.trim()})`
        : '';
    const snippet = `${dm}: ${entry.content}${pctSuffix}`;
    if (!list.includes(snippet)) {
      list.push(snippet);
      noteMap.set(matched.rowId, list);
    }
  }

  for (const [rowId, snippets] of noteMap.entries()) {
    if (routineMarks[rowId]) {
      routineMarks[rowId]!.note = snippets.join('; ');
    }
  }

  return {
    mode: 'RULE_BASED',
    modelUsed: null,
    fallbackReason: null,
    state: {
      extraTasks: [],
      routineMarks,
      fiveSMarks,
      machineIssues,
      trainings: [],
      unmappedEntries,
    },
  };
}

const aiCompactResponseSchema = z.object({
  m: z.array(z.tuple([z.coerce.number().int().min(0), z.string()])).optional(),
  e: z.array(z.tuple([z.coerce.number().int().min(0), z.string().min(1)])).optional(),
  i: z.array(z.coerce.number().int().min(0)).optional(),
});

const aiResponseSchema = z.object({
  // Compact hybrid format (preferred — uses ~10x fewer output tokens)
  m: aiCompactResponseSchema.shape.m,
  e: aiCompactResponseSchema.shape.e,
  i: aiCompactResponseSchema.shape.i,
  // Legacy full format (kept for backwards compatibility)
  routineMarks: z
    .array(
      z.object({
        rowId: z.string(),
        days: z.array(z.union([z.literal(0), z.literal(1)])).length(7),
        note: z.string().optional().default(''),
      }),
    )
    .optional(),
  extraTasks: z
    .array(
      z.object({
        taskName: z.string().min(1),
        days: z.array(z.union([z.literal(0), z.literal(1)])).length(7),
        assignee: z.string().optional().default(''),
        note: z.string().optional().default(''),
      }),
    )
    .optional(),
  machineIssues: z
    .array(
      z.object({
        content: z.string().min(1),
        note: z.string().optional().default(''),
      }),
    )
    .optional(),
  unmappedIndices: z.array(z.coerce.number().int().min(0)).optional(),
});

function extractJsonObject(rawText: string): unknown {
  const trimmed = rawText.trim();
  // Strip optional markdown code fences (```json ... ```)
  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenceMatch ? fenceMatch[1]!.trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('AI response did not contain a valid JSON object');
  }
}

/**
 * Tier 2 Hybrid AI Aggregator via OpenRouter / OpenAI-compatible Chat Completions API.
 *
 * True Hybrid Pipeline (saves ~85-90% tokens & runs in ~4-10s even on 400+ weekly entries):
 * 1. Runs fast offline Rule-based aggregator first (~65-80% of entries mapped in <5ms, 0 tokens).
 * 2. Deduplicates ONLY the remaining unmapped entries and sends them to AI with a compact
 *    index-only JSON schema `{ m, e, i }` (~300 output tokens instead of ~5,000).
 * 3. Merges AI classifications cleanly into the Rule-based state, with automatic model fallback
 *    and a hard total wall-clock budget so the HTTP request never hangs.
 */
export async function aggregateWeeklyMaintenanceWithAi(
  entries: ReadonlyArray<DailyEntryForWeeklyAggregation>,
  catalog: ParsedWeeklyMaintenanceTemplate,
  weekRange: MaintenanceWeekRange,
  aiConfig: AiAggregatorConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<WeeklyMaintenanceAggregationResult> {
  const baseResult = aggregateWeeklyMaintenanceRuleBased(entries, catalog, weekRange);

  if (!aiConfig.apiKey || entries.length === 0) {
    return {
      ...baseResult,
      fallbackReason: !aiConfig.apiKey
        ? 'Chưa cấu hình AI_API_KEY (đang chạy chế độ từ khóa offline).'
        : null,
    };
  }

  const dateToIdx = new Map<string, number>();
  weekRange.days.forEach((d, idx) => dateToIdx.set(d.date, idx));

  // Deduplicate ONLY unmapped entries by (reportDate, normalized content)
  interface DedupedUnmapped {
    reportDate: string;
    dayIdx: number;
    teamKey: string;
    content: string;
    completionPct: string | null;
    normKey: string;
  }
  const deduped: DedupedUnmapped[] = [];
  const seenKeys = new Set<string>();
  for (const u of baseResult.state.unmappedEntries) {
    const dayIdx = dateToIdx.get(u.reportDate);
    if (dayIdx === undefined) continue;
    const normKey = `${u.reportDate}|${norm(u.content)}`;
    if (seenKeys.has(normKey)) continue;
    seenKeys.add(normKey);
    deduped.push({
      reportDate: u.reportDate,
      dayIdx,
      teamKey: u.teamKey,
      content: u.content,
      completionPct: u.completionPct,
      normKey,
    });
  }

  // If rule-based already mapped 100% of entries, no AI call is even needed!
  if (deduped.length === 0) {
    return {
      ...baseResult,
      mode: 'RULE_BASED',
      fallbackReason: null,
    };
  }

  const modelsToTry = [aiConfig.model, ...aiConfig.fallbackModels].filter(
    (m, idx, arr) => m.length > 0 && arr.indexOf(m) === idx,
  );
  const validRoutineIds = new Set(catalog.routineItems.map((i) => i.rowId));

  // Compact catalog: "routine:15|Green|Cắt green 3.5mm"
  const catalogLines = catalog.routineItems
    .map((i) => `${i.rowId}|${i.sectionName}|${i.taskName}`)
    .join('\n');

  // Cap at 120 unique unmapped items per call to guarantee fast response & low token usage
  const batchForAi = deduped.slice(0, 120);
  const entryLines = batchForAi
    .map(
      (e, idx) =>
        `${idx}|${formatDm(e.reportDate)}|${e.content}${e.completionPct && e.completionPct !== '100%' ? ` (${e.completionPct})` : ''}`,
    )
    .join('\n');

  const systemPrompt = [
    'Bạn là bộ phân loại nhanh Báo cáo Bảo dưỡng Sân Golf Đầm Vạc.',
    'Chỉ phân loại các dòng công việc chưa khớp từ khóa dưới đây vào 3 nhóm:',
    '- "m": mảng [idx, rowId] nếu dòng idx khớp một mục trong DANH MỤC (chỉ dùng đúng rowId có trong danh mục).',
    '- "e": mảng [idx, "Tên việc ngoài ngắn gọn"] nếu là việc cải tạo/sửa chữa/đột xuất ngoài danh mục thường quy (gộp chung tên ngắn gọn nếu cùng 1 việc nhiều ngày, vd "Làm đường xương cá hố 8").',
    '- "i": mảng idx nếu là sự cố/hỏng hóc máy móc.',
    'Quy tắc: Heritage/Ridomil/Anvil -> thuốc nấm; CanzinC/Rootnew/15-15-15 -> phân bón; Quinclorac -> cỏ dại; Séc Sài Gòn -> sâu/dế/côn trùng. Dòng vô nghĩa/nghỉ phép thì bỏ qua.',
    'Trả về DUY NHẤT 1 JSON gọn (không giải thích): {"m":[[0,"routine:51"]],"e":[[1,"Làm xương cá hố 8"]],"i":[2]}',
  ].join('\n');

  const userPrompt = [
    '=== DANH MỤC (rowId|nhóm|tên) ===',
    catalogLines,
    '',
    '=== CÁC DÒNG CẦN PHÂN LOẠI (idx|ngày|nội dung) ===',
    entryLines,
  ].join('\n');

  const errors: string[] = [];
  const endpoint = `${aiConfig.apiBaseUrl.replace(/\/+$/, '')}/chat/completions`;
  const perModelTimeoutMs = Math.min(aiConfig.timeoutMs, 25000);
  const totalBudgetDeadline = Date.now() + 55000;

  for (const model of modelsToTry) {
    const remainingMs = totalBudgetDeadline - Date.now();
    if (remainingMs < 4000) {
      errors.push('Hết quỹ thời gian chờ AI (55s)');
      break;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(perModelTimeoutMs, remainingMs));
    try {
      const requestBody: Record<string, unknown> = {
        model,
        temperature: 0.1,
        max_tokens: 2048,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      };
      // Nemotron / reasoning-capable free models on OpenRouter can think for >60s by default;
      // disabling reasoning for Nemotron keeps JSON extraction fast (~2-6s) and accurate.
      if (/nemotron/i.test(model)) {
        requestBody.reasoning = { enabled: false };
      }

      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${aiConfig.apiKey}`,
          'HTTP-Referer': 'https://heronlakegolf.vn',
          'X-Title': 'Bot_BaoDuong Weekly Maintenance Report',
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        errors.push(`${model}: HTTP ${res.status} ${errBody.slice(0, 120)}`);
        continue;
      }

      const json = (await res.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      const content = json.choices?.[0]?.message?.content;
      if (!content || typeof content !== 'string') {
        errors.push(`${model}: empty message content`);
        continue;
      }

      const rawObj = extractJsonObject(content);
      const parsed = aiResponseSchema.parse(rawObj);

      // Legacy full response format (e.g. unit test mocks)
      if (
        parsed.routineMarks !== undefined &&
        parsed.m === undefined &&
        parsed.e === undefined &&
        parsed.i === undefined
      ) {
        const routineMarks: WeeklyMaintenanceState['routineMarks'] = {};
        for (const item of catalog.routineItems) {
          routineMarks[item.rowId] = { days: [0, 0, 0, 0, 0, 0, 0], note: '' };
        }
        for (const rm of parsed.routineMarks) {
          if (!validRoutineIds.has(rm.rowId)) continue;
          routineMarks[rm.rowId] = {
            days: rm.days,
            note: rm.note.trim(),
          };
        }

        const unmappedEntries: WeeklyMaintenanceUnmappedEntry[] = [];
        for (const idx of parsed.unmappedIndices ?? []) {
          const e = entries[idx];
          if (!e) continue;
          unmappedEntries.push({
            reportDate: e.reportDate,
            teamKey: e.teamKey,
            content: e.content,
            completionPct: e.completionPct,
            reason: 'AI đánh dấu chưa rõ nhóm tác nghiệp',
          });
        }

        return {
          mode: 'AI_OPENROUTER',
          modelUsed: model,
          fallbackReason: null,
          state: {
            extraTasks: (parsed.extraTasks ?? []).map((t) => ({
              id: newId(),
              taskName: t.taskName.trim(),
              days: t.days,
              assignee: t.assignee.trim(),
              note: t.note.trim(),
            })),
            routineMarks,
            fiveSMarks: baseResult.state.fiveSMarks,
            machineIssues: (parsed.machineIssues ?? []).map((m) => ({
              id: newId(),
              content: m.content.trim(),
              note: m.note.trim(),
            })),
            trainings: [],
            unmappedEntries,
          },
        };
      }

      // Compact hybrid merge into baseResult.state
      const routineMarks: WeeklyMaintenanceState['routineMarks'] = {};
      for (const [rowId, mark] of Object.entries(baseResult.state.routineMarks)) {
        routineMarks[rowId] = {
          days: [...mark.days] as WeeklyMaintenanceState['routineMarks'][string]['days'],
          note: mark.note,
        };
      }

      const classifiedNormKeys = new Set<string>();

      // 1. Merge AI routine matches ("m")
      for (const [idx, rowId] of parsed.m ?? []) {
        const item = batchForAi[idx];
        if (!item || !validRoutineIds.has(rowId)) continue;
        classifiedNormKeys.add(item.normKey);
        const target = routineMarks[rowId]!;
        if (!shouldSkipXMark(item.content, item.completionPct)) {
          target.days[item.dayIdx] = 1;
        }
        const dm = formatDm(item.reportDate);
        const snippet = `${dm}: ${item.content}`;
        if (!target.note.includes(snippet)) {
          target.note = target.note ? `${target.note}; ${snippet}` : snippet;
        }
      }

      // 2. Merge AI extra tasks ("e"), grouping by normalized task name across days
      const extraMap = new Map<
        string,
        { taskName: string; days: WeeklyMaintenanceState['routineMarks'][string]['days']; notes: string[] }
      >();
      for (const [idx, taskNameRaw] of parsed.e ?? []) {
        const item = batchForAi[idx];
        const taskName = taskNameRaw.trim();
        if (!item || !taskName) continue;
        classifiedNormKeys.add(item.normKey);
        const key = norm(taskName);
        let group = extraMap.get(key);
        if (!group) {
          group = { taskName, days: [0, 0, 0, 0, 0, 0, 0], notes: [] };
          extraMap.set(key, group);
        }
        if (!shouldSkipXMark(item.content, item.completionPct)) {
          group.days[item.dayIdx] = 1;
        }
        const snippet = `${formatDm(item.reportDate)}: ${item.content}`;
        if (!group.notes.includes(snippet)) {
          group.notes.push(snippet);
        }
      }

      // 3. Merge AI machine issues ("i")
      const machineIssues = [...baseResult.state.machineIssues];
      const existingIssueKeys = new Set(machineIssues.map((m) => norm(m.content)));
      for (const idx of parsed.i ?? []) {
        const item = batchForAi[idx];
        if (!item) continue;
        classifiedNormKeys.add(item.normKey);
        const label = `${formatDm(item.reportDate)}: ${item.content}`;
        if (!existingIssueKeys.has(norm(label))) {
          existingIssueKeys.add(norm(label));
          machineIssues.push({
            id: newId(),
            content: label,
            note: '',
          });
        }
      }

      // Remaining unmapped entries (deduplicated)
      const remainingUnmapped: WeeklyMaintenanceUnmappedEntry[] = [];
      for (let idx = 0; idx < deduped.length; idx++) {
        const item = deduped[idx]!;
        if (classifiedNormKeys.has(item.normKey)) continue;
        const exceededBatch = idx >= batchForAi.length;
        remainingUnmapped.push({
          reportDate: item.reportDate,
          teamKey: item.teamKey,
          content: item.content,
          completionPct: item.completionPct,
          reason: exceededBatch
            ? `Vượt giới hạn batch AI (${batchForAi.length} mục/lần) — vui lòng gán hoặc thêm vào Mục A`
            : 'Chưa rõ nhóm tác nghiệp (có thể tự chọn hoặc thêm vào việc ngoài)',
        });
      }

      return {
        mode: 'AI_OPENROUTER',
        modelUsed: model,
        fallbackReason: null,
        state: {
          extraTasks: Array.from(extraMap.values()).map((g) => ({
            id: newId(),
            taskName: g.taskName,
            days: g.days,
            assignee: '',
            note: g.notes.join('; '),
          })),
          routineMarks,
          fiveSMarks: baseResult.state.fiveSMarks,
          machineIssues,
          trainings: [],
          unmappedEntries: remainingUnmapped,
        },
      };
    } catch (err) {
      errors.push(`${model}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  // All AI models failed -> seamless fallback to offline Rule-based aggregator
  return {
    ...baseResult,
    fallbackReason: `AI không khả dụng (${errors.join(' | ')}). Đã tự động chuyển sang tổng hợp theo từ khóa.`,
  };
}
