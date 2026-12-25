import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { ZaloRelayPuller } from '../src/integrations/zalo/zalo.relay-puller.js';
import { createTestContext, type TestContext } from './helpers.js';

describe('ZaloRelayPuller – 24/7 Cloudflare Worker Relay', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('pulls buffered events, persists to zalo_inbox_events, acks relay, and triggers worker', async () => {
    ctx = await createTestContext();
    const triggerSpy = vi
      .spyOn(ctx.container.integrations.zaloWorker, 'trigger')
      .mockResolvedValue(1);

    const calls: Array<{ url: string; method: string; auth: string | null; body?: unknown }> = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');

      if (method === 'GET' && url.includes('/relay/events')) {
        calls.push({ url, method, auth });
        return new Response(
          JSON.stringify({
            ok: true,
            events: [
              {
                id: 101,
                botCode: null,
                receivedAt: '2026-11-18T01:00:00.000Z',
                payload: {
                  event_name: 'message.text.received',
                  message: {
                    message_id: 'msg-overnight-1',
                    chat: { id: 'group-1', chat_type: 'GROUP' },
                    from: { id: 'user-1', display_name: 'Nguyen Van A' },
                    text: '@Bot nghi tuan sang mai',
                  },
                },
              },
              {
                id: 102,
                botCode: null,
                receivedAt: '2026-11-18T01:05:00.000Z',
                payload: {
                  event_name: 'message.text.received',
                  message: {
                    message_id: 'msg-overnight-2',
                    chat: { id: 'group-1', chat_type: 'GROUP' },
                    from: { id: 'user-2', display_name: 'Tran Thi B' },
                    text: '@Bot nghi phep chieu thu 6',
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (method === 'POST' && url.endsWith('/relay/ack')) {
        const parsed = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ url, method, auth, body: parsed });
        // Verify events are already in SQLite BEFORE ack is called
        expect(await ctx!.container.repositories.zaloInbox.listAll()).toHaveLength(2);
        return new Response(JSON.stringify({ ok: true, deleted: 2 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      throw new Error(`Unexpected fetch: ${method} ${url}`);
    });

    const puller = new ZaloRelayPuller(
      ctx.container.repositories.zaloInbox,
      ctx.container.integrations.zaloWorker,
      ctx.container.integrations.zaloBotManager,
      ctx.container.clock,
      {
        relayUrl: 'https://relay.example.workers.dev/',
        apiKey: 'super-secret-relay-key',
        pollIntervalMs: 5000,
        maxAttempts: 5,
        fetchImpl: mockFetch,
      },
    );

    const count = await puller.pullOnce();
    expect(count).toBe(2);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      url: 'https://relay.example.workers.dev/relay/events?limit=50',
      method: 'GET',
      auth: 'Bearer super-secret-relay-key',
    });
    expect(calls[1]).toMatchObject({
      url: 'https://relay.example.workers.dev/relay/ack',
      method: 'POST',
      auth: 'Bearer super-secret-relay-key',
      body: { ids: [101, 102] },
    });
    expect(triggerSpy).toHaveBeenCalledTimes(1);

    const stored = await ctx.container.repositories.zaloInbox.listAll();
    expect(stored.map((e) => e.sourceMessageId)).toEqual(['msg-overnight-1', 'msg-overnight-2']);
    expect(stored.every((e) => e.source === 'WEBHOOK')).toBe(true);
  });

  it('deduplicates already-persisted events if relay re-delivers them and still acks', async () => {
    ctx = await createTestContext();
    const triggerSpy = vi
      .spyOn(ctx.container.integrations.zaloWorker, 'trigger')
      .mockResolvedValue(0);

    // Pre-insert msg-dup-1 as if a previous pull crashed before ack
    await ctx.container.repositories.zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dup-1',
      zaloChatId: 'group-1',
      zaloUserId: 'user-1',
      payload: { event_name: 'message.text.received' },
      maxAttempts: 5,
      nowIso: ctx.container.clock.now().toISOString(),
    });

    let ackedIds: number[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/relay/events')) {
        return new Response(
          JSON.stringify({
            ok: true,
            events: [
              {
                id: 55,
                botCode: null,
                payload: {
                  event_name: 'message.text.received',
                  message: {
                    message_id: 'msg-dup-1',
                    chat: { id: 'group-1', chat_type: 'GROUP' },
                    from: { id: 'user-1' },
                    text: 'duplicate',
                  },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/relay/ack')) {
        ackedIds = (JSON.parse(String(init?.body)) as { ids: number[] }).ids;
        return new Response(JSON.stringify({ ok: true, deleted: 1 }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const puller = new ZaloRelayPuller(
      ctx.container.repositories.zaloInbox,
      ctx.container.integrations.zaloWorker,
      ctx.container.integrations.zaloBotManager,
      ctx.container.clock,
      {
        relayUrl: 'https://relay.example.workers.dev',
        apiKey: 'super-secret-relay-key',
        pollIntervalMs: 5000,
        maxAttempts: 5,
        fetchImpl: mockFetch,
      },
    );

    await puller.pullOnce();
    expect(await ctx.container.repositories.zaloInbox.listAll()).toHaveLength(1);
    expect(ackedIds).toEqual([55]);
    expect(triggerSpy).not.toHaveBeenCalled();
  });

  it('validates ZALO_RELAY_URL and ZALO_RELAY_API_KEY pairing in loadConfig', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        ZALO_RELAY_URL: 'https://relay.example.workers.dev',
      }),
    ).toThrow(/ZALO_RELAY_API_KEY/);

    expect(() =>
      loadConfig({
        NODE_ENV: 'test',
        ZALO_RELAY_API_KEY: 'super-secret-relay-key',
      }),
    ).toThrow(/ZALO_RELAY_URL/);

    const valid = loadConfig({
      NODE_ENV: 'test',
      ZALO_RELAY_URL: 'https://relay.example.workers.dev/',
      ZALO_RELAY_API_KEY: 'super-secret-relay-key',
    });
    expect(valid.zalo.relayUrl).toBe('https://relay.example.workers.dev');
    expect(valid.zalo.relayApiKey).toBe('super-secret-relay-key');
  });

  it('skips unknown botCode events without misrouting them to default bot while still acking relay', async () => {
    ctx = await createTestContext();
    const triggerSpy = vi
      .spyOn(ctx.container.integrations.zaloWorker, 'trigger')
      .mockResolvedValue(0);

    let ackedIds: number[] = [];
    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/relay/events')) {
        return new Response(
          JSON.stringify({
            ok: true,
            events: [
              {
                id: 901,
                botCode: 'non-existent-bot',
                payload: {
                  event_name: 'message.text.received',
                  message: {
                    message_id: 'msg-unknown-bot-1',
                    chat: { id: 'group-1', chat_type: 'GROUP' },
                    from: { id: 'user-1' },
                    text: 'intro',
                  },
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/relay/ack')) {
        ackedIds = (JSON.parse(String(init?.body)) as { ids: number[] }).ids;
        return new Response(JSON.stringify({ ok: true, deleted: 1 }), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    const puller = new ZaloRelayPuller(
      ctx.container.repositories.zaloInbox,
      ctx.container.integrations.zaloWorker,
      ctx.container.integrations.zaloBotManager,
      ctx.container.clock,
      {
        relayUrl: 'https://relay.example.workers.dev',
        apiKey: 'super-secret-relay-key',
        pollIntervalMs: 5000,
        maxAttempts: 5,
        fetchImpl: mockFetch,
      },
    );

    const count = await puller.pullOnce();
    expect(count).toBe(1);
    expect(await ctx.container.repositories.zaloInbox.listAll()).toHaveLength(0);
    expect(ackedIds).toEqual([901]);
    expect(triggerSpy).not.toHaveBeenCalled();
  });
});
