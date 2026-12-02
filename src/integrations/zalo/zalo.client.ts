import type {
  ZaloApiResponse,
  ZaloClientPort,
  ZaloDeleteWebhookResult,
  ZaloGetMeResult,
  ZaloSendMessageParams,
  ZaloSendMessageResult,
  ZaloWebhookEvent,
} from './zalo.types.js';

export const ZALO_MAX_POLLING_TIMEOUT_SECONDS = 25;
export const ZALO_DEFAULT_POLLING_TIMEOUT_SECONDS = 20;
export const ZALO_MAX_MESSAGE_LENGTH = 2000;

/**
 * Splits a long reply into Zalo-safe chunks (`<= maxLength`), breaking on line
 * boundaries whenever possible so long daily plans/reports are never truncated.
 */
export function splitZaloMessageChunks(
  text: string,
  maxLength = ZALO_MAX_MESSAGE_LENGTH,
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= maxLength) return [trimmed];

  const chunks: string[] = [];
  let current = '';

  const pushCurrent = () => {
    if (current.trim().length > 0) {
      chunks.push(current.trim());
    }
    current = '';
  };

  for (const line of trimmed.split('\n')) {
    if (line.length > maxLength) {
      pushCurrent();
      for (let i = 0; i < line.length; i += maxLength) {
        chunks.push(line.slice(i, i + maxLength));
      }
      continue;
    }

    const candidate = current.length === 0 ? line : `${current}\n${line}`;
    if (candidate.length <= maxLength) {
      current = candidate;
    } else {
      pushCurrent();
      current = line;
    }
  }

  pushCurrent();
  return chunks;
}

export function redactBotToken(input: string, token?: string | null): string {
  let out = input;
  if (token && token.length > 0) {
    out = out.split(token).join('[REDACTED_TOKEN]');
  }
  return out.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED_TOKEN]');
}

export class ZaloApiError extends Error {
  readonly statusCode?: number;
  readonly errorCode?: number;
  readonly retryable: boolean;

  constructor(
    message: string,
    opts: { statusCode?: number; errorCode?: number; retryable: boolean; cause?: unknown },
  ) {
    super(message);
    this.name = 'ZaloApiError';
    this.statusCode = opts.statusCode;
    this.errorCode = opts.errorCode;
    this.retryable = opts.retryable;
    if (opts.cause !== undefined) {
      this.cause = opts.cause;
    }
  }
}

export interface ZaloBotClientOptions {
  token: string;
  baseUrl?: string;
  apiTimeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchImpl?: typeof fetch;
}

