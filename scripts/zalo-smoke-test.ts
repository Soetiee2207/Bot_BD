import 'dotenv/config';
import fs from 'node:fs';

const rawToken = process.env.ZALO_BOT_TOKEN?.trim();

if (!rawToken) {
  console.error('[ERROR] ZALO_BOT_TOKEN is not configured or empty in .env.');
  console.error('[NOTE] Please configure ZALO_BOT_TOKEN in .env (without quotes or with quotes if necessary).');
  console.error('[NOTE] Never send the token via chat or commit to Git.');
  process.exit(1);
}

const BOT_TOKEN = rawToken;
const BASE_URL = `https://bot-api.zaloplatforms.com/bot${BOT_TOKEN}`;

function redact(text: string): string {
  if (!BOT_TOKEN) return text;
  return text.split(BOT_TOKEN).join('[REDACTED_TOKEN]');
}

async function callZaloApi<T = unknown>(method: string, body: Record<string, unknown> = {}): Promise<T> {
  const url = `${BASE_URL}/${method}`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const text = await res.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(`Non-JSON HTTP ${res.status} response: ${text.slice(0, 100)}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(redact(msg));
  }
}

export interface GetMeResponse {
  ok: boolean;
  result?: {
    id?: string;
    account_name?: string;
    account_type?: string;
    can_join_groups?: boolean;
    [key: string]: unknown;
  };
  error_code?: number;
  description?: string;
}

export interface GetUpdatesResponse {
  ok: boolean;
  result?: unknown;
  error_code?: number;
  description?: string;
}

export interface SendMessageResponse {
  ok: boolean;
  result?: {
    message_id?: string;
    date?: number;
    [key: string]: unknown;
  };
  error_code?: number;
  description?: string;
}

async function runGetMe(): Promise<GetMeResponse> {
  console.log('\n--- [1] Calling getMe ---');
  const res = await callZaloApi<GetMeResponse>('getMe', {});
  console.log('Status ok:', res.ok);
  if (res.result) {
    const sanitized = {
      id: res.result.id ? `${res.result.id.slice(0, 4)}****${res.result.id.slice(-4)}` : undefined,
      account_name: res.result.account_name,
      account_type: res.result.account_type,
      can_join_groups: res.result.can_join_groups,
    };
    console.log('Sanitized result:', JSON.stringify(sanitized, null, 2));
    console.log('can_join_groups:', res.result.can_join_groups);
    console.log('account_type:', res.result.account_type);
  } else {
    console.error('getMe failed:', res.error_code, res.description);
  }
  return res;
}

async function runDeleteWebhook(): Promise<void> {
  console.log('\n--- [2] Calling deleteWebhook (clearing webhook for polling test) ---');
  const res = await callZaloApi<{ ok: boolean; result?: unknown; description?: string }>('deleteWebhook', {});
  console.log('deleteWebhook response:', JSON.stringify(res, null, 2));
}

async function runPoll(timeoutSeconds: number = 30): Promise<void> {
  console.log(`\n--- [3] Polling updates (timeout: ${timeoutSeconds}s) ---`);
  console.log('Waiting for incoming message from group chat (@mention bot or reply to bot)...');
  const startTime = Date.now();
  const res = await callZaloApi<GetUpdatesResponse>('getUpdates', { timeout: timeoutSeconds });
  const duration = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`Polling completed in ${duration}s. Response:`);
  console.log(redact(JSON.stringify(res, null, 2)));
}

async function runSend(chatId: string, text: string): Promise<SendMessageResponse> {
  console.log(`\n--- [4] Sending message to chat_id: ${chatId} ---`);
  const res = await callZaloApi<SendMessageResponse>('sendMessage', {
    chat_id: chatId,
    text,
  });
  console.log('sendMessage response:', redact(JSON.stringify(res, null, 2)));
  return res;
}

async function runListen(maxMinutes: number = 5, saveEventPath?: string): Promise<void> {
  console.log(`\n--- Listening for events (up to ${maxMinutes} minutes) ---`);
  console.log('Send a message in the Zalo group (@mention bot or reply to bot) or 1-1 chat...');
  const deadline = Date.now() + maxMinutes * 60 * 1000;
  let eventCount = 0;

  while (Date.now() < deadline) {
    try {
      const res = await callZaloApi<GetUpdatesResponse>('getUpdates', { timeout: 20 });
      if (res.ok && res.result) {
        eventCount++;
        console.log(`\n>>> [EVENT RECEIVED #${eventCount}] <<<`);
        const pretty = redact(JSON.stringify(res, null, 2));
        console.log(pretty);

        if (saveEventPath) {
          try {
            fs.writeFileSync(saveEventPath, pretty, 'utf8');
            console.log(`[SAVED] Saved payload to ${saveEventPath}`);
          } catch (saveErr) {
            console.error('Could not save event file:', saveErr);
          }
        }

        // Handle single object or array
        const rawItems = Array.isArray(res.result) ? res.result : [res.result];
        for (const item of rawItems) {
          const itemObj = item as {
            message?: {
              chat?: { id?: string; chat_type?: string };
              from?: { id?: string; display_name?: string };
              text?: string;
              message_id?: string;
            };
            [key: string]: unknown;
          };

          const chatId = itemObj.message?.chat?.id;
          if (chatId) {
            console.log(`\nFound chat_id: ${chatId}. Sending confirmation message...`);
            await runSend(
              chatId,
              `[Bot_HRMB Smoke Test] Xin chào! Bot đã nhận được tin nhắn: "${itemObj.message?.text || ''}". Phản hồi thành công vào khung chat!`,
            );
          }
        }
        return;
      } else if (!res.ok && res.error_code === 408) {
        process.stdout.write('.');
      } else {
        console.log('\nPolling response:', redact(JSON.stringify(res)));
      }
    } catch (e) {
      console.error('\nPolling error:', e instanceof Error ? e.message : e);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  console.log('\nListening timed out. No event received within time limit.');
}

async function main() {
  const cmd = process.argv[2] || 'all';
  try {
    if (cmd === 'getMe') {
      await runGetMe();
    } else if (cmd === 'deleteWebhook') {
      await runDeleteWebhook();
    } else if (cmd === 'poll') {
      const timeout = Number(process.argv[3]) || 30;
      await runPoll(timeout);
    } else if (cmd === 'listen') {
      const minutes = Number(process.argv[3]) || 3;
      const saveIdx = process.argv.indexOf('--save-event');
      const saveEventPath = saveIdx >= 0 ? process.argv[saveIdx + 1]?.trim() : undefined;
      await runListen(minutes, saveEventPath);
    } else if (cmd === 'send') {
      const chatId = process.argv[3];
      const text = process.argv.slice(4).join(' ') || 'Smoke test message from Bot_HRMB';
      if (!chatId) {
        console.error('Usage: tsx scripts/zalo-smoke-test.ts send <chat_id> [text]');
        process.exit(1);
      }
      await runSend(chatId, text);
    } else if (cmd === 'all') {
      const me = await runGetMe();
      if (!me.ok) {
        console.error('[FAIL] Bot token is invalid or API returned error.');
        process.exit(1);
      }
      if (me.result?.can_join_groups === false) {
        console.warn('\n[WARNING] can_join_groups is FALSE!');
        console.warn('Bot cannot be added to groups or interact in groups until permissions/tier allow it.');
      }
      await runDeleteWebhook();
      console.log('\nReady for polling test. Run: npx tsx scripts/zalo-smoke-test.ts poll');
    } else {
      console.log('Unknown command:', cmd);
      console.log('Available commands: getMe | deleteWebhook | poll [timeout] | send <chat_id> <text> | all');
    }
  } catch (err) {
    console.error('Execution error:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

main();
