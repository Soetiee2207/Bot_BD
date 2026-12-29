import type { HrmSnapshotResponse, SyncEventEnvelope } from './hrm-sync.types.js';

export interface HrmSyncClientConfig {
  baseUrl: string;
  secret: string;
  departmentCode?: string;
  timeoutMs?: number;
}

export class HrmSyncClient {
  private readonly baseUrl: string;
  private readonly secret: string;
  private readonly timeoutMs: number;

  constructor(config: HrmSyncClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.secret = config.secret;
    this.timeoutMs = config.timeoutMs ?? 12_000;
  }

  async pushBatch(events: SyncEventEnvelope[]): Promise<{
    ok: boolean;
    status: number;
    results?: Array<{ eventId: string; status: string; message?: string }>;
    error?: string;
  }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const resp = await fetch(`${this.baseUrl}/api/v1/integrations/bot-bd/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sync-Secret': this.secret,
          'X-Sync-Origin': 'BOT_BAODUONG',
          'X-Sync-Event-Id': events[0]?.eventId ?? '',
        },
        body: JSON.stringify({ events }),
        signal: controller.signal,
      });
      const text = await resp.text();
      let json: Record<string, unknown> | null = null;
      try {
        json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      } catch {
        json = null;
      }
      if (!resp.ok) {
        return {
          ok: false,
          status: resp.status,
          error:
            (json?.error as { message?: string } | undefined)?.message ??
            (text.slice(0, 300) || `HTTP ${resp.status}`),
        };
      }
      const data = json?.data as
        | { results?: Array<{ eventId: string; status: string; message?: string }> }
        | undefined;
      return { ok: true, status: resp.status, results: data?.results };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async fetchSnapshot(params: { from: string; to: string }): Promise<HrmSnapshotResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const qs = new URLSearchParams({ from: params.from, to: params.to });
      const resp = await fetch(`${this.baseUrl}/api/v1/integrations/bot-bd/snapshot?${qs.toString()}`, {
        method: 'GET',
        headers: {
          'X-Sync-Secret': this.secret,
          'X-Sync-Origin': 'BOT_BAODUONG',
        },
        signal: controller.signal,
      });
      if (!resp.ok) {
        const body = await resp.text();
        throw new Error(`HRM snapshot HTTP ${resp.status}: ${body.slice(0, 300)}`);
      }
      const json = (await resp.json()) as { data?: HrmSnapshotResponse };
      if (!json.data) {
        throw new Error('HRM snapshot returned empty data');
      }
      return json.data;
    } finally {
      clearTimeout(timer);
    }
  }
}
