import { createSign } from 'node:crypto';
import {
  GoogleSheetsApiError,
  type GoogleSheetsClientPort,
  type SheetValueRange,
} from './google-sheets.types.js';

const GOOGLE_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const GOOGLE_SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

export interface GoogleSheetsClientOptions {
  serviceAccountEmail: string;
  privateKey: string;
  timeoutMs?: number;
  maxRetries?: number;
  baseRetryDelayMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  nowMs?: () => number;
}

function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export class GoogleSheetsClient implements GoogleSheetsClientPort {
  private readonly serviceAccountEmail: string;
  private readonly privateKey: string;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseRetryDelayMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly nowMs: () => number;

  private cachedToken: { token: string; expiresAtMs: number } | null = null;

  constructor(options: GoogleSheetsClientOptions) {
    this.serviceAccountEmail = options.serviceAccountEmail;
    this.privateKey = options.privateKey;
    this.timeoutMs = options.timeoutMs ?? 15000;
    this.maxRetries = options.maxRetries ?? 3;
    this.baseRetryDelayMs = options.baseRetryDelayMs ?? 400;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.nowMs = options.nowMs ?? (() => Date.now());
  }

  async getSpreadsheetSheets(spreadsheetId: string): Promise<string[]> {
    const encodedId = encodeURIComponent(spreadsheetId);
    const data = await this.requestJson<{
      sheets?: Array<{ properties?: { title?: string } }>;
    }>('GET', `${GOOGLE_SHEETS_API_BASE}/${encodedId}?fields=sheets.properties.title`);
    return (data.sheets ?? [])
      .map((s) => s.properties?.title)
      .filter((t): t is string => typeof t === 'string' && t.length > 0);
  }

  async addSheets(spreadsheetId: string, titles: string[]): Promise<void> {
    if (titles.length === 0) return;
    const encodedId = encodeURIComponent(spreadsheetId);
    await this.requestJson('POST', `${GOOGLE_SHEETS_API_BASE}/${encodedId}:batchUpdate`, {
      requests: titles.map((title) => ({
        addSheet: {
          properties: { title },
        },
      })),
    });
  }

  async clearRanges(spreadsheetId: string, ranges: string[]): Promise<void> {
    if (ranges.length === 0) return;
    const encodedId = encodeURIComponent(spreadsheetId);
    await this.requestJson('POST', `${GOOGLE_SHEETS_API_BASE}/${encodedId}/values:batchClear`, {
      ranges,
    });
  }

  async batchUpdateValues(spreadsheetId: string, data: SheetValueRange[]): Promise<void> {
    if (data.length === 0) return;
    const encodedId = encodeURIComponent(spreadsheetId);
    await this.requestJson('POST', `${GOOGLE_SHEETS_API_BASE}/${encodedId}/values:batchUpdate`, {
      valueInputOption: 'USER_ENTERED',
      data,
    });
  }

  private createJwtAssertion(): string {
    const iat = Math.floor(this.nowMs() / 1000);
    const exp = iat + 3600;
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const payload = base64UrlEncode(
      JSON.stringify({
        iss: this.serviceAccountEmail,
        scope: GOOGLE_SHEETS_SCOPE,
        aud: GOOGLE_OAUTH_TOKEN_URL,
        iat,
        exp,
      }),
    );
    const signingInput = `${header}.${payload}`;
    try {
      const signer = createSign('RSA-SHA256');
      signer.update(signingInput);
      signer.end();
      const signature = signer.sign(this.privateKey);
      return `${signingInput}.${base64UrlEncode(signature)}`;
    } catch (err) {
      throw new GoogleSheetsApiError(
        'Không thể ký chứng thực Service Account (kiểm tra lại GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).',
        { retryable: false, cause: err },
      );
    }
  }

  private async getAccessToken(): Promise<string> {
    const now = this.nowMs();
    if (this.cachedToken && this.cachedToken.expiresAtMs - 60_000 > now) {
      return this.cachedToken.token;
    }

    const assertion = this.createJwtAssertion();
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString();

    const response = await this.executeWithRetry(GOOGLE_OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });

    const parsed = (await response.json()) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };

    if (!parsed.access_token) {
      throw new GoogleSheetsApiError('Xác thực Google OAuth thất bại: không nhận được access token.', {
        statusCode: response.status,
        retryable: false,
      });
    }

    const ttlMs = Math.max(60, parsed.expires_in ?? 3600) * 1000;
    this.cachedToken = {
      token: parsed.access_token,
      expiresAtMs: this.nowMs() + ttlMs,
    };
    return parsed.access_token;
  }

  private async requestJson<T = unknown>(
    method: 'GET' | 'POST',
    url: string,
    payload?: unknown,
  ): Promise<T> {
    const token = await this.getAccessToken();
    const response = await this.executeWithRetry(url, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    });

    return (await response.json()) as T;
  }

  private async executeWithRetry(url: string, init: RequestInit): Promise<Response> {
    let lastError: GoogleSheetsApiError | null = null;

    for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await this.fetchImpl(url, {
          ...init,
          signal: controller.signal,
        });

        if (res.ok) {
          return res;
        }

        const retryable = res.status === 429 || res.status >= 500;
        if (res.status === 401 || res.status === 403) {
          if (res.status === 401) {
            this.cachedToken = null;
          }
          throw new GoogleSheetsApiError(
            `Google Sheets API từ chối truy cập (HTTP ${res.status}). Kiểm tra quyền Editor của Service Account.`,
            { statusCode: res.status, retryable: false },
          );
        }

        const safeErrorText = await res.text().catch(() => '');
        const summary = safeErrorText ? ` (${safeErrorText.slice(0, 120)})` : '';
        lastError = new GoogleSheetsApiError(
          `Lỗi Google Sheets API HTTP ${res.status}${summary}`,
          { statusCode: res.status, retryable },
        );

        if (!retryable || attempt === this.maxRetries) {
          throw lastError;
        }
      } catch (err) {
        if (err instanceof GoogleSheetsApiError) {
          if (!err.retryable || attempt === this.maxRetries) {
            throw err;
          }
          lastError = err;
        } else {
          const isTimeout = err instanceof Error && err.name === 'AbortError';
          lastError = new GoogleSheetsApiError(
            isTimeout
              ? 'Kết nối Google Sheets API quá thời gian chờ.'
              : 'Lỗi kết nối mạng tới Google Sheets API.',
            { retryable: true, cause: err },
          );
          if (attempt === this.maxRetries) {
            throw lastError;
          }
        }
      } finally {
        clearTimeout(timeout);
      }

      const delayMs = this.baseRetryDelayMs * 2 ** (attempt - 1);
      await this.sleep(delayMs);
    }

    throw lastError ?? new GoogleSheetsApiError('Đồng bộ Google Sheets thất bại.', { retryable: false });
  }
}
