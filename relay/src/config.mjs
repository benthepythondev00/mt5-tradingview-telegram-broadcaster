const DEFAULT_API_BASE = 'https://api.telegram.org';

function text(value, fallback = '') {
  return typeof value === 'string' ? value.trim() : fallback;
}

export function readConfig(env = process.env) {
  const config = {
    telegramToken: text(env.TELEGRAM_BOT_TOKEN),
    chatId: text(env.TELEGRAM_CHAT_ID),
    relayToken: text(env.RELAY_TOKEN),
    port: 8080,
    apiBase: text(env.TELEGRAM_API_BASE, DEFAULT_API_BASE).replace(/\/+$/, ''),
    threadId: undefined,
    label: text(env.SIGNAL_LABEL),
    forwardUrl: text(env.FORWARD_WEBHOOK_URL),
    forwardToken: text(env.FORWARD_WEBHOOK_TOKEN),
  };

  const missing = ['telegramToken', 'chatId', 'relayToken'].filter((key) => !config[key]);
  if (missing.length > 0) {
    const names = { telegramToken: 'TELEGRAM_BOT_TOKEN', chatId: 'TELEGRAM_CHAT_ID', relayToken: 'RELAY_TOKEN' };
    throw new Error(`missing required environment variables: ${missing.map((key) => names[key]).join(', ')}`);
  }

  const port = Number.parseInt(text(env.PORT, '8080'), 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }
  config.port = port;

  const threadId = text(env.TELEGRAM_THREAD_ID);
  if (threadId) {
    const parsed = Number.parseInt(threadId, 10);
    if (!Number.isInteger(parsed) || parsed < 1) {
      throw new Error('TELEGRAM_THREAD_ID must be a positive integer (the topic message id)');
    }
    config.threadId = parsed;
  }

  if (config.forwardUrl && !/^https?:\/\//i.test(config.forwardUrl)) {
    throw new Error('FORWARD_WEBHOOK_URL must start with http:// or https://');
  }

  return config;
}
