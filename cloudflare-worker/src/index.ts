export interface Env {
  DB: D1Database;
  /**
   * Single fallback webhook secret configured in Zalo Bot `setWebhook(secret_token)`.
   * Set via: `npx wrangler secret put WEBHOOK_SECRET`
   */
  WEBHOOK_SECRET?: string;
  /**
   * Optional JSON map of per-bot webhook secrets keyed by `botCode`:
   * e.g. `{"bao-duong":"secret-1","test":"secret-2"}`.
   * Set via: `npx wrangler secret put WEBHOOK_SECRETS_JSON`
   */
  WEBHOOK_SECRETS_JSON?: string;
  /**
   * Bearer token used by the local/cloud Bot_BaoDuong Node.js server to pull and ack events.
   * Set via: `npx wrangler secret put RELAY_API_KEY`
   */
  RELAY_API_KEY: string;
  /**
   * Optional Render Free backend health URL kept awake by the 10-minute cron trigger
   * and poked immediately when a new Zalo webhook arrives.
   * Example: `https://bot-baoduong-api.onrender.com/api/health`
   * Set via: `npx wrangler secret put BACKEND_HEALTH_URL` (or `[vars]` in wrangler.toml).
   */
  BACKEND_HEALTH_URL?: string;
}

async function pingBackendHealth(env: Env): Promise<void> {
  const healthUrl = env.BACKEND_HEALTH_URL?.trim();
  if (!healthUrl) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    await fetch(healthUrl, {
      method: 'GET',
      headers: { 'User-Agent': 'bot-bao-duong-relay-keepalive/1.0' },
      signal: controller.signal,
    });
  } catch {
    // Keep-alive probe is best-effort; never fail webhook receipt or cron
  } finally {
    clearTimeout(timer);
  }
}

interface PendingEventRow {
  id: number;
  bot_code: string | null;
  payload_json: string;
  received_at: string;
}

