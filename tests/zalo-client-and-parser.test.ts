import { describe, expect, it, vi } from 'vitest';
import { formatLeaveExcelSymbol } from '../src/domain/leave.js';
import {
  ZaloApiError,
  ZaloBotClient,
  redactBotToken,
  splitZaloMessageChunks,
} from '../src/integrations/zalo/zalo.client.js';
import { parseZaloLeaveCommand, stripBotMentionPrefix } from '../src/integrations/zalo/zalo.parser.js';

describe('Task 04.2B – Zalo Bot Client', () => {
  const FAKE_TOKEN = '123456789:secret-token-xyz-999';

  it('calls getMe, sendMessage, setWebhook, deleteWebhook successfully and enforces polling timeout <= 25s', async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      calls.push({ url, body });

      if (url.endsWith('/getMe')) {
        return new Response(
          JSON.stringify({
            ok: true,
            result: { id: '1906', account_name: 'bot.Test', account_type: 'BASIC', can_join_groups: true },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/sendMessage')) {
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 'msg-1', date: 1700000000000 } }),
          { status: 200 },
        );
      }
      if (url.endsWith('/setWebhook')) {
        return new Response(JSON.stringify({ ok: true, result: true }), { status: 200 });
      }
      if (url.endsWith('/deleteWebhook')) {
        return new Response(
          JSON.stringify({ ok: true, result: { url: '', updated_at: 1700000000000 } }),
          { status: 200 },
        );
      }
      if (url.endsWith('/getUpdates')) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 408, description: 'Request timeout' }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const client = new ZaloBotClient({
      token: FAKE_TOKEN,
      fetchImpl: fetchMock,
      retryBaseDelayMs: 1,
    });

    const me = await client.getMe();
    expect(me.can_join_groups).toBe(true);

    const sent = await client.sendMessage({ chat_id: 'zgr-123', text: 'Xin chào' });
    expect(sent.message_id).toBe('msg-1');

    expect(await client.setWebhook({ url: 'https://example.com/wh', secret_token: 'sec-12345678' })).toBe(true);
    expect((await client.deleteWebhook()).url).toBe('');

    // Polling timeout > 25 must be clamped to 25, and 408 timeout returns null cleanly
    const poll = await client.getUpdates({ timeout: 60 });
    expect(poll).toBeNull();
    const pollCall = calls.find((c) => c.url.endsWith('/getUpdates'))!;
    expect(pollCall.body).toEqual({ timeout: 25 });
  });

  it('retries transient 429/-32/network errors, does not retry 410, and always redacts token', async () => {
    let attempts = 0;
    const fetchMock = vi.fn(async () => {
      attempts++;
      if (attempts === 1) {
        return new Response(
          JSON.stringify({ ok: false, error_code: -32, description: `Rate limit for ${FAKE_TOKEN}` }),
          { status: 429 },
        );
      }
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 'msg-retry-ok', date: 1700000000001 } }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const client = new ZaloBotClient({
      token: FAKE_TOKEN,
      fetchImpl: fetchMock,
      maxRetries: 2,
      retryBaseDelayMs: 1,
    });

    const res = await client.sendMessage({ chat_id: 'zgr-1', text: 'Retry ok' });
    expect(res.message_id).toBe('msg-retry-ok');
    expect(attempts).toBe(2);

    // Non-retryable 410 error must fail immediately and redact token
    let failAttempts = 0;
    const failFetch = vi.fn(async () => {
      failAttempts++;
      return new Response(
        JSON.stringify({
          ok: false,
          error_code: 410,
          description: `The chat_id is invalid at https://bot-api.zaloplatforms.com/bot${FAKE_TOKEN}/sendMessage`,
        }),
        { status: 400 },
      );
    }) as unknown as typeof fetch;

    const failClient = new ZaloBotClient({
      token: FAKE_TOKEN,
      fetchImpl: failFetch,
      maxRetries: 2,
      retryBaseDelayMs: 1,
    });

    await expect(failClient.sendMessage({ chat_id: 'bad', text: 'Hi' })).rejects.toThrowError(
      ZaloApiError,
    );
    expect(failAttempts).toBe(1);

    try {
      await failClient.sendMessage({ chat_id: 'bad', text: 'Hi' });
    } catch (err) {
      const msg = (err as Error).message;
      expect(msg).not.toContain(FAKE_TOKEN);
      expect(msg).toContain('[REDACTED_TOKEN]');
    }

    // Network timeout error must also redact token
    const netFailFetch = vi.fn(async () => {
      throw new Error(`request to https://bot-api.zaloplatforms.com/bot${FAKE_TOKEN}/getMe timed out`);
    }) as unknown as typeof fetch;
    const netClient = new ZaloBotClient({
      token: FAKE_TOKEN,
      fetchImpl: netFailFetch,
      maxRetries: 1,
      retryBaseDelayMs: 1,
    });

    await expect(netClient.getMe()).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof ZaloApiError &&
        !err.message.includes(FAKE_TOKEN) &&
        err.message.includes('[REDACTED_TOKEN]')
      );
    });

    expect(redactBotToken(`url=/bot${FAKE_TOKEN}/getMe`, FAKE_TOKEN)).toBe(
      'url=/bot[REDACTED_TOKEN]/getMe',
    );
  });
});

