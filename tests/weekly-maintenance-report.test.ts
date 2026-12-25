import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import {
  aggregateWeeklyMaintenanceRuleBased,
  aggregateWeeklyMaintenanceWithAi,
  isNonWorkEntry,
  shouldSkipXMark,
} from '../src/integrations/work-reports/weekly-maintenance.aggregator.js';
import {
  buildWeeklyMaintenanceExcelCopy,
  createDefaultWeeklyMaintenanceCatalog,
  parseWeeklyMaintenanceTemplate,
  resolveMaintenanceWeekRange,
} from '../src/integrations/work-reports/weekly-maintenance.excel.js';
import { SYSTEM_ACTOR } from '../src/services/audit.service.js';
import { fixedClock } from '../src/shared/clock.js';
import { assertValidXlsxBuffer } from '../src/shared/excel.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Weekly Maintenance Report (T5 -> T4) & Optional Leave Reasons', () => {
  it('resolves T5 -> T4 maintenance week accurately across weekdays and year boundaries', () => {
    const w50 = resolveMaintenanceWeekRange('2026-12-13'); // Sunday inside 10/12..16/12
    expect(w50.startDate).toBe('2026-12-10'); // Thursday
    expect(w50.endDate).toBe('2026-12-16'); // Wednesday
    expect(w50.weekNumber).toBe(50);
    expect(w50.days.map((d) => d.weekdayLabel)).toEqual(['T5', 'T6', 'T7', 'CN', 'T2', 'T3', 'T4']);
    expect(w50.sheetName).toBe('Tuần 50 (10.12 - 16.12)');

    const thuStart = resolveMaintenanceWeekRange('2026-12-10');
    expect(thuStart.startDate).toBe('2026-12-10');
    expect(thuStart.endDate).toBe('2026-12-16');

    const crossYear = resolveMaintenanceWeekRange('2027-01-03');
    expect(crossYear.startDate).toBe('2026-12-31'); // Thursday
    expect(crossYear.endDate).toBe('2027-01-06'); // Wednesday
  });

  it('aggregates daily work report entries with Rule-based matcher and skips X when < 20% or rain', () => {
    expect(shouldSkipXMark('Không cắt green ngày 16/12 do mưa', '100%')).toBe(true);
    expect(shouldSkipXMark('Bù cát hố 1-4', '8%')).toBe(true);
    expect(shouldSkipXMark('Cắt green 18 hố', '100%')).toBe(false);

    const catalog = createDefaultWeeklyMaintenanceCatalog();
    const week = resolveMaintenanceWeekRange('2026-12-10');
    const res = aggregateWeeklyMaintenanceRuleBased(
      [
        {
          reportDate: '2026-12-10',
          teamKey: 'TO_MAY',
          content: 'Cắt green 18 hố, 4 green tập',
          completionPct: '100%',
          adjustmentNote: null,
        },
        {
          reportDate: '2026-12-16',
          teamKey: 'TO_MAY',
          content: 'Không cắt green do mưa',
          completionPct: '0%',
          adjustmentNote: null,
        },
        {
          reportDate: '2026-12-12',
          teamKey: 'TO_BVTV',
          content: 'Heritage 50WG 2 lít pha 600 lít nước (18 hố, 4 green tập)',
          completionPct: '100%',
          adjustmentNote: null,
        },
        {
          reportDate: '2026-12-14',
          teamKey: 'TO_CANH_QUAN',
          content: 'Sửa van tưới fw 14 và cải tạo tee hố 14',
          completionPct: '100%',
          adjustmentNote: null,
        },
      ],
      catalog,
      week,
    );

    expect(res.mode).toBe('RULE_BASED');
    const cutGreen = catalog.routineItems.find((i) => i.taskName.includes('Cắt green'))!;
    expect(res.state.routineMarks[cutGreen.rowId]?.days).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect(res.state.routineMarks[cutGreen.rowId]?.note).toContain('16/12: Không cắt green do mưa');

    const sprayFungus = catalog.routineItems.find((i) => i.taskName.includes('Xịt nấm bệnh Green'))!;
    expect(res.state.routineMarks[sprayFungus.rowId]?.days).toEqual([0, 0, 1, 0, 0, 0, 0]);

    // Unmapped extra project entry surfaced for review
    expect(res.state.unmappedEntries).toHaveLength(1);
    expect(res.state.unmappedEntries[0]?.content).toContain('Sửa van tưới');
  });

  it('calls OpenRouter OpenAI-compatible API, parses fenced JSON, retries fallback model on 429, and falls back to Rule-based when all fail', async () => {
    const catalog = createDefaultWeeklyMaintenanceCatalog();
    const week = resolveMaintenanceWeekRange('2026-12-10');
    const cutGreen = catalog.routineItems.find((i) => i.taskName.includes('Cắt green'))!;
    const entries = [
      {
        reportDate: '2026-12-10',
        teamKey: 'TO_MAY',
        content: 'Cắt green 18 hố',
        completionPct: '100%',
        adjustmentNote: null,
      },
      {
        reportDate: '2026-12-11',
        teamKey: 'TO_CANH_QUAN',
        content: 'Tuốt lá đào ta cạnh kios hố 12',
        completionPct: '100%',
        adjustmentNote: null,
      },
    ];

    // 1. Primary model 429 -> fallback model succeeds with ```json fenced response
    const calledModels: string[] = [];
    const mockFetchRetry = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
      calledModels.push(body.model);
      if (calledModels.length === 1) {
        return new Response('rate limited', { status: 429 });
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  '```json\n' +
                  JSON.stringify({
                    routineMarks: [
                      { rowId: cutGreen.rowId, days: [1, 0, 0, 0, 0, 0, 0], note: '10/12: Cắt green 18 hố' },
                    ],
                    extraTasks: [
                      {
                        taskName: 'Tuốt lá đào ta hố 12',
                        days: [0, 1, 0, 0, 0, 0, 0],
                        assignee: 'Mrs. Chinh',
                        note: '11/12: cạnh kios hố 12',
                      },
                    ],
                    machineIssues: [],
                    unmappedIndices: [],
                  }) +
                  '\n```',
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const aiOk = await aggregateWeeklyMaintenanceWithAi(
      entries,
      catalog,
      week,
      {
        apiBaseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'sk-or-test-key',
        model: 'z-ai/glm-latest:free',
        fallbackModels: ['particle-ai/particle-1:free'],
        timeoutMs: 10000,
      },
      mockFetchRetry,
    );
    expect(calledModels).toEqual(['z-ai/glm-latest:free', 'particle-ai/particle-1:free']);
    expect(aiOk.mode).toBe('AI_OPENROUTER');
    expect(aiOk.modelUsed).toBe('particle-ai/particle-1:free');
    expect(aiOk.state.routineMarks[cutGreen.rowId]?.days).toEqual([1, 0, 0, 0, 0, 0, 0]);
    expect(aiOk.state.extraTasks).toHaveLength(1);
    expect(aiOk.state.extraTasks[0]?.taskName).toBe('Tuốt lá đào ta hố 12');

    // 2. All AI models fail -> seamless fallback to Rule-based
    const mockFetchFail = (async () => new Response('service unavailable', { status: 503 })) as typeof fetch;
    const aiFallback = await aggregateWeeklyMaintenanceWithAi(
      entries,
      catalog,
      week,
      {
        apiBaseUrl: 'https://openrouter.ai/api/v1',
        apiKey: 'sk-or-test-key',
        model: 'z-ai/glm-latest:free',
        fallbackModels: [],
        timeoutMs: 10000,
      },
      mockFetchFail,
    );
    expect(aiFallback.mode).toBe('RULE_BASED');
    expect(aiFallback.fallbackReason).toContain('HTTP 503');
    expect(aiFallback.state.routineMarks[cutGreen.rowId]?.days).toEqual([1, 0, 0, 0, 0, 0, 0]);
  });

  it('creates HOLIDAY / HOLIDAY_COMP / WEEKLY_COMP leave requests without reason via LeaveRequestService and runs full WeeklyMaintenanceService flow', async () => {
    const tmpRoot = makeTempDir('bot-wm-');
    const db = openDatabase(path.join(tmpRoot, 'test.db'));
    try {
      const mig = runMigrations(db);
      expect(mig.currentVersion).toBeGreaterThanOrEqual(27);

      const config = loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        DATABASE_PATH: path.join(tmpRoot, 'test.db'),
        ZALO_MODE: 'disabled',
        BACKUP_ENABLED: 'false',
        WEEKLY_MAINTENANCE_STORAGE_DIR: path.join(tmpRoot, 'wm'),
      });
      const clock = fixedClock('2026-12-16T08:00:00.000Z');
      const container = createContainer(db, config, clock);

      await container.services.employees.create(
        { employeeCode: '3001', fullName: 'Trần Thị Thơm', department: 'BD', position: 'Tổ Máy' },
        SYSTEM_ACTOR,
      );

      // Creating HOLIDAY, HOLIDAY_COMP, WEEKLY_COMP with reason: null MUST succeed
      for (const lt of ['HOLIDAY', 'HOLIDAY_COMP', 'WEEKLY_COMP'] as const) {
        const res = await container.services.leaveRequests.create(
          {
            employeeCode: '3001',
            leaveType: lt,
            session: 'FULL_DAY',
            startDate: lt === 'HOLIDAY' ? '2026-12-17' : lt === 'HOLIDAY_COMP' ? '2026-12-18' : '2026-12-19',
            endDate: lt === 'HOLIDAY' ? '2026-12-17' : lt === 'HOLIDAY_COMP' ? '2026-12-18' : '2026-12-19',
            reason: null,
            source: 'ADMIN',
          },
          SYSTEM_ACTOR,
        );
        expect(res.request.leaveType).toBe(lt);
        expect(res.request.reason).toBeNull();
      }

      // Seed a daily work report entry and generate weekly maintenance report
      await container.services.workReports.createEntry(
        {
          reportDate: '2026-12-10',
          teamKey: 'TO_MAY',
          entryType: 'DONE',
          content: 'Cắt green 18 hố',
          completionPct: '100%',
        },
        SYSTEM_ACTOR,
      );

      const generated = await container.services.weeklyMaintenance.generateWeek(
        { startDate: '2026-12-10', mode: 'RULE' },
        SYSTEM_ACTOR,
      );
      expect(generated.mode).toBe('RULE_BASED');
      expect(generated.view.dailyEntries).toHaveLength(1);

      const exported = await container.services.weeklyMaintenance.exportExcel({
        startDate: '2026-12-10',
      });
      expect(exported.fileName).toBe('BC_Tuan_50_10.12-16.12.xlsx');
      expect(exported.buffer.length).toBeGreaterThan(2000);
    } finally {
      db.close();
    }
  });

  it('parses and exports the real BC Tuần.xlsx template when present on disk', async () => {
    const realPath = 'C:\\Users\\HRL.IT02\\Downloads\\BC Tuần.xlsx';
    if (!fs.existsSync(realPath)) return;

    const buf = fs.readFileSync(realPath);
    const parsed = await parseWeeklyMaintenanceTemplate(buf);
    expect(parsed.routineItems.length).toBeGreaterThanOrEqual(100);
    expect(parsed.fiveSItems.length).toBe(5);

    const week = resolveMaintenanceWeekRange('2026-12-17');
    const cutGreen = parsed.routineItems.find((i) => i.taskName.includes('Cắt green'))!;
    const outBuf = await buildWeeklyMaintenanceExcelCopy({
      templateFilePath: realPath,
      parsedTemplate: parsed,
      weekRange: week,
      state: {
        extraTasks: [
          {
            id: 'e1',
            taskName: 'Cải tạo tee hố 15',
            days: [1, 1, 0, 0, 0, 0, 0],
            assignee: 'Mrs. Chinh',
            note: '17, 18/12: cải tạo tee 15',
          },
        ],
        routineMarks: {
          [cutGreen.rowId]: { days: [1, 1, 1, 0, 1, 1, 1], note: '20/12: không cắt do mưa' },
        },
        fiveSMarks: {},
        machineIssues: [{ id: 'm1', content: 'Máy cắt green #2 yếu ắc quy', note: '' }],
        trainings: [],
        unmappedEntries: [],
      },
    });

    const outWb = new ExcelJS.Workbook();
    await outWb.xlsx.load(outBuf as unknown as ExcelJS.Buffer);
    const ws = outWb.worksheets[0]!;
    expect(ws.name).toBe('Tuần 51 (17.12 - 23.12)');
    expect(ws.getCell(cutGreen.rowNumber, 3).value).toBe('X');
    expect((ws.getCell(cutGreen.rowNumber, 3).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FF92D050');
    expect(ws.getCell(cutGreen.rowNumber, 6).value).toBe(0);
    const countFormula = ws.getCell(cutGreen.rowNumber, 10).value as ExcelJS.CellFormulaValue;
    expect(countFormula.formula).toBe(`COUNTIF(C${cutGreen.rowNumber}:I${cutGreen.rowNumber},"X")`);
    expect(countFormula.result).toBe(6);
  });

  it('enforces upload magic bytes, non-work filter, coerced AI indices, and concurrent generate lock', async () => {
    // 1. XLSX magic bytes guard
    expect(() => assertValidXlsxBuffer(Buffer.from('not-a-zip-file'))).toThrow(/\.xlsx/);
    expect(() => assertValidXlsxBuffer(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]))).not.toThrow();

    // 2. Non-work line filter
    expect(isNonWorkEntry('Nghỉ phép 0,5 sáng')).toBe(true);
    expect(isNonWorkEntry('Nghỉ tuần')).toBe(true);
    expect(isNonWorkEntry('Cắt green 18 hố')).toBe(false);

    // 3. String-coerced AI compact indices
    const catalog = createDefaultWeeklyMaintenanceCatalog();
    const week = resolveMaintenanceWeekRange('2026-12-10');
    const targetRoutine = catalog.routineItems[0]!;
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  m: [['0', targetRoutine.rowId]],
                  e: [['1', 'Làm xương cá hố 8']],
                  i: ['2'],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const res = await aggregateWeeklyMaintenanceWithAi(
      [
        { reportDate: '2026-12-10', teamKey: 'TO_MAY', content: 'Cắt đặc biệt khu A', completionPct: '100%', adjustmentNote: null },
        { reportDate: '2026-12-11', teamKey: 'TO_CO', content: 'Đào rãnh xương cá hố 8', completionPct: '100%', adjustmentNote: null },
        { reportDate: '2026-12-12', teamKey: 'TO_MAY', content: 'Xe điện số 5 chập điện', completionPct: '100%', adjustmentNote: null },
      ],
      catalog,
      week,
      { apiBaseUrl: 'https://openrouter.ai/api/v1', apiKey: 'test-key', model: 'test-model', fallbackModels: [], timeoutMs: 5000 },
      mockFetch,
    );
    expect(res.mode).toBe('AI_OPENROUTER');
    expect(res.state.routineMarks[targetRoutine.rowId]?.days[0]).toBe(1);
    expect(res.state.extraTasks).toHaveLength(1);
    expect(res.state.machineIssues).toHaveLength(1);

    // 4. Concurrency lock (409 Conflict)
    const tmpRoot = makeTempDir('wm-lock-');
    const db = openDatabase(path.join(tmpRoot, 'test.db'));
    try {
      runMigrations(db);
      const config = loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        DATABASE_PATH: path.join(tmpRoot, 'test.db'),
        ZALO_MODE: 'disabled',
        BACKUP_ENABLED: 'false',
        WEEKLY_MAINTENANCE_STORAGE_DIR: path.join(tmpRoot, 'wm'),
        AI_API_KEY: 'test-key',
      });
      const container = createContainer(db, config, fixedClock('2026-12-16T08:00:00.000Z'));
      await container.services.workReports.createEntry(
        { reportDate: '2026-12-10', teamKey: 'TO_MAY', entryType: 'DONE', content: 'Việc phát sinh lạ', completionPct: '100%' },
        SYSTEM_ACTOR,
      );

      let releaseFetch!: () => void;
      const slowFetch: typeof fetch = () =>
        new Promise<Response>((resolve) => {
          releaseFetch = () =>
            resolve(
              new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }] }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              }),
            );
        });

      const first = container.services.weeklyMaintenance.generateWeek(
        { startDate: '2026-12-10', mode: 'AUTO' },
        SYSTEM_ACTOR,
        slowFetch,
      );
      await expect(
        container.services.weeklyMaintenance.generateWeek(
          { startDate: '2026-12-10', mode: 'AUTO' },
          SYSTEM_ACTOR,
          slowFetch,
        ),
      ).rejects.toMatchObject({ statusCode: 409 });
      releaseFetch();
      await first;
    } finally {
      db.close();
    }
  });
});
