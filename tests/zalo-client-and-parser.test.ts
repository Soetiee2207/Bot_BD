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
    const weekly = parseZaloLeaveCommand('@Bot quản lý lịch nghỉ xnt NV001 20/11/26', parserOpts);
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
      '@bot.MVfRUxHu xnp NV001 20/11/26 0,5 sáng Lý do: Việc gia đình',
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
      'xnp NV001 20/11/26 0.5 chiều Lý do: Khám bệnh',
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
      'xnp NV001 25/11/26-28/11/26 Cả ngày Lý do: Họp mặt @Khách hàng',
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

    const unpaid = parseZaloLeaveCommand('xnol NV001 20/11/26 Lý do: Việc cá nhân', parserOpts);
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
    const badDate = parseZaloLeaveCommand('xnt NV001 31/02/26', parserOpts);
    expect(badDate.kind).toBe('INVALID_SYNTAX');

    const halfDayWeekly = parseZaloLeaveCommand('xnt NV001 20/11/26 Sáng', parserOpts);
    expect(halfDayWeekly.kind).toBe('INVALID_SYNTAX');

    const halfDayWeeklyNumeric = parseZaloLeaveCommand('xnt NV001 20/11/26 0,5 sáng', parserOpts);
    expect(halfDayWeeklyNumeric.kind).toBe('INVALID_SYNTAX');

    const numericWithoutSession = parseZaloLeaveCommand('xnp NV001 20/11/26 0,5 Lý do: Test', parserOpts);
    expect(numericWithoutSession.kind).toBe('INVALID_SYNTAX');

    const badRange = parseZaloLeaveCommand('xnp NV001 28/11/26-25/11/26 Cả ngày Lý do: Test', parserOpts);
    expect(badRange.kind).toBe('INVALID_SYNTAX');

    const missingReason = parseZaloLeaveCommand('xnp NV001 20/11/26 0,5 sáng', parserOpts);
    expect(missingReason.kind).toBe('INVALID_SYNTAX');

    const emptyReason = parseZaloLeaveCommand('xnol NV001 20/11/26 Lý do:   ', parserOpts);
    expect(emptyReason.kind).toBe('INVALID_SYNTAX');

    const multiDayWeekly = parseZaloLeaveCommand('xnt NV001 20/11/26-21/11/26 Cả ngày', parserOpts);
    expect(multiDayWeekly.kind).toBe('INVALID_SYNTAX');

    const badSession = parseZaloLeaveCommand('xnp NV001 20/11/26 Tối Lý do: Test', parserOpts);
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
    expect(parseZaloLeaveCommand('xnp 3001 25/11/26-26/11/26 Lý do: Việc nhà', parserOpts)).toEqual({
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
      parseZaloLeaveCommand('@Bot quản lý lịch nghỉ dc 3001 xnp 20/11/26 0,5 sáng - 21/11/26 0.5 chiều', parserOpts),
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

    expect(parseZaloLeaveCommand('dc 3001 xnp 20/11/26 - 22/11/26', parserOpts)).toEqual({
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
    expect(parseZaloLeaveCommand('xnt 3001 20/11/26', parserOpts)).toEqual({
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
    expect(parseZaloLeaveCommand('dc 3001 xnt 20/11/26-21/11/26 - 22/11/26', parserOpts).kind).toBe(
      'INVALID_SYNTAX',
    );
    expect(parseZaloLeaveCommand('dc 3001 xnt 20/11/26 sáng - 21/11/26 chiều', parserOpts).kind).toBe(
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
    expect(parseZaloLeaveCommand('huy 3012 xnp 20/11/26', parserOpts)).toEqual({
      kind: 'CANCEL',
      command: 'huy',
      employeeRef: '3012',
      leaveType: 'ANNUAL',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: null,
    });
    expect(parseZaloLeaveCommand('@Bot quản lý lịch nghỉ huy 3012 xnb 21/11/26 0,5 sáng', parserOpts)).toEqual({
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
      { cmd: 'xbl', type: 'HOLIDAY_COMP', msg: 'xbl 2003 25/11/26 Lý do: Nghỉ bù lễ' },
      { cmd: 'xbt', type: 'WEEKLY_COMP', msg: 'xbt 2003 25/11/26 0,5 sáng Lý do: Bù tuần trực' },
      { cmd: 'xbh', type: 'INSURANCE', msg: 'xbh 2003 25/11/26 Lý do: Nghỉ ốm BHXH' },
      { cmd: 'xts', type: 'MATERNITY', msg: 'xts 2003 25/11/26-27/11/26 Lý do: Nghỉ thai sản' },
      { cmd: 'xct', type: 'BUSINESS_TRIP', msg: 'xct 2003 26/11/26 0.5 chiều Lý do: Công tác' },
      { cmd: 'xl', type: 'HOLIDAY', msg: 'xl 2003 25/11/26 0,5 sáng Lý do: Nghỉ lễ' },
    ] as const;

    for (const tc of newCommands) {
      const parsed = parseZaloLeaveCommand(tc.msg, parserOpts);
      expect(parsed.kind).toBe('PARSED');
      if (parsed.kind === 'PARSED') {
        expect(parsed.command).toBe(tc.cmd);
        expect(parsed.leaveType).toBe(tc.type);
      }
    }

    expect(parseZaloLeaveCommand('dc 2003 xbl 25/11/26 - 26/11/26', parserOpts)).toEqual({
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

    expect(parseZaloLeaveCommand('huy 2003 xct 27/11/26 0,5 sáng', parserOpts)).toEqual({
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

    expect(parseZaloLeaveCommand('xnt Bùi Thị Hương 30/11/26', parserOpts)).toEqual({
      kind: 'PARSED',
      command: 'xnt',
      leaveType: 'WEEKLY',
      employeeRef: 'Bùi Thị Hương',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      session: 'FULL_DAY',
      reason: null,
    });

    expect(parseZaloLeaveCommand('xnp nguyen thi chinh 30/11/26 0,5 sang Ly do: viec nha', parserOpts)).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'nguyen thi chinh',
      startDate: '2026-11-30',
      endDate: '2026-11-30',
      session: 'MORNING',
      reason: 'viec nha',
    });

    expect(parseZaloLeaveCommand('xnb Bùi Thị Luyến, Lỗ Bá Luật 4 30/11/26', parserOpts)).toEqual({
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
      parseZaloLeaveCommand('tc Lưu Văn Công, Hoàng Văn Thiết 29/11/26 17:00-20:00 Sửa máy cắt', parserOpts),
    ).toEqual({
      kind: 'OVERTIME',
      command: 'tc',
      employeeRefs: ['Lưu Văn Công', 'Hoàng Văn Thiết'],
      workDate: '2026-11-29',
      startTime: '17:00',
      endTime: '20:00',
      hours: 3,
      workDescription: 'Sửa máy cắt',
    });

    expect(
      parseZaloLeaveCommand('tc Lưu Văn Công 29/11/26 17h30 - 20h Sửa máy cắt', parserOpts),
    ).toEqual({
      kind: 'OVERTIME',
      command: 'tc',
      employeeRefs: ['Lưu Văn Công'],
      workDate: '2026-11-29',
      startTime: '17:30',
      endTime: '20:00',
      hours: 2.5,
      workDescription: 'Sửa máy cắt',
    });

    expect(
      parseZaloLeaveCommand('tc Lưu Văn Công 29/11/26 từ 22:00 đến 02:00 Trực máy bơm đêm', parserOpts),
    ).toEqual({
      kind: 'OVERTIME',
      command: 'tc',
      employeeRefs: ['Lưu Văn Công'],
      workDate: '2026-11-29',
      startTime: '22:00',
      endTime: '02:00',
      hours: 4,
      workDescription: 'Trực máy bơm đêm',
    });

    // Plain numeric hours without time range should be rejected with syntax hint
    expect(
      parseZaloLeaveCommand('tc Lưu Văn Công 29/11/26 4 Sửa máy cắt', parserOpts),
    ).toMatchObject({
      kind: 'INVALID_SYNTAX',
      command: 'tc',
    });

    expect(parseZaloLeaveCommand('dc Nguyễn Thị Chinh xnp 30/11/26 - 01/12/26', parserOpts)).toEqual({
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

    expect(parseZaloLeaveCommand('huy Bùi Hương xnp 30/11/26', parserOpts)).toEqual({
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
      ['xnl Trần Thị Thơm A 02/09/26 0,5 sáng Lý do: Nghỉ lễ', 'xnl', 'HOLIDAY'],
      ['xnbl Lưu Văn Công 20/11/26 Lý do: Bù lễ', 'xnbl', 'HOLIDAY_COMP'],
      ['xnbt Hoàng Văn Thiết 20/11/26 Lý do: Bù tuần trực', 'xnbt', 'WEEKLY_COMP'],
      ['xnbh Đỗ Thị Thủy 20/11/26 Lý do: Nghỉ ốm BHXH', 'xnbh', 'INSURANCE'],
      ['xnts Nguyễn Thị Lê 20/11/26-25/11/26 Lý do: Thai sản', 'xnts', 'MATERNITY'],
      ['xnct Nguyễn Nhật Minh 20/11/26 Lý do: Công tác HN', 'xnct', 'BUSINESS_TRIP'],
      ['xl Trần Thị Thơm A 02/09/26 Lý do: Nghỉ lễ', 'xl', 'HOLIDAY'],
      ['xbl Lưu Văn Công 20/11/26 Lý do: Bù lễ', 'xbl', 'HOLIDAY_COMP'],
      ['xts Nguyễn Thị Lê 20/11/26-25/11/26 Lý do: Thai sản', 'xts', 'MATERNITY'],
    ];
    for (const [cmdText, expectedCmd, expectedType] of cases) {
      const parsed = parseZaloLeaveCommand(cmdText, parserOpts);
      expect(parsed.kind).toBe('PARSED');
      if (parsed.kind === 'PARSED') {
        expect(parsed.command).toBe(expectedCmd);
        expect(parsed.leaveType).toBe(expectedType);
      }
    }

    expect(parseZaloLeaveCommand('dc Lưu Văn Công xnbl 20/11/26 - 21/11/26', parserOpts)).toMatchObject({
      kind: 'AMEND',
      leaveType: 'HOLIDAY_COMP',
    });
    expect(parseZaloLeaveCommand('huy Trần Thị Thơm A xnl 02/09/26', parserOpts)).toMatchObject({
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
      'kehoachngay 02/12/26:',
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
      `@Bot quản lý lịch nghỉ kehoachngaybs Tổ Cảnh quan 02/12/26:\n---- Giang + Anh Thước: Bón phân 50kg cho cây ngâu`,
      parserOpts,
    );
    expect(sup).toEqual({
      kind: 'DAILY_PLAN',
      command: 'kehoachngaybs',
      isSupplement: true,
      teamHint: 'Tổ Cảnh quan',
      planDate: '2026-12-02',
      rows: [
        {
          employeeRef: 'Giang',
          task1: 'Bón phân 50kg cho cây ngâu',
          task2: 'Bón phân 50kg cho cây ngâu',
          task3: 'Bón phân 50kg cho cây ngâu',
          note: null,
        },
        {
          employeeRef: 'Anh Thước',
          task1: 'Bón phân 50kg cho cây ngâu',
          task2: 'Bón phân 50kg cho cây ngâu',
          task3: 'Bón phân 50kg cho cây ngâu',
          note: null,
        },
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
        'baocaongay Tổ Phun tưới 01/12/26:',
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
        '@Bot Nghỉ phép @Bot Nghỉ phép baocaongay Tổ Lái Máy 01/12/26:                                             ',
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
        '@Bot Nghỉ phép kehoachngay Tổ Cảnh quan 02/12/26:',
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
          task3: 'Tưới phân (10-05-30 3kg) cho cây hạnh phúc, trầu cau ở kios hố 3/7/12/16 và cây ngâu hố 4',
          note: null,
        },
        {
          employeeRef: 'Anh Thước',
          task1: 'Bón phân (15-15-15+TE 50kg) cho toàn bộ cây ngâu ở hố 4/7/18, tưới nước sau khi bón',
          task2: 'Tưới phân (10-05-30 3kg) cho cây hạnh phúc, trầu cau ở kios hố 3/7/12/16 và cây ngâu hố 4',
          task3: 'Tưới phân (10-05-30 3kg) cho cây hạnh phúc, trầu cau ở kios hố 3/7/12/16 và cây ngâu hố 4',
          note: null,
        },
        {
          employeeRef: 'Chị Lệ',
          task1: 'Làm cỏ dại',
          task2: 'Làm cỏ dại',
          task3: 'Làm cỏ dại',
          note: null,
        },
      ],
    });

    // Standardized baocaongay: "[Công việc], [phần trăm]" (default 100%, no per-person splitting)
    const structuredBc = parseZaloLeaveCommand(
      [
        'baocaongay Tổ Lái Máy 02/12/26:',
        'Vệ sinh trên green',
        'Cắt green 18 hố, 90',
        'Cắt green hố 1, 8, 11',
        'Cào mép bunker hố 1-18, 85%',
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
          completionPct: '100%',
          adjustmentNote: null,
        },
        {
          employeeRefs: [],
          content: 'Cắt green 18 hố',
          timeRange: null,
          completionPct: '90%',
          adjustmentNote: null,
        },
        {
          employeeRefs: [],
          content: 'Cắt green hố 1, 8, 11',
          timeRange: null,
          completionPct: '100%',
          adjustmentNote: null,
        },
        {
          employeeRefs: [],
          content: 'Cào mép bunker hố 1-18',
          timeRange: null,
          completionPct: '85%',
          adjustmentNote: null,
        },
      ],
      nextPlanItems: [],
    });

    const structuredKh = parseZaloLeaveCommand(
      [
        'kehoachngay Tổ Lái Máy 03/12/26:',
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
        {
          employeeRef: 'C. Hằng',
          task1: 'Cắt green 1-9',
          task2: 'Cắt collar 18 hố',
          task3: 'Cắt collar 18 hố',
          note: null,
        },
        {
          employeeRef: 'C. Lâm',
          task1: 'Cắt green 1-9',
          task2: 'Cắt collar 18 hố',
          task3: 'Cắt collar 18 hố',
          note: null,
        },
      ],
    });
  });

  it('parses single-digit dates (1/12, 2/12), spaces around slash, trailing dot, and date-first work report headers', () => {
    expect(parseZaloLeaveCommand('xnt Nguyễn Thị Chinh 1/12/26', parserOpts)).toMatchObject({
      kind: 'PARSED',
      startDate: '2026-12-01',
      endDate: '2026-12-01',
    });

    expect(parseZaloLeaveCommand('xnp Nguyễn Thị Chinh 1/12/26-3/12/26 Lý do: Việc nhà', parserOpts)).toMatchObject({
      kind: 'PARSED',
      startDate: '2026-12-01',
      endDate: '2026-12-03',
    });

    expect(parseZaloLeaveCommand('xnb Lê thị Hương 0,5h 2 /12 /26 chiều Lý do ngủ quên', parserOpts)).toMatchObject({
      kind: 'COMP_LEAVE',
      employeeRefs: ['Lê thị Hương'],
      compHours: 0.5,
      startDate: '2026-12-02',
    });

    expect(parseZaloLeaveCommand('xnb Đỗ Văn Lợi 4h 13 /12/26 Lý do cưới cháu', parserOpts)).toMatchObject({
      kind: 'COMP_LEAVE',
      employeeRefs: ['Đỗ Văn Lợi'],
      compHours: 4,
      startDate: '2026-12-13',
    });

    expect(parseZaloLeaveCommand('dc Nguyễn Thị Chinh xnp 1/12/26 - 2/12/26', parserOpts)).toMatchObject({
      kind: 'AMEND',
      oldStartDate: '2026-12-01',
      newStartDate: '2026-12-02',
    });

    expect(parseZaloLeaveCommand('huy Nguyễn Thị Chinh xnp 2/12/26', parserOpts)).toMatchObject({
      kind: 'CANCEL',
      startDate: '2026-12-02',
    });

    expect(
      parseZaloLeaveCommand('baocaongay tổ cảnh quan 2/12/26.\n- Bón phân', parserOpts),
    ).toMatchObject({
      kind: 'WORK_REPORT',
      teamHint: 'tổ cảnh quan',
      reportDate: '2026-12-02',
    });

    expect(
      parseZaloLeaveCommand('baocaongay Tổ Lái Máy Ngày 2/12/26\n- Cắt green', parserOpts),
    ).toMatchObject({
      kind: 'WORK_REPORT',
      teamHint: 'Tổ Lái Máy',
      reportDate: '2026-12-02',
    });

    expect(
      parseZaloLeaveCommand('baocaongay 2/12/26 Tổ Tưới:\n- Tưới tee', parserOpts),
    ).toMatchObject({
      kind: 'WORK_REPORT',
      teamHint: 'Tổ Tưới',
      reportDate: '2026-12-02',
    });

    expect(
      parseZaloLeaveCommand('kehoachngay Tổ Tưới 3 /12/26\n- Hương: Tưới đồi 1-4', parserOpts),
    ).toMatchObject({
      kind: 'DAILY_PLAN',
      teamHint: 'Tổ Tưới',
      planDate: '2026-12-03',
    });
  });

  it('parses multi-date compensatory leave xnb [name] [hours] [date], [hours] [date], ... with optional reason', () => {
    const fromScreenshot = parseZaloLeaveCommand(
      '@Bot Nghỉ phép xnb Nguyễn thị Lê 2.5 , 6/10/26 , 2,5 12/10/26 , 3h 3/11/26 ( NB 8 )',
      parserOpts,
    );
    expect(fromScreenshot).toEqual({
      kind: 'COMP_LEAVE',
      command: 'xnb',
      employeeRefs: ['Nguyễn thị Lê'],
      compHours: 2.5,
      startDate: '2026-10-06',
      endDate: '2026-10-06',
      session: 'MORNING',
      reason: '( NB 8 )',
      entries: [
        { compHours: 2.5, startDate: '2026-10-06', endDate: '2026-10-06', session: 'MORNING' },
        { compHours: 2.5, startDate: '2026-10-12', endDate: '2026-10-12', session: 'MORNING' },
        { compHours: 3, startDate: '2026-11-03', endDate: '2026-11-03', session: 'MORNING' },
      ],
    });

    const withoutReason = parseZaloLeaveCommand(
      'xnb Nguyễn Thị Lê 2.5 6/10/26, 2,5 12/10/26, 3h 3/11/26',
      parserOpts,
    );
    expect(withoutReason).toMatchObject({
      kind: 'COMP_LEAVE',
      employeeRefs: ['Nguyễn Thị Lê'],
      reason: 'Nghỉ bù 8h',
      entries: [
        { compHours: 2.5, startDate: '2026-10-06' },
        { compHours: 2.5, startDate: '2026-10-12' },
        { compHours: 3, startDate: '2026-11-03' },
      ],
    });

    const withExplicitReasonAndSessions = parseZaloLeaveCommand(
      'xnb Nguyễn Thị Lê 4 6/10/26 sáng, 4 7/10/26 chiều Lý do: Việc nhà',
      parserOpts,
    );
    expect(withExplicitReasonAndSessions).toMatchObject({
      kind: 'COMP_LEAVE',
      reason: 'Việc nhà',
      entries: [
        { compHours: 4, startDate: '2026-10-06', session: 'MORNING' },
        { compHours: 4, startDate: '2026-10-07', session: 'AFTERNOON' },
      ],
    });
  });

  it('expands 1, 2, and 3 semicolon-separated daily plan tasks to all 3 slots while preserving commas inside tasks', () => {
    const plan = parseZaloLeaveCommand(
      [
        'kehoachngay Tổ Lái Máy 3/12/26:',
        'Hương: Phun phân trên green 18 hố, 4 green tập, vườn ươm 13',
        'Công, Thiết: Cắt green 18 hố, 4 green tập; Cào mép bunker hố 1-18',
        'Minh, An: Cắt green; Cắt bc35 sườn hồ; Cào mép bunker',
      ].join('\n'),
      parserOpts,
    );
    expect(plan).toEqual({
      kind: 'DAILY_PLAN',
      command: 'kehoachngay',
      teamHint: 'Tổ Lái Máy',
      planDate: '2026-12-03',
      rows: [
        {
          employeeRef: 'Hương',
          task1: 'Phun phân trên green 18 hố, 4 green tập, vườn ươm 13',
          task2: 'Phun phân trên green 18 hố, 4 green tập, vườn ươm 13',
          task3: 'Phun phân trên green 18 hố, 4 green tập, vườn ươm 13',
          note: null,
        },
        {
          employeeRef: 'Công',
          task1: 'Cắt green 18 hố, 4 green tập',
          task2: 'Cào mép bunker hố 1-18',
          task3: 'Cào mép bunker hố 1-18',
          note: null,
        },
        {
          employeeRef: 'Thiết',
          task1: 'Cắt green 18 hố, 4 green tập',
          task2: 'Cào mép bunker hố 1-18',
          task3: 'Cào mép bunker hố 1-18',
          note: null,
        },
        {
          employeeRef: 'Minh',
          task1: 'Cắt green',
          task2: 'Cắt bc35 sườn hồ',
          task3: 'Cào mép bunker',
          note: null,
        },
        {
          employeeRef: 'An',
          task1: 'Cắt green',
          task2: 'Cắt bc35 sườn hồ',
          task3: 'Cào mép bunker',
          note: null,
        },
      ],
    });

    const planBs = parseZaloLeaveCommand(
      [
        'kehoachngaybs Tổ BVTV 3/12/26:',
        'Luật, Luyến: Phun thuốc phòng bệnh, giun đất trên fw; Bắt dế trên green, vườn ươm 4',
      ].join('\n'),
      parserOpts,
    );
    expect(planBs).toMatchObject({
      kind: 'DAILY_PLAN',
      command: 'kehoachngaybs',
      isSupplement: true,
      rows: [
        {
          employeeRef: 'Luật',
          task1: 'Phun thuốc phòng bệnh, giun đất trên fw',
          task2: 'Bắt dế trên green, vườn ươm 4',
          task3: 'Bắt dế trên green, vườn ươm 4',
        },
        {
          employeeRef: 'Luyến',
          task1: 'Phun thuốc phòng bệnh, giun đất trên fw',
          task2: 'Bắt dế trên green, vườn ươm 4',
          task3: 'Bắt dế trên green, vườn ươm 4',
        },
      ],
    });
  });

  it('supports "Cả ngày" / "1 ngày" and "Lý do" without colon on leave commands', () => {
    expect(
      parseZaloLeaveCommand('xnp Nguyễn Thị Chinh 3/12/26 cả ngày lý do Việc gia đình', parserOpts),
    ).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'Nguyễn Thị Chinh',
      startDate: '2026-12-03',
      endDate: '2026-12-03',
      session: 'FULL_DAY',
      reason: 'Việc gia đình',
    });

    expect(
      parseZaloLeaveCommand('xnp Nguyễn Thị Chinh 3/12/26 1 ngày Lý do - Cưới cháu', parserOpts),
    ).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'Nguyễn Thị Chinh',
      startDate: '2026-12-03',
      endDate: '2026-12-03',
      session: 'FULL_DAY',
      reason: 'Cưới cháu',
    });

    expect(
      parseZaloLeaveCommand('xnol Bùi Thị Hương 4/12/26 lý do việc cá nhân', parserOpts),
    ).toEqual({
      kind: 'PARSED',
      command: 'xnol',
      leaveType: 'UNPAID',
      employeeRef: 'Bùi Thị Hương',
      startDate: '2026-12-04',
      endDate: '2026-12-04',
      session: 'FULL_DAY',
      reason: 'việc cá nhân',
    });

    expect(
      parseZaloLeaveCommand('xnb Đỗ Văn Lợi 4h 13/12/26 Lý do cưới cháu', parserOpts),
    ).toMatchObject({
      kind: 'COMP_LEAVE',
      employeeRefs: ['Đỗ Văn Lợi'],
      compHours: 4,
      startDate: '2026-12-13',
      reason: 'cưới cháu',
    });
  });

  it('supports multiple non-consecutive dates separated by commas on leave commands (e.g. xnp Nguyễn Minh 11/12,13/12 lý do: bận việc nhà)', () => {
    expect(
      parseZaloLeaveCommand('xnp Nguyễn Minh 11/12/26,13/12/26 lý do: bận việc nhà', parserOpts),
    ).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'Nguyễn Minh',
      startDate: '2026-12-11',
      endDate: '2026-12-11',
      session: 'FULL_DAY',
      reason: 'bận việc nhà',
      dateRanges: [
        { startDate: '2026-12-11', endDate: '2026-12-11' },
        { startDate: '2026-12-13', endDate: '2026-12-13' },
      ],
    });

    expect(
      parseZaloLeaveCommand('xnp Nguyễn Minh 11/12/26, 13/12/26, 15/12/26 0,5 sáng lý do việc nhà', parserOpts),
    ).toMatchObject({
      kind: 'PARSED',
      session: 'MORNING',
      reason: 'việc nhà',
      dateRanges: [
        { startDate: '2026-12-11', endDate: '2026-12-11' },
        { startDate: '2026-12-13', endDate: '2026-12-13' },
        { startDate: '2026-12-15', endDate: '2026-12-15' },
      ],
    });

    expect(
      parseZaloLeaveCommand('xnp Nguyễn Minh 11/12/26-12/12/26, 15/12/26 cả ngày lý do bận việc', parserOpts),
    ).toMatchObject({
      kind: 'PARSED',
      session: 'FULL_DAY',
      dateRanges: [
        { startDate: '2026-12-11', endDate: '2026-12-12' },
        { startDate: '2026-12-15', endDate: '2026-12-15' },
      ],
    });

    // Weekly leave (xnt) still rejects multiple comma-separated dates
    expect(parseZaloLeaveCommand('xnt Nguyễn Minh 11/12/26,13/12/26', parserOpts).kind).toBe('INVALID_SYNTAX');
  });

  it('supports per-date sessions in one leave command (e.g. xnp Nguyễn Thị Chinh 11/12 0,5 Chiều, 12/12 0,5 Sáng Lý do : bận việc gia đình)', () => {
    expect(
      parseZaloLeaveCommand(
        '@Bot Nghỉ phép xnp Nguyễn Thị Chinh 11/12/26 0,5 Chiều, 12/12/26 0,5 Sáng Lý do : bận việc gia đình',
        { ...parserOpts, botNames: ['Bot Nghỉ phép'] },
      ),
    ).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'Nguyễn Thị Chinh',
      startDate: '2026-12-11',
      endDate: '2026-12-11',
      session: 'AFTERNOON',
      reason: 'bận việc gia đình',
      dateRanges: [
        { startDate: '2026-12-11', endDate: '2026-12-11', session: 'AFTERNOON' },
        { startDate: '2026-12-12', endDate: '2026-12-12', session: 'MORNING' },
      ],
    });

    // Mixed: first date has explicit session, second date omits session (defaults to FULL_DAY)
    expect(
      parseZaloLeaveCommand(
        'xnol Nguyễn Thị Chinh 11/12/26 0,5 Chiều, 12/12/26 Lý do: việc gia đình',
        parserOpts,
      ),
    ).toMatchObject({
      kind: 'PARSED',
      command: 'xnol',
      leaveType: 'UNPAID',
      session: 'AFTERNOON',
      dateRanges: [
        { startDate: '2026-12-11', endDate: '2026-12-11', session: 'AFTERNOON' },
        { startDate: '2026-12-12', endDate: '2026-12-12', session: 'FULL_DAY' },
      ],
    });

    // Same date with morning and afternoon sessions
    expect(
      parseZaloLeaveCommand(
        'xnp Nguyễn Thị Chinh 11/12/26 0,5 Sáng, 11/12/26 0,5 Chiều Lý do: bận việc',
        parserOpts,
      ),
    ).toMatchObject({
      kind: 'PARSED',
      dateRanges: [
        { startDate: '2026-12-11', endDate: '2026-12-11', session: 'MORNING' },
        { startDate: '2026-12-11', endDate: '2026-12-11', session: 'AFTERNOON' },
      ],
    });

    // Invalid session in one of the segments still produces INVALID_SYNTAX
    const badSeg = parseZaloLeaveCommand(
      'xnp Nguyễn Thị Chinh 11/12/26 0,5 Trưa, 12/12/26 0,5 Sáng Lý do: bận việc',
      parserOpts,
    );
    expect(badSeg.kind).toBe('INVALID_SYNTAX');
  });

  it('rejects kehoachngay / kehoachngaybs lines missing ":" between employee names and tasks', () => {
    const missingColon = parseZaloLeaveCommand(
      [
        'kehoachngay tổ cảnh quan 04/12/26',
        '-- giang + anh chiến + chị Lệ + chị tươi đánh bầu cây trúc mây sườn hồ 10.',
        '-- chị Thủy + chị thoa + chị Yến thu dọn cây trồng trước sảnh.',
      ].join('\n'),
      parserOpts,
    );
    expect(missingColon.kind).toBe('INVALID_SYNTAX');
    if (missingColon.kind === 'INVALID_SYNTAX') {
      expect(missingColon.message).toContain('Thiếu dấu ":"');
      expect(missingColon.message).toContain('Dòng 1');
      expect(missingColon.message).toContain('Dòng 2');
    }

    const missingColonBs = parseZaloLeaveCommand(
      ['kehoachngaybs Tổ BVTV 04/12/26', '- A Thủy phun thuốc giun'].join('\n'),
      parserOpts,
    );
    expect(missingColonBs.kind).toBe('INVALID_SYNTAX');
  });

  it('accepts comma/semicolon/period after "Lý do" and spelling "Lí do"', () => {
    const r1 = parseZaloLeaveCommand(
      '@Bot Nghỉ phép xnp Lưu Văn Công 8/12/26 cả ngày Lý do, đi khám bệnh',
      { ...parserOpts, botNames: ['Bot Nghỉ phép'] },
    );
    expect(r1).toMatchObject({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'Lưu Văn Công',
      startDate: '2026-12-08',
      endDate: '2026-12-08',
      session: 'FULL_DAY',
      reason: 'đi khám bệnh',
    });

    const r2 = parseZaloLeaveCommand(
      '@Bot Nghỉ phép xnp Trần Duy Huân 13/12/26 cả ngày Lý do, cưới cháu',
      { ...parserOpts, botNames: ['Bot Nghỉ phép'] },
    );
    expect(r2).toMatchObject({
      kind: 'PARSED',
      command: 'xnp',
      employeeRef: 'Trần Duy Huân',
      startDate: '2026-12-13',
      reason: 'cưới cháu',
    });

    const r3 = parseZaloLeaveCommand(
      '@Bot Nghỉ phép xnb Hoàng Văn Thiết 4 13/12/26 sáng Lý do , bận việc nhà',
      { ...parserOpts, botNames: ['Bot Nghỉ phép'] },
    );
    expect(r3).toMatchObject({
      kind: 'COMP_LEAVE',
      command: 'xnb',
      employeeRefs: ['Hoàng Văn Thiết'],
      compHours: 4,
      startDate: '2026-12-13',
      session: 'MORNING',
      reason: 'bận việc nhà',
    });

    const r4 = parseZaloLeaveCommand(
      'xnol Nguyễn Văn A 14/12/26 0,5 sáng Lí do; việc riêng',
      parserOpts,
    );
    expect(r4).toMatchObject({
      kind: 'PARSED',
      command: 'xnol',
      employeeRef: 'Nguyễn Văn A',
      reason: 'việc riêng',
    });

    // Empty reason after comma still fails
    const emptyReason = parseZaloLeaveCommand(
      'xnp Lưu Văn Công 8/12/26 cả ngày Lý do,',
      parserOpts,
    );
    expect(emptyReason.kind).toBe('INVALID_SYNTAX');
  });

  it('strips trailing punctuation from session tokens in huy and dc commands (e.g. "cả ngày.")', () => {
    expect(
      parseZaloLeaveCommand('huy Nguyễn Thị Thung xnp 29/12/26 cả ngày.', parserOpts),
    ).toEqual({
      kind: 'CANCEL',
      command: 'huy',
      employeeRef: 'Nguyễn Thị Thung',
      leaveType: 'ANNUAL',
      startDate: '2026-12-29',
      endDate: '2026-12-29',
      session: 'FULL_DAY',
    });

    expect(
      parseZaloLeaveCommand('huy Nguyễn Thị Thung xnp 29/12/26 0,5 sáng!', parserOpts),
    ).toMatchObject({
      kind: 'CANCEL',
      session: 'MORNING',
    });

    expect(
      parseZaloLeaveCommand('dc Nguyễn Thị Thung xnp 29/12/26 cả ngày. - 30/12/26 0,5 chiều.', parserOpts),
    ).toMatchObject({
      kind: 'AMEND',
      oldStartDate: '2026-12-29',
      oldSession: 'FULL_DAY',
      newStartDate: '2026-12-30',
      newSession: 'AFTERNOON',
    });
  });

  it('handles trailing punctuation, Unicode dashes/arrows, missing spaces, and colons across all commands', () => {
    // 1. Mention with period + hd/intro/tracuu with trailing punctuation
    expect(
      parseZaloLeaveCommand('@Bot Nghỉ phép. hd?', { ...parserOpts, botNames: ['Bot Nghỉ phép'] }),
    ).toEqual({ kind: 'HELP', command: 'hd' });
    expect(parseZaloLeaveCommand('hd!', parserOpts)).toEqual({ kind: 'HELP', command: 'hd' });
    expect(parseZaloLeaveCommand('intro.', parserOpts)).toEqual({ kind: 'INTRO', command: 'intro' });
    expect(parseZaloLeaveCommand('tracuu Nguyễn Nhật Minh.', parserOpts)).toEqual({
      kind: 'LOOKUP',
      command: 'tracuu',
      employeeRef: 'Nguyễn Nhật Minh',
    });
    expect(parseZaloLeaveCommand('tracuu: Nguyễn Nhật Minh?', parserOpts)).toEqual({
      kind: 'LOOKUP',
      command: 'tracuu',
      employeeRef: 'Nguyễn Nhật Minh',
    });

    // 2. Comma/colon after employee name, en-dash in date range, no space after dot before Lý do, missing space in 0,5sáng / 1/2 chiều
    expect(
      parseZaloLeaveCommand('xnp Nguyễn Thị Thung, 29/12/26–30/12/26 0,5sáng.Lý do – bận việc nhà.', parserOpts),
    ).toEqual({
      kind: 'PARSED',
      command: 'xnp',
      leaveType: 'ANNUAL',
      employeeRef: 'Nguyễn Thị Thung',
      startDate: '2026-12-29',
      endDate: '2026-12-30',
      session: 'MORNING',
      reason: 'bận việc nhà.',
    });
    expect(
      parseZaloLeaveCommand('xnol Nguyễn Thị Thung: (29/12/26) 1/2 chiều;Lý do: việc riêng', parserOpts),
    ).toMatchObject({
      kind: 'PARSED',
      employeeRef: 'Nguyễn Thị Thung',
      startDate: '2026-12-29',
      session: 'AFTERNOON',
      reason: 'việc riêng',
    });

    // 3. huy with comma after name, colon after type, trailing reason, exclamation mark
    expect(
      parseZaloLeaveCommand('huy Nguyễn Thị Thung, xnp: 29/12/26 cả ngày Lý do: đổi lịch', parserOpts),
    ).toEqual({
      kind: 'CANCEL',
      command: 'huy',
      employeeRef: 'Nguyễn Thị Thung',
      leaveType: 'ANNUAL',
      startDate: '2026-12-29',
      endDate: '2026-12-29',
      session: 'FULL_DAY',
    });
    expect(
      parseZaloLeaveCommand('huy Nguyễn Thị Thung xnp 29/12/26!', parserOpts),
    ).toMatchObject({
      kind: 'CANCEL',
      employeeRef: 'Nguyễn Thị Thung',
      startDate: '2026-12-29',
      session: null,
    });

    // 4. dc with Unicode en-dash / arrow and colon after type
    expect(
      parseZaloLeaveCommand('dc Nguyễn Thị Thung, xnp: 29/12/26 0,5sáng → 30/12/26 1/2 chiều!', parserOpts),
    ).toMatchObject({
      kind: 'AMEND',
      employeeRef: 'Nguyễn Thị Thung',
      oldStartDate: '2026-12-29',
      oldSession: 'MORNING',
      newStartDate: '2026-12-30',
      newSession: 'AFTERNOON',
    });
    expect(
      parseZaloLeaveCommand('dc Nguyễn Thị Thung xnp 29/12/26 – 30/12/26', parserOpts),
    ).toMatchObject({
      kind: 'AMEND',
      oldStartDate: '2026-12-29',
      newStartDate: '2026-12-30',
    });

    // 5. xnb with comma right after hours, comma after session before note
    expect(
      parseZaloLeaveCommand('xnb Nguyễn Thị Lê 4h, 29/12/26 sáng, việc gia đình', parserOpts),
    ).toMatchObject({
      kind: 'COMP_LEAVE',
      employeeRefs: ['Nguyễn Thị Lê'],
      compHours: 4,
      startDate: '2026-12-29',
      session: 'MORNING',
      reason: 'việc gia đình',
    });

    // 6. tc with colon after name, trailing exclamation on date, hyphen before work description
    expect(
      parseZaloLeaveCommand('tc Lưu Văn Công: 29/12/26! 17:00-20:00 - Sửa máy cắt', parserOpts),
    ).toMatchObject({
      kind: 'OVERTIME',
      employeeRefs: ['Lưu Văn Công'],
      workDate: '2026-12-29',
      startTime: '17:00',
      endTime: '20:00',
      hours: 3,
      workDescription: 'Sửa máy cắt',
    });

    // 7. baocaongay trailing period after percentage and exclamation in header
    expect(
      parseZaloLeaveCommand(
        'baocaongay Tổ Lái Máy 2/12/26!\n- Cắt green 18 hố, 90%.\n- Cào mép bunker, 80.\n- Vệ sinh | 95%.',
        parserOpts,
      ),
    ).toMatchObject({
      kind: 'WORK_REPORT',
      teamHint: 'Tổ Lái Máy',
      reportDate: '2026-12-02',
      doneItems: [
        { content: 'Cắt green 18 hố', completionPct: '90%' },
        { content: 'Cào mép bunker', completionPct: '80%' },
        { content: 'Vệ sinh', completionPct: '95%' },
      ],
    });
  });

  it('allows xnt, xnl/xl, xnbl/xbl, xnbt/xbt without reason while still requiring reason for xnp/xnol/xnbh/xnts/xnct', () => {
    for (const cmd of [
      'xnt Nguyễn Thị Chinh 29/12/26',
      'xnl Trần Thị Thơm 02/09/26',
      'xl Trần Thị Thơm 02/09/26 0,5 sáng',
      'xnbl Lưu Văn Công 20/11/26',
      'xbl Lưu Văn Công 20/11/26',
      'xnbt Hoàng Văn Thiết 20/11/26',
      'xbt Hoàng Văn Thiết 20/11/26',
    ]) {
      const parsed = parseZaloLeaveCommand(cmd, parserOpts);
      expect(parsed.kind).toBe('PARSED');
      if (parsed.kind === 'PARSED') {
        expect(parsed.reason).toBeNull();
      }
    }

    // Optional reason still preserved if supplied
    const withReason = parseZaloLeaveCommand('xnl Trần Thị Thơm 02/09/26 Lý do: Nghỉ lễ 2/9', parserOpts);
    expect(withReason).toMatchObject({
      kind: 'PARSED',
      leaveType: 'HOLIDAY',
      reason: 'Nghỉ lễ 2/9',
    });

    // These types MUST still require a reason
    for (const cmd of [
      'xnp Nguyễn Thị Chinh 29/12/26',
      'xnol Bùi Thị Hương 29/12/26',
      'xnbh Đỗ Thị Thủy 29/12/26',
      'xnts Nguyễn Thị Lê 29/12/26',
      'xnct Nguyễn Nhật Minh 29/12/26',
    ]) {
      const parsed = parseZaloLeaveCommand(cmd, parserOpts);
      expect(parsed.kind).toBe('INVALID_SYNTAX');
    }
  });

  it('requires full date (DD/MM/YY or DD/MM/YYYY) on all commands and rejects missing year clearly', () => {
    // Valid 2-digit and 4-digit year formats (including cross-year range)
    expect(parseZaloLeaveCommand('xnl Nguyễn Thị Chinh 1/1/27', parserOpts)).toMatchObject({
      kind: 'PARSED',
      leaveType: 'HOLIDAY',
      startDate: '2027-01-01',
      endDate: '2027-01-01',
    });
    expect(parseZaloLeaveCommand('xnt Nguyễn Thị Chinh 01/01/2027', parserOpts)).toMatchObject({
      kind: 'PARSED',
      leaveType: 'WEEKLY',
      startDate: '2027-01-01',
      endDate: '2027-01-01',
    });
    expect(
      parseZaloLeaveCommand('xnp Nguyễn Thị Chinh 30/12/26-2/1/27 Lý do: Nghỉ Tết Dương', parserOpts),
    ).toMatchObject({
      kind: 'PARSED',
      leaveType: 'ANNUAL',
      startDate: '2026-12-30',
      endDate: '2027-01-02',
    });

    // Reject missing year across every command type with clear "thiếu năm" error
    const missingYearCases = [
      'xnt Nguyễn Thị Chinh 1/1',
      'xnp Nguyễn Thị Chinh 20/11 Lý do: Việc nhà',
      'xnp Nguyễn Thị Chinh 30/12/26-2/1 Lý do: Tết',
      'xnl Nguyễn Thị Chinh 1/1',
      'xnb Nguyễn Thị Lê 4 1/1',
      'tc Lưu Văn Công 1/1 17h-21h Trực Tết',
      'huy Nguyễn Thị Chinh xnp 1/1',
      'dc Nguyễn Thị Chinh xnp 25/12/26 - 1/1',
      'bc 1/1\n- Cắt green',
      'baocaongay Tổ Máy 1/1:\n- Cắt green',
      'kh 1/1\nMinh: Cắt green',
    ];
    for (const cmd of missingYearCases) {
      const res = parseZaloLeaveCommand(cmd, parserOpts);
      expect(res.kind, `Expected INVALID_SYNTAX for "${cmd}"`).toBe('INVALID_SYNTAX');
      if (res.kind === 'INVALID_SYNTAX') {
        expect(res.message, `Expected "thiếu năm" in message for "${cmd}"`).toContain('thiếu năm');
      }
    }

    // Reject out-of-range year
    const badYear = parseZaloLeaveCommand('xnl Nguyễn Thị Chinh 1/1/1999', parserOpts);
    expect(badYear.kind).toBe('INVALID_SYNTAX');

    // bc and kh without any date still default cleanly to today / tomorrow
    const bcNoDate = parseZaloLeaveCommand('bc Tổ Máy\n- Cắt green', parserOpts);
    expect(bcNoDate).toMatchObject({
      kind: 'WORK_REPORT',
      teamHint: 'Tổ Máy',
      reportDate: '2026-11-18',
    });
    const khNoDate = parseZaloLeaveCommand('kh Tổ Máy\nMinh: Cắt green', parserOpts);
    expect(khNoDate).toMatchObject({
      kind: 'DAILY_PLAN',
      teamHint: 'Tổ Máy',
      planDate: '2026-11-19',
    });
  });
});