describe('Task 04.2B – Zalo Command Parser', () => {
  const parserOpts = {
    botNames: ['Bot quản lý lịch nghỉ', 'bot.MVfRUxHu'],
    businessTimezone: 'Asia/Ho_Chi_Minh',
    now: new Date('2026-11-18T02:00:00.000Z'),
  };

  it('parses all 4 leave command templates with and without @Bot prefix', () => {
    const weekly = parseZaloLeaveCommand('@Bot quản lý lịch nghỉ xnt NV001 20/11', parserOpts);
    expect(weekly).toEqual({
      kind: 'PARSED',
      command: 'xnt',
      leaveType: 'WEEKLY',
      employeeRef: 'NV001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'FULL_DAY',
      reason: null,
    });

    const annualSingle = parseZaloLeaveCommand(
      '@bot.MVfRUxHu xnp NV001 20/11 0,5 sáng Lý do: Việc gia đình',
      parserOpts,
    );
    expect(annualSingle).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'NV001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'MORNING',
      reason: 'Việc gia đình',
    });

    const annualAfternoonDot = parseZaloLeaveCommand(
      'xnp NV001 20/11 0.5 chiều Lý do: Khám bệnh',
      parserOpts,
    );
    expect(annualAfternoonDot).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'NV001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'AFTERNOON',
      reason: 'Khám bệnh',
    });

    const annualRange = parseZaloLeaveCommand(
      'xnp NV001 25/11-28/11 Cả ngày Lý do: Họp mặt @Khách hàng',
      parserOpts,
    );
    expect(annualRange).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'NV001',
      startDate: '2026-11-25',
      endDate: '2026-11-28',
      session: 'FULL_DAY',
      reason: 'Họp mặt @Khách hàng',
    });

    const unpaid = parseZaloLeaveCommand('xnol NV001 20/11 Lý do: Việc cá nhân', parserOpts);
    expect(unpaid).toEqual({
      kind: 'PARSED',
      command: 'xnol',
      leaveType: 'UNPAID',
      employeeRef: 'NV001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'FULL_DAY',
      reason: 'Việc cá nhân',
    });

    const comp = parseZaloLeaveCommand('xnb NV001 4 20/11/2026 Lý do: Làm thêm cuối tuần', parserOpts);
    expect(comp).toEqual({
      kind: 'COMP_LEAVE',
      command: 'xnb',
      employeeRefs: ['NV001'],
      compHours: 4,
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'MORNING',
      reason: 'Làm thêm cuối tuần',
    });
  });

  it('does not delete non-command user content when stripping mention prefix', () => {
    expect(stripBotMentionPrefix('@Bot quản lý lịch nghỉ xin chào', parserOpts.botNames)).toBe(
      'xin chào',
    );
    expect(parseZaloLeaveCommand('@Bot quản lý lịch nghỉ xin chào', parserOpts)).toEqual({
      kind: 'NOT_A_COMMAND',
    });
    expect(parseZaloLeaveCommand('Hôm nay @NV002 đi làm bình thường', parserOpts)).toEqual({
      kind: 'NOT_A_COMMAND',
    });
  });

  it('rejects invalid dates, missing reason, half-day xnt, and invalid sessions with helpful syntax guidance', () => {
    const badDate = parseZaloLeaveCommand('xnt NV001 31/02', parserOpts);
    expect(badDate.kind).toBe('INVALID_SYNTAX');

    const halfDayWeekly = parseZaloLeaveCommand('xnt NV001 20/11 Sáng', parserOpts);
    expect(halfDayWeekly.kind).toBe('INVALID_SYNTAX');

    const halfDayWeeklyNumeric = parseZaloLeaveCommand('xnt NV001 20/11 0,5 sáng', parserOpts);
    expect(halfDayWeeklyNumeric.kind).toBe('INVALID_SYNTAX');

    const numericWithoutSession = parseZaloLeaveCommand('xnp NV001 20/11 0,5 Lý do: Test', parserOpts);
    expect(numericWithoutSession.kind).toBe('INVALID_SYNTAX');

    const badRange = parseZaloLeaveCommand('xnp NV001 28/11-25/11 Cả ngày Lý do: Test', parserOpts);
    expect(badRange.kind).toBe('INVALID_SYNTAX');

    const missingReason = parseZaloLeaveCommand('xnp NV001 20/11 0,5 sáng', parserOpts);
    expect(missingReason.kind).toBe('INVALID_SYNTAX');

    const emptyReason = parseZaloLeaveCommand('xnol NV001 20/11 Lý do:   ', parserOpts);
    expect(emptyReason.kind).toBe('INVALID_SYNTAX');

    const multiDayWeekly = parseZaloLeaveCommand('xnt NV001 20/11-21/11 Cả ngày', parserOpts);
    expect(multiDayWeekly.kind).toBe('INVALID_SYNTAX');

    const badSession = parseZaloLeaveCommand('xnp NV001 20/11 Tối Lý do: Test', parserOpts);
    expect(badSession.kind).toBe('INVALID_SYNTAX');
  });

  it('parses dk registration, hd help, and intro onboarding commands with or without @Bot mention', () => {
    expect(parseZaloLeaveCommand('hd', parserOpts)).toEqual({ kind: 'HELP', command: 'hd' });
    expect(parseZaloLeaveCommand('@Bot quản lý lịch nghỉ hd', parserOpts)).toEqual({
      kind: 'HELP',
      command: 'hd',
    });
    expect(parseZaloLeaveCommand('intro', parserOpts)).toEqual({ kind: 'INTRO', command: 'intro' });
    expect(parseZaloLeaveCommand('@Bot quản lý lịch nghỉ intro', parserOpts)).toEqual({
      kind: 'INTRO',
      command: 'intro',
    });

    expect(
      parseZaloLeaveCommand('@Bot quản lý lịch nghỉ dk 3012   Nguyễn   Nhật   Minh', parserOpts),
    ).toEqual({
      kind: 'REGISTER',
      command: 'dk',
      employeeCode: '3012',
      fullName: 'Nguyễn Nhật Minh',
    });

    expect(parseZaloLeaveCommand('dk', parserOpts).kind).toBe('INVALID_SYNTAX');
    expect(parseZaloLeaveCommand('dk 3012', parserOpts).kind).toBe('INVALID_SYNTAX');
  });

  it('defaults xnp without session to FULL_DAY and parses dc amend commands', () => {
    expect(parseZaloLeaveCommand('xnp 3001 25/11-26/11 Lý do: Việc nhà', parserOpts)).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: '3001',
      startDate: '2026-11-25',
      endDate: '2026-11-26',
      session: 'FULL_DAY',
      reason: 'Việc nhà',
    });

    expect(
      parseZaloLeaveCommand('@Bot quản lý lịch nghỉ dc 3001 xnp 20/11 0,5 sáng - 21/11 0.5 chiều', parserOpts),
    ).toEqual({
      kind: 'AMEND',
      command: 'dc',
      employeeRef: '3001',
      leaveType: 'ANNUAL',
      oldStartDate: '2026-11-20',
      oldEndDate: '2026-11-20',
      oldSession: 'MORNING',
      newStartDate: '2026-11-21',
      newEndDate: '2026-11-21',
      newSession: 'AFTERNOON',
    });

    expect(parseZaloLeaveCommand('dc 3001 xnp 20/11 - 22/11', parserOpts)).toEqual({
      kind: 'AMEND',
      command: 'dc',
      employeeRef: '3001',
      leaveType: 'ANNUAL',
      oldStartDate: '2026-11-20',
      oldEndDate: '2026-11-20',
      oldSession: 'FULL_DAY',
      newStartDate: '2026-11-22',
      newEndDate: '2026-11-22',
      newSession: 'FULL_DAY',
    });

    // Weekly leave defaults to FULL_DAY
    expect(parseZaloLeaveCommand('xnt 3001 20/11', parserOpts)).toEqual({
      kind: 'PARSED',
      command: 'xnt',
      leaveType: 'WEEKLY',
      employeeRef: '3001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'FULL_DAY',
      reason: null,
    });

    // Multi-day or half-day weekly leave in dc is rejected
    expect(parseZaloLeaveCommand('dc 3001 xnt 20/11-21/11 - 22/11', parserOpts).kind).toBe(
      'INVALID_SYNTAX',
    );
    expect(parseZaloLeaveCommand('dc 3001 xnt 20/11 sáng - 21/11 chiều', parserOpts).kind).toBe(
      'INVALID_SYNTAX',
    );

    // tracuu lookup command
    expect(parseZaloLeaveCommand('tracuu 3012', parserOpts)).toEqual({
      kind: 'LOOKUP',
      command: 'tracuu',
      employeeRef: '3012',
    });
    expect(parseZaloLeaveCommand('@Bot quản lý lịch nghỉ tracuu', parserOpts)).toEqual({
      kind: 'LOOKUP',
      command: 'tracuu',
      employeeRef: null,
    });

    // huy cancel command
    expect(parseZaloLeaveCommand('huy 3012 xnp 20/11', parserOpts)).toEqual({
      kind: 'CANCEL',
      command: 'huy',
      employeeRef: '3012',
      leaveType: 'ANNUAL',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: null,
    });
    expect(parseZaloLeaveCommand('@Bot quản lý lịch nghỉ huy 3012 xnb 21/11 0,5 sáng', parserOpts)).toEqual({
      kind: 'CANCEL',
      command: 'huy',
      employeeRef: '3012',
      leaveType: 'COMPENSATORY',
      startDate: '2026-11-21',
      endDate: '2026-11-21',
      session: 'MORNING',
    });
    expect(parseZaloLeaveCommand('huy 3012', parserOpts).kind).toBe('INVALID_SYNTAX');
    expect(parseZaloLeaveCommand('huy 3012 xnp', parserOpts).kind).toBe('INVALID_SYNTAX');
  });

  it('parses all 6 new leave command types (xbl, xbt, xbh, xts, xct, xl), dc/huy for new types, and formats Excel symbols', () => {
    const newCommands = [
      { cmd: 'xbl', type: 'HOLIDAY_COMP', msg: 'xbl 2003 25/11 Lý do: Nghỉ bù lễ' },
      { cmd: 'xbt', type: 'WEEKLY_COMP', msg: 'xbt 2003 25/11 0,5 sáng Lý do: Bù tuần trực' },
      { cmd: 'xbh', type: 'INSURANCE', msg: 'xbh 2003 25/11 Lý do: Nghỉ ốm BHXH' },
      { cmd: 'xts', type: 'MATERNITY', msg: 'xts 2003 25/11-27/11 Lý do: Nghỉ thai sản' },
      { cmd: 'xct', type: 'BUSINESS_TRIP', msg: 'xct 2003 26/11 0.5 chiều Lý do: Công tác' },
      { cmd: 'xl', type: 'HOLIDAY', msg: 'xl 2003 25/11 0,5 sáng Lý do: Nghỉ lễ' },
    ] as const;

    for (const tc of newCommands) {
      const parsed = parseZaloLeaveCommand(tc.msg, parserOpts);
      expect(parsed.kind).toBe('PARSED');
      if (parsed.kind === 'PARSED') {
        expect(parsed.command).toBe(tc.cmd);
        expect(parsed.leaveType).toBe(tc.type);
      }
    }

    expect(parseZaloLeaveCommand('dc 2003 xbl 25/11 - 26/11', parserOpts)).toEqual({
      kind: 'AMEND',
      command: 'dc',
      employeeRef: '2003',
      leaveType: 'HOLIDAY_COMP',
      oldStartDate: '2026-11-25',
      oldEndDate: '2026-11-25',
      oldSession: 'FULL_DAY',
      newStartDate: '2026-11-26',
      newEndDate: '2026-11-26',
      newSession: 'FULL_DAY',
    });

    expect(parseZaloLeaveCommand('huy 2003 xct 27/11 0,5 sáng', parserOpts)).toEqual({
      kind: 'CANCEL',
      command: 'huy',
      employeeRef: '2003',
      leaveType: 'BUSINESS_TRIP',
      startDate: '2026-11-27',
      endDate: '2026-11-27',
      session: 'MORNING',
    });

    expect(formatLeaveExcelSymbol('ANNUAL', 'FULL_DAY')).toBe('NP');
    expect(formatLeaveExcelSymbol('ANNUAL', 'MORNING')).toBe('1/2NP');
    expect(formatLeaveExcelSymbol('HOLIDAY', 'AFTERNOON')).toBe('1/2L');
    expect(formatLeaveExcelSymbol('UNPAID', 'FULL_DAY')).toBe('OL');
    expect(formatLeaveExcelSymbol('UNPAID', 'MORNING')).toBe('1/2OL');
    expect(formatLeaveExcelSymbol('WEEKLY', 'FULL_DAY')).toBe('NT');
    expect(formatLeaveExcelSymbol('COMPENSATORY', 'FULL_DAY')).toBe('NB');
    expect(formatLeaveExcelSymbol('COMPENSATORY', 'FULL_DAY', 4)).toBe('NB-4');
    expect(formatLeaveExcelSymbol('COMPENSATORY', 'FULL_DAY', 2.5)).toBe('NB-2.5');
    expect(formatLeaveExcelSymbol('HOLIDAY_COMP', 'FULL_DAY')).toBe('BL');
    expect(formatLeaveExcelSymbol('WEEKLY_COMP', 'FULL_DAY')).toBe('BT');
    expect(formatLeaveExcelSymbol('INSURANCE', 'FULL_DAY')).toBe('BH');
    expect(formatLeaveExcelSymbol('MATERNITY', 'FULL_DAY')).toBe('TS');
    expect(formatLeaveExcelSymbol('BUSINESS_TRIP', 'FULL_DAY')).toBe('CT');
  });

  it('parses employee full names (accented, unaccented, short names, multi-employee commas) via Anchor-Based Parsing', () => {
    expect(parseZaloLeaveCommand('dk Nguyễn Thị Chinh', parserOpts)).toEqual({
      kind: 'REGISTER',
      command: 'dk',
      employeeCode: '',
      fullName: 'Nguyễn Thị Chinh',
    });

    expect(parseZaloLeaveCommand('xnt Bùi Thị Hương 30/11', parserOpts)).toEqual({
      kind: 'PARSED',
      command: 'xnt',
      leaveType: 'WEEKLY',
      employeeRef: 'Bùi Thị Hương',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      session: 'FULL_DAY',
      reason: null,
    });

    expect(parseZaloLeaveCommand('xnp nguyen thi chinh 30/11 0,5 sang Ly do: viec nha', parserOpts)).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'nguyen thi chinh',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      session: 'MORNING',
      reason: 'viec nha',
    });

    expect(parseZaloLeaveCommand('xnb Bùi Thị Luyến, Lỗ Bá Luật 4 30/11', parserOpts)).toEqual({
      kind: 'COMP_LEAVE',
      command: 'xnb',
      employeeRefs: ['Bùi Thị Luyến', 'Lỗ Bá Luật'],
      compHours: 4,
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      session: 'MORNING',
      reason: 'Nghỉ bù 4h',
    });

    expect(
      parseZaloLeaveCommand('tc Lưu Văn Công, Hoàng Văn Thiết 29/11 3 Sửa máy cắt', parserOpts),
    ).toEqual({
      kind: 'OVERTIME',
      command: 'tc',
      employeeRefs: ['Lưu Văn Công', 'Hoàng Văn Thiết'],
      workDate: '2026-11-29',
      hours: 3,
      workDescription: 'Sửa máy cắt',
    });

    expect(parseZaloLeaveCommand('dc Nguyễn Thị Chinh xnp 30/11 - 01/12', parserOpts)).toEqual({
      kind: 'AMEND',
      command: 'dc',
      employeeRef: 'Nguyễn Thị Chinh',
      leaveType: 'ANNUAL',
      oldStartDate: '2026-11-30',
      oldEndDate: '2026-11-30',
      oldSession: 'FULL_DAY',
      newStartDate: '2026-12-01',
      newEndDate: '2026-12-01',
      newSession: 'FULL_DAY',
    });

    expect(parseZaloLeaveCommand('huy Bùi Hương xnp 30/11', parserOpts)).toEqual({
      kind: 'CANCEL',
      command: 'huy',
      employeeRef: 'Bùi Hương',
      leaveType: 'ANNUAL',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      session: null,
    });

    expect(parseZaloLeaveCommand('tracuu Nguyễn Nhật Minh', parserOpts)).toEqual({
      kind: 'LOOKUP',
      command: 'tracuu',
      employeeRef: 'Nguyễn Nhật Minh',
    });
  });

  it('supports standardized xn* leave commands (xnl, xnbl, xnbt, xnbh, xnts, xnct) while keeping legacy aliases and detailed hd output < 1900 chars', async () => {
    const { formatZaloHelpReply } = await import('../src/integrations/zalo/zalo.formatter.js');

    const cases: Array<[string, string, string]> = [
      ['xnl Trần Thị Thơm A 02/09 0,5 sáng Lý do: Nghỉ lễ', 'xnl', 'HOLIDAY'],
      ['xnbl Lưu Văn Công 20/11 Lý do: Bù lễ', 'xnbl', 'HOLIDAY_COMP'],
      ['xnbt Hoàng Văn Thiết 20/11 Lý do: Bù tuần trực', 'xnbt', 'WEEKLY_COMP'],
      ['xnbh Đỗ Thị Thủy 20/11 Lý do: Nghỉ ốm BHXH', 'xnbh', 'INSURANCE'],
      ['xnts Nguyễn Thị Lê 20/11-25/11 Lý do: Thai sản', 'xnts', 'MATERNITY'],
      ['xnct Nguyễn Nhật Minh 20/11 Lý do: Công tác HN', 'xnct', 'BUSINESS_TRIP'],
      ['xl Trần Thị Thơm A 02/09 Lý do: Nghỉ lễ', 'xl', 'HOLIDAY'],
      ['xbl Lưu Văn Công 20/11 Lý do: Bù lễ', 'xbl', 'HOLIDAY_COMP'],
      ['xts Nguyễn Thị Lê 20/11-25/11 Lý do: Thai sản', 'xts', 'MATERNITY'],
    ];
    for (const [cmdText, expectedCmd, expectedType] of cases) {
      const parsed = parseZaloLeaveCommand(cmdText, parserOpts);
      expect(parsed.kind).toBe('PARSED');
      if (parsed.kind === 'PARSED') {
        expect(parsed.command).toBe(expectedCmd);
        expect(parsed.leaveType).toBe(expectedType);
      }
    }

    expect(parseZaloLeaveCommand('dc Lưu Văn Công xnbl 20/11 - 21/11', parserOpts)).toMatchObject({
      kind: 'AMEND',
      leaveType: 'HOLIDAY_COMP',
    });
    expect(parseZaloLeaveCommand('huy Trần Thị Thơm A xnl 02/09', parserOpts)).toMatchObject({
      kind: 'CANCEL',
      leaveType: 'HOLIDAY',
    });

    const helpText = formatZaloHelpReply();
    expect(helpText.length).toBeLessThanOrEqual(1900);
    for (const code of [
      'dk',
      'intro',
      'hd',
      'xnt',
      'xnp',
      'xnol',
      'xnb',
      'xnl',
      'xnbl',
      'xnbt',
      'xnbh',
      'xnts',
      'xnct',
      'dc',
      'huy',
      'tc',
      'tracuu',
      'baocaongay',
      'baocaongaybs',
      'bc',
      'kehoachngay',
      'kehoachngaybs',
      'kh',
      'khbs',
    ]) {
      expect(helpText).toContain(code);
    }
  });

  it('parses long multi-line daily plans with section headers, comma/plus employee lists, wrapped lines, zero-width chars, and kehoachngaybs, and splits long replies cleanly', () => {
    const rawPlan = [
      '\u200B@Bot quản lý lịch nghỉ\u00A0',
      'kehoachngay 02/12:',
      '- Tổ Lái Máy',
      '- C. Chinh : Kiểm tra máy,',
      'hỗ trợ CV',
      '- C. Hằng : Cắt green : 3,4,5',
      '- C. Lâm : Cắt green : 1,8,11',
      '- C. Hương( bunker) : Cào vết bunker',
      'Cắt green xong :',
      'Hằng : Cắt vòng collar 18 hố',
      'Lâm, C. Hương( bunker) : Cắt bc35 xung quanh green',
      'vườn ươm 13 tee 14',
      'Buổi chiều : Đông , Hưng : Nghỉ bù',
    ].join('\n');

    const parsed = parseZaloLeaveCommand(rawPlan, parserOpts);
    expect(parsed).toEqual({
      kind: 'DAILY_PLAN',
      command: 'kehoachngay',
      teamHint: 'Tổ Lái Máy',
      planDate: '2026-12-02',
      rows: [
        { employeeRef: 'C. Chinh', task1: 'Kiểm tra máy, hỗ trợ CV', task2: null, task3: null, note: null },
        { employeeRef: 'C. Hằng', task1: 'Cắt green : 3,4,5', task2: null, task3: null, note: null },
        { employeeRef: 'C. Lâm', task1: 'Cắt green : 1,8,11', task2: null, task3: null, note: null },
        { employeeRef: 'C. Hương( bunker)', task1: 'Cào vết bunker', task2: null, task3: null, note: null },
        { employeeRef: 'Hằng', task1: null, task2: 'Cắt vòng collar 18 hố', task3: null, note: null },
        { employeeRef: 'Lâm', task1: null, task2: 'Cắt bc35 xung quanh green vườn ươm 13 tee 14', task3: null, note: null },
        { employeeRef: 'C. Hương( bunker)', task1: null, task2: 'Cắt bc35 xung quanh green vườn ươm 13 tee 14', task3: null, note: null },
        { employeeRef: 'Đông', task1: null, task2: null, task3: 'Nghỉ bù', note: null },
        { employeeRef: 'Hưng', task1: null, task2: null, task3: 'Nghỉ bù', note: null },
      ],
    });

    const sup = parseZaloLeaveCommand(
      `@Bot quản lý lịch nghỉ kehoachngaybs Tổ Cảnh quan 02/12:\n---- Giang + Anh Thước: Bón phân 50kg cho cây ngâu`,
      parserOpts,
    );
    expect(sup).toEqual({
      kind: 'DAILY_PLAN',
      command: 'kehoachngaybs',
      isSupplement: true,
      teamHint: 'Tổ Cảnh quan',
      planDate: '2026-12-02',
      rows: [
        { employeeRef: 'Giang', task1: 'Bón phân 50kg cho cây ngâu', task2: null, task3: null, note: null },
        { employeeRef: 'Anh Thước', task1: 'Bón phân 50kg cho cây ngâu', task2: null, task3: null, note: null },
      ],
    });

    const longReply = Array.from({ length: 45 }, (_, i) => `${i + 1}. Nhân sự ${i + 1}: Công việc dài dòng số ${i + 1} trên sân`).join('\n');
    const chunks = splitZaloMessageChunks(longReply, 2000);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(2000);
    }
    expect(chunks.join('\n')).toBe(longReply);

    // Real-world baocaongay with headcount labels and chemical dosage colons must not treat them as employee names
    const realBc = parseZaloLeaveCommand(
      [
        'baocaongay Tổ Phun tưới 01/12:',
        '1. Phun phân, thuốc phòng bệnh trên tee 18 hố',
        '- Ridomil gold: 3kg.',
        '- Phân canxi nitrat can03 : 5kg pha 380 lít nước.',
        'Sáng : quân số đi làm 4/5',
        'Chiều : quân số đi làm 4/5',
      ].join('\n'),
      parserOpts,
    );
    expect(realBc).toMatchObject({
      kind: 'WORK_REPORT',
      command: 'baocaongay',
      teamHint: 'Tổ Phun tưới',
      reportDate: '2026-12-01',
    });
    if (realBc.kind === 'WORK_REPORT') {
      expect(realBc.doneItems.every((item) => item.employeeRefs.length === 0)).toBe(true);
      expect(realBc.doneItems).toHaveLength(5);
    }

    // Repeated @Bot mention + indented bullets + trailing spaces
    const doubleMentionBc = parseZaloLeaveCommand(
      [
        '@Bot Nghỉ phép @Bot Nghỉ phép baocaongay Tổ Lái Máy 01/12:                                             ',
        '    - Vệ sinh trên green                                                          ',
        '    - Cắt green 18 hố, 4 green tập                                                ',
        '    - Thổi vệ sinh trên sân',
      ].join('\n'),
      { ...parserOpts, botNames: ['Bot Nghỉ phép'] },
    );
    expect(doubleMentionBc).toMatchObject({
      kind: 'WORK_REPORT',
      command: 'baocaongay',
      teamHint: 'Tổ Lái Máy',
      reportDate: '2026-12-01',
      doneItems: [
        { employeeRefs: [], content: 'Vệ sinh trên green' },
        { employeeRefs: [], content: 'Cắt green 18 hố, 4 green tập' },
        { employeeRefs: [], content: 'Thổi vệ sinh trên sân' },
      ],
    });

    // Wrapped line containing pipe (`|`) inside a colon-prefixed multi-employee plan row
    const wrappedPipePlan = parseZaloLeaveCommand(
      [
        '@Bot Nghỉ phép kehoachngay Tổ Cảnh quan 02/12:',
        '    - Giang, Anh Thước : Bón phân (15-15-15+TE 50kg) cho toàn',
        '    bộ cây ngâu ở hố 4/7/18, tưới nước sau khi bón | Tưới phân (10-05-30 3kg) cho',
        '    cây hạnh phúc, trầu cau ở kios hố 3/7/12/16 và cây ngâu hố 4',
        '    - Chị Lệ : Làm cỏ dại',
      ].join('\n'),
      { ...parserOpts, botNames: ['Bot Nghỉ phép'] },
    );
    expect(wrappedPipePlan).toEqual({
      kind: 'DAILY_PLAN',
      command: 'kehoachngay',
      teamHint: 'Tổ Cảnh quan',
      planDate: '2026-12-02',
      rows: [
        {
          employeeRef: 'Giang',
          task1: 'Bón phân (15-15-15+TE 50kg) cho toàn bộ cây ngâu ở hố 4/7/18, tưới nước sau khi bón',
          task2: 'Tưới phân (10-05-30 3kg) cho cây hạnh phúc, trầu cau ở kios hố 3/7/12/16 và cây ngâu hố 4',
          task3: null,
          note: null,
        },
        {
          employeeRef: 'Anh Thước',
          task1: 'Bón phân (15-15-15+TE 50kg) cho toàn bộ cây ngâu ở hố 4/7/18, tưới nước sau khi bón',
          task2: 'Tưới phân (10-05-30 3kg) cho cây hạnh phúc, trầu cau ở kios hố 3/7/12/16 và cây ngâu hố 4',
          task3: null,
          note: null,
        },
        {
          employeeRef: 'Chị Lệ',
          task1: 'Làm cỏ dại',
          task2: null,
          task3: null,
          note: null,
        },
      ],
    });

    // Inline "Việc chung:", "Theo người ... Hoàn thành: [Số] Ghi chú: ..." syntax
    const structuredBc = parseZaloLeaveCommand(
      [
        'baocaongay Tổ Lái Máy 02/12:',
        '- Việc chung: Vệ sinh trên green',
        '- Theo người Lưu Văn Công, Hoàng Văn Thiết: Cắt green 1-9 4h30 - 9h30 Hoàn thành: 90 Ghi chú: Thiếu lọc dầu',
      ].join('\n'),
      parserOpts,
    );
    expect(structuredBc).toEqual({
      kind: 'WORK_REPORT',
      command: 'baocaongay',
      isSupplement: false,
      teamHint: 'Tổ Lái Máy',
      reportDate: '2026-12-02',
      doneItems: [
        {
          employeeRefs: [],
          content: 'Vệ sinh trên green',
          timeRange: null,
          completionPct: null,
          adjustmentNote: null,
        },
        {
          employeeRefs: ['Lưu Văn Công', 'Hoàng Văn Thiết'],
          content: 'Cắt green 1-9',
          timeRange: '4h30 - 9h30',
          completionPct: '90%',
          adjustmentNote: 'Thiếu lọc dầu',
        },
      ],
      nextPlanItems: [],
    });

    const structuredKh = parseZaloLeaveCommand(
      [
        'kehoachngay Tổ Lái Máy 03/12:',
        'Việc chung: Tưới green 4h30',
        'Theo người: C. Hằng, C. Lâm: Cắt green 1-9 | Cắt collar 18 hố',
      ].join('\n'),
      parserOpts,
    );
    expect(structuredKh).toEqual({
      kind: 'DAILY_PLAN',
      command: 'kehoachngay',
      teamHint: 'Tổ Lái Máy',
      planDate: '2026-12-03',
      rows: [
        { employeeRef: '', task1: 'Tưới green 4h30', task2: null, task3: null, note: null },
        { employeeRef: 'C. Hằng', task1: 'Cắt green 1-9', task2: 'Cắt collar 18 hố', task3: null, note: null },
        { employeeRef: 'C. Lâm', task1: 'Cắt green 1-9', task2: 'Cắt collar 18 hố', task3: null, note: null },
      ],
    });
  });
});