function constantTimeEquals(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const maxLen = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function resolveExpectedWebhookSecret(env: Env, botCode: string | null): string | null {
  if (botCode && env.WEBHOOK_SECRETS_JSON?.trim()) {
    try {
      const parsed = JSON.parse(env.WEBHOOK_SECRETS_JSON) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        const direct = parsed[botCode];
        if (typeof direct === 'string' && direct.trim().length > 0) {
          return direct.trim();
        }
        const lowerTarget = botCode.toLowerCase();
        for (const [k, v] of Object.entries(parsed)) {
          if (k.toLowerCase() === lowerTarget && typeof v === 'string' && v.trim().length > 0) {
            return v.trim();
          }
        }
      }
    } catch {
      // Ignore malformed JSON and fall back to WEBHOOK_SECRET
    }
  }
  const fallback = env.WEBHOOK_SECRET?.trim();
  return fallback && fallback.length > 0 ? fallback : null;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function isAuthorizedRelay(request: Request, env: Env): boolean {
  const expected = env.RELAY_API_KEY?.trim();
  if (!expected) return false;
  const auth = request.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return false;
  const provided = auth.slice('Bearer '.length).trim();
  return provided.length > 0 && constantTimeEquals(provided, expected);
}

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(pingBackendHealth(env));
  },

  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';

    // 1. Health check
    if (request.method === 'GET' && pathname === '/health') {
      try {
        const row = await env.DB.prepare('SELECT COUNT(*) AS count FROM pending_events').first<{
          count: number;
        }>();
        return jsonResponse({ ok: true, pendingCount: row?.count ?? 0 });
      } catch (err) {
        return jsonResponse(
          { ok: false, error: err instanceof Error ? err.message : 'DB error' },
          500,
        );
      }
    }

    // 2. Zalo Webhook receiver: POST /webhook or POST /webhook/:botCode
    if (request.method === 'POST' && (pathname === '/webhook' || pathname.startsWith('/webhook/'))) {
      let botCode: string | null = null;
      if (pathname.startsWith('/webhook/')) {
        try {
          const decoded = decodeURIComponent(pathname.slice('/webhook/'.length)).trim();
          botCode = decoded.length > 0 ? decoded : null;
        } catch {
          return jsonResponse({ ok: false, error: 'Invalid botCode path' }, 400);
        }
      }

      const expectedSecret = resolveExpectedWebhookSecret(env, botCode);
      if (!expectedSecret) {
        return jsonResponse({ ok: false, error: 'WEBHOOK_SECRET not configured' }, 503);
      }

      const providedSecret = request.headers.get('X-Bot-Api-Secret-Token')?.trim() ?? '';
      if (!providedSecret || !constantTimeEquals(providedSecret, expectedSecret)) {
        return jsonResponse({ ok: false, error: 'Forbidden' }, 403);
      }

      let rawBody: string;
      try {
        rawBody = await request.text();
        // Validate JSON so malformed probes are rejected cleanly
        const parsed = JSON.parse(rawBody) as { event_name?: unknown };
        if (!parsed || typeof parsed !== 'object' || typeof parsed.event_name !== 'string') {
          return jsonResponse({ ok: false, error: 'Invalid webhook payload' }, 400);
        }
      } catch {
        return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
      }

      const receivedAt = new Date().toISOString();
      await env.DB.prepare(
        'INSERT INTO pending_events (bot_code, payload_json, received_at) VALUES (?, ?, ?)',
      )
        .bind(botCode, rawBody, receivedAt)
        .run();

      // Best-effort instant wake-up for Render Free backend if it happened to sleep
      ctx.waitUntil(pingBackendHealth(env));

      return jsonResponse({ ok: true }, 200);
    }

    // 3. Pull pending events for local Bot_HRMB server: GET /relay/events?limit=50
    if (request.method === 'GET' && pathname === '/relay/events') {
      if (!isAuthorizedRelay(request, env)) {
        return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
      }

      const limitParam = Number(url.searchParams.get('limit') ?? '50');
      const limit = Number.isFinite(limitParam) ? Math.min(100, Math.max(1, Math.floor(limitParam))) : 50;

      const { results } = await env.DB.prepare(
        'SELECT id, bot_code, payload_json, received_at FROM pending_events ORDER BY id ASC LIMIT ?',
      )
        .bind(limit)
        .all<PendingEventRow>();

      const events = (results ?? []).map((row) => {
        let payload: unknown = null;
        try {
          payload = JSON.parse(row.payload_json);
        } catch {
          payload = null;
        }
        return {
          id: row.id,
          botCode: row.bot_code,
          payload,
          receivedAt: row.received_at,
        };
      });

      return jsonResponse({ ok: true, events });
    }

    // 4. Acknowledge & delete persisted events: POST /relay/ack
    if (request.method === 'POST' && pathname === '/relay/ack') {
      if (!isAuthorizedRelay(request, env)) {
        return jsonResponse({ ok: false, error: 'Unauthorized' }, 401);
      }

      let body: { ids?: unknown };
      try {
        body = (await request.json()) as { ids?: unknown };
      } catch {
        return jsonResponse({ ok: false, error: 'Invalid JSON body' }, 400);
      }

      const ids = Array.isArray(body.ids)
        ? body.ids.filter((x): x is number => typeof x === 'number' && Number.isInteger(x) && x > 0)
        : [];

      if (ids.length === 0) {
        return jsonResponse({ ok: true, deleted: 0 });
      }

      // D1 supports up to 100 bound parameters per query; chunk safely by 50
      let deleted = 0;
      for (let i = 0; i < ids.length; i += 50) {
        const chunk = ids.slice(i, i + 50);
        const placeholders = chunk.map(() => '?').join(', ');
        const res = await env.DB.prepare(
          `DELETE FROM pending_events WHERE id IN (${placeholders})`,
        )
          .bind(...chunk)
          .run();
        deleted += res.meta?.changes ?? 0;
      }

      return jsonResponse({ ok: true, deleted });
    }

    return jsonResponse({ ok: false, error: 'Not Found' }, 404);
  },
};
