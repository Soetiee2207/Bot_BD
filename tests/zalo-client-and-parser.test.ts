import { describe, expect, it, vi } from 'vitest';
import { ZaloApiError, ZaloBotClient, redactBotToken } from '../src/integrations/zalo/zalo.client.js';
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
    const weekly = parseZaloLeaveCommand('@Bot quản lý lịch nghỉ /xnt NV001 20/11 Sáng', parserOpts);
    expect(weekly).toEqual({
      kind: 'PARSED',
      command: '/xnt',
      leaveType: 'WEEKLY',
      employeeCode: 'NV001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'MORNING',
      reason: null,
    });

    const annualSingle = parseZaloLeaveCommand(
      '@bot.MVfRUxHu /xnp NV001 20/11 Sáng Lý do: Việc gia đình',
      parserOpts,
    );
    expect(annualSingle).toEqual({
      kind: 'PARSED',
      command: '/xnp',
      leaveType: 'ANNUAL',
      employeeCode: 'NV001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'MORNING',
      reason: 'Việc gia đình',
    });

    const annualRange = parseZaloLeaveCommand(
      '/xnp NV001 25/11-28/11 Cả ngày Lý do: Họp mặt @Khách hàng',
      parserOpts,
    );
    expect(annualRange).toEqual({
      kind: 'PARSED',
      command: '/xnp',
      leaveType: 'ANNUAL',
      employeeCode: 'NV001',
      startDate: '2026-11-25',
      endDate: '2026-11-28',
      session: 'FULL_DAY',
      reason: 'Họp mặt @Khách hàng',
    });

    const unpaid = parseZaloLeaveCommand('/xnol NV001 20/11 Lý do: Việc cá nhân', parserOpts);
    expect(unpaid).toEqual({
      kind: 'PARSED',
      command: '/xnol',
      leaveType: 'UNPAID',
      employeeCode: 'NV001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'FULL_DAY',
      reason: 'Việc cá nhân',
    });

    const comp = parseZaloLeaveCommand('/xnb NV001 20/11/2026 Lý do: Làm thêm cuối tuần', parserOpts);
    expect(comp).toEqual({
      kind: 'PARSED',
      command: '/xnb',
      leaveType: 'COMPENSATORY',
      employeeCode: 'NV001',
      startDate: '2026-11-20',
      endDate: '2026-11-20',
      session: 'FULL_DAY',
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

  it('rejects invalid dates, missing reason, and invalid sessions with helpful syntax guidance', () => {
    const badDate = parseZaloLeaveCommand('/xnt NV001 31/02 Sáng', parserOpts);
    expect(badDate.kind).toBe('INVALID_SYNTAX');

    const badRange = parseZaloLeaveCommand('/xnp NV001 28/11-25/11 Cả ngày Lý do: Test', parserOpts);
    expect(badRange.kind).toBe('INVALID_SYNTAX');

    const missingReason = parseZaloLeaveCommand('/xnp NV001 20/11 Sáng', parserOpts);
    expect(missingReason.kind).toBe('INVALID_SYNTAX');

    const emptyReason = parseZaloLeaveCommand('/xnol NV001 20/11 Lý do:   ', parserOpts);
    expect(emptyReason.kind).toBe('INVALID_SYNTAX');

    const fullDayWeekly = parseZaloLeaveCommand('/xnt NV001 20/11 Cả ngày', parserOpts);
    expect(fullDayWeekly.kind).toBe('INVALID_SYNTAX');

    const badSession = parseZaloLeaveCommand('/xnp NV001 20/11 Tối Lý do: Test', parserOpts);
    expect(badSession.kind).toBe('INVALID_SYNTAX');
  });
});
