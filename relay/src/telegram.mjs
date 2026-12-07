const API_TIMEOUT_MS = 10000;
const MAX_RETRY_AFTER_SECONDS = 10;

export class TelegramError extends Error {
  constructor(message, status, retryAfter) {
    super(message);
    this.name = 'TelegramError';
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function post(apiBase, token, body, fetchImpl, delay) {
  const response = await fetchImpl(`${apiBase}/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  });
  const payload = await response.json().catch(() => ({}));
  return { response, payload };
}

/**
 * Send one message through the Telegram Bot API.
 * A 429 with a short retry_after is retried once, so a burst does not drop an alert.
 */
export async function sendTelegramMessage({ apiBase, token, chatId, threadId, text, fetchImpl = fetch, delay = sleep }) {
  const body = {
    chat_id: chatId,
    text,
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  };
  if (threadId) body.message_thread_id = threadId;

  let { response, payload } = await post(apiBase, token, body, fetchImpl, delay);

  if (response.status === 429) {
    const retryAfter = Number(payload?.parameters?.retry_after ?? 0);
    if (retryAfter > 0 && retryAfter <= MAX_RETRY_AFTER_SECONDS) {
      await delay(retryAfter * 1000);
      ({ response, payload } = await post(apiBase, token, body, fetchImpl, delay));
    }
  }

  if (!response.ok || payload?.ok !== true) {
    const description = payload?.description || `Telegram returned HTTP ${response.status}`;
    throw new TelegramError(description, response.status, payload?.parameters?.retry_after);
  }

  return { messageId: payload.result?.message_id };
}