export class ZaloBotClient implements ZaloClientPort {
  private readonly token: string;
  private readonly baseUrl: string;
  private readonly apiTimeoutMs: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: ZaloBotClientOptions) {
    if (!opts.token || opts.token.trim().length === 0) {
      throw new Error('ZaloBotClient requires a non-empty bot token');
    }
    this.token = opts.token.trim();
    this.baseUrl = (opts.baseUrl ?? 'https://bot-api.zaloplatforms.com').replace(/\/+$/, '');
    this.apiTimeoutMs = opts.apiTimeoutMs ?? 10_000;
    this.maxRetries = opts.maxRetries ?? 2;
    this.retryBaseDelayMs = opts.retryBaseDelayMs ?? 300;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  }

  getMe(): Promise<ZaloGetMeResult> {
    return this.requestWithRetry<ZaloGetMeResult>('getMe', {}, this.apiTimeoutMs, this.maxRetries);
  }

  async getUpdates(params?: { timeout?: number }): Promise<ZaloWebhookEvent | null> {
    const requested = params?.timeout ?? ZALO_DEFAULT_POLLING_TIMEOUT_SECONDS;
    const timeoutSeconds = Math.min(
      ZALO_MAX_POLLING_TIMEOUT_SECONDS,
      Math.max(1, Math.floor(requested)),
    );
    const httpTimeoutMs = timeoutSeconds * 1000 + 5000;

    try {
      return await this.requestOnce<ZaloWebhookEvent>(
        'getUpdates',
        { timeout: timeoutSeconds },
        httpTimeoutMs,
      );
    } catch (err) {
      if (err instanceof ZaloApiError && err.errorCode === 408) {
        return null;
      }
      throw err;
    }
  }

  sendMessage(params: ZaloSendMessageParams): Promise<ZaloSendMessageResult> {
    const text = params.text.trim();
    if (text.length === 0) {
      throw new ZaloApiError('sendMessage requires non-empty text', { retryable: false });
    }
    const safeText =
      text.length > ZALO_MAX_MESSAGE_LENGTH ? `${text.slice(0, ZALO_MAX_MESSAGE_LENGTH - 3)}...` : text;

    return this.requestWithRetry<ZaloSendMessageResult>(
      'sendMessage',
      {
        chat_id: params.chat_id,
        text: safeText,
        ...(params.parse_mode ? { parse_mode: params.parse_mode } : {}),
        ...(params.text_styles ? { text_styles: params.text_styles } : {}),
      },
      this.apiTimeoutMs,
      this.maxRetries,
    );
  }

  setWebhook(params: { url: string; secret_token?: string }): Promise<boolean> {
    return this.requestWithRetry<boolean>(
      'setWebhook',
      {
        url: params.url,
        ...(params.secret_token ? { secret_token: params.secret_token } : {}),
      },
      this.apiTimeoutMs,
      this.maxRetries,
    );
  }

  deleteWebhook(): Promise<ZaloDeleteWebhookResult> {
    return this.requestWithRetry<ZaloDeleteWebhookResult>(
      'deleteWebhook',
      {},
      this.apiTimeoutMs,
      this.maxRetries,
    );
  }

  private async requestWithRetry<T>(
    method: string,
    body: Record<string, unknown>,
    timeoutMs: number,
    maxRetries: number,
  ): Promise<T> {
    let attempt = 0;
    while (true) {
      try {
        return await this.requestOnce<T>(method, body, timeoutMs);
      } catch (err) {
        const apiErr =
          err instanceof ZaloApiError
            ? err
            : new ZaloApiError(redactBotToken(err instanceof Error ? err.message : String(err), this.token), {
                retryable: true,
                cause: err,
              });

        if (!apiErr.retryable || attempt >= maxRetries) {
          throw apiErr;
        }
        attempt++;
        const delayMs = this.retryBaseDelayMs * 2 ** (attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  private async requestOnce<T>(
    method: string,
    body: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<T> {
    const url = `${this.baseUrl}/bot${this.token}/${method}`;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      const safeMsg = redactBotToken(rawMsg, this.token);
      throw new ZaloApiError(`Zalo API ${method} network/timeout error: ${safeMsg}`, {
        retryable: true,
      });
    }

    const rawText = await res.text();
    const safeText = redactBotToken(rawText, this.token);
    let parsed: ZaloApiResponse<T>;
    try {
      parsed = JSON.parse(safeText) as ZaloApiResponse<T>;
    } catch {
      const retryable = res.status >= 500 || res.status === 429;
      throw new ZaloApiError(
        `Zalo API ${method} returned non-JSON HTTP ${res.status}: ${safeText.slice(0, 120)}`,
        { statusCode: res.status, retryable },
      );
    }

    if (!parsed.ok) {
      const errorCode = parsed.error_code;
      const retryable =
        res.status === 429 || res.status >= 500 || errorCode === -32 || errorCode === 429;
      throw new ZaloApiError(
        `Zalo API ${method} failed (code=${errorCode}): ${redactBotToken(parsed.description, this.token)}`,
        {
          statusCode: res.status,
          errorCode,
          retryable,
        },
      );
    }

    return parsed.result;
  }
}

export function createDisabledZaloClient(
  reason = 'Zalo integration is disabled (ZALO_MODE=disabled)',
): ZaloClientPort {
  const fail = (): never => {
    throw new ZaloApiError(reason, { retryable: false });
  };
  return {
    getMe: fail,
    getUpdates: fail,
    sendMessage: fail,
    setWebhook: fail,
    deleteWebhook: fail,
  };
}
