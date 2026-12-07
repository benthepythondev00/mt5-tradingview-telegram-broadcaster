import http from 'node:http';
import crypto from 'node:crypto';
import { normalizeSignal } from './validate.mjs';
import { formatSignal } from './format.mjs';
import { sendTelegramMessage, TelegramError } from './telegram.mjs';

const MAX_BODY_BYTES = 16384;
const FORWARD_TIMEOUT_MS = 5000;
const SIGNAL_PATHS = new Set(['/signal', '/tradingview']);

class BadRequest extends Error {}

function json(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  });
  res.end(payload);
}

function tokenMatches(expected, provided) {
  if (!provided) return false;
  const digest = (value) => crypto.createHash('sha256').update(value).digest();
  return crypto.timingSafeEqual(digest(expected), digest(provided));
}

function providedToken(req, url) {
  const header = req.headers['x-relay-token'];
  if (typeof header === 'string' && header.trim()) return header.trim();
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && authorization.toLowerCase().startsWith('bearer ')) {
    return authorization.slice(7).trim();
  }
  const query = url.searchParams.get('token');
  return query ? query.trim() : '';
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new BadRequest(`body is larger than ${MAX_BODY_BYTES} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parsePayload(raw) {
  const body = raw.trim();
  if (!body) throw new BadRequest('body is empty, send a JSON object');
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new BadRequest('body must be a JSON object, for example {"type":"entry","symbol":"XAUUSD","side":"buy","entry":"2345.12"}');
  }
  // TradingView can deliver the alert message as a quoted JSON string.
  if (typeof parsed === 'string') {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      throw new BadRequest('the alert message is a string that does not contain JSON, put the JSON object in the alert message');
    }
  }
  return parsed;
}

async function forwardSignal(config, signal, message, deps) {
  if (!config.forwardUrl) return {};
  const headers = { 'content-type': 'application/json' };
  if (config.forwardToken) headers.authorization = `Bearer ${config.forwardToken}`;
  try {
    const response = await deps.fetchImpl(config.forwardUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ ...signal, message }),
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`returned HTTP ${response.status}`);
    return { forwarded: true };
  } catch (error) {
    deps.log(`forward webhook failed: ${error.message}`);
    return { forwarded: false, forwardError: error.message };
  }
}

export function createServer(config, deps = {}) {
  const sendMessage = deps.sendMessage ?? sendTelegramMessage;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const log = deps.log ?? ((line) => process.stderr.write(`${line}\n`));
  const sendDeps = { fetchImpl, delay: deps.delay, log };

  return http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');

    try {
      if (req.method === 'GET' && url.pathname === '/health') {
        json(res, 200, { ok: true, service: 'signal-broadcaster' });
        return;
      }

      if (!SIGNAL_PATHS.has(url.pathname)) {
        json(res, 404, { ok: false, error: 'not found, use POST /signal or POST /tradingview' });
        return;
      }

      if (req.method !== 'POST') {
        res.setHeader('allow', 'POST');
        json(res, 405, { ok: false, error: 'use POST' });
        return;
      }

      if (!tokenMatches(config.relayToken, providedToken(req, url))) {
        json(res, 401, { ok: false, error: 'missing or wrong relay token, send it in the X-Relay-Token header' });
        return;
      }

      const payload = parsePayload(await readBody(req));
      const { ok, signal, errors } = normalizeSignal(payload);
      if (!ok) {
        json(res, 400, { ok: false, error: 'invalid signal', details: errors });
        return;
      }

      const message = formatSignal(signal, { label: config.label });
      const { messageId } = await sendMessage({
        ...sendDeps,
        apiBase: config.apiBase,
        token: config.telegramToken,
        chatId: config.chatId,
        threadId: config.threadId,
        text: message,
      });

      const forwarded = await forwardSignal(config, signal, message, { fetchImpl, log });
      json(res, 200, { ok: true, message_id: messageId, ...forwarded });
    } catch (error) {
      if (error instanceof BadRequest) {
        json(res, 400, { ok: false, error: error.message });
        return;
      }
      if (error instanceof TelegramError) {
        log(`telegram rejected the message: ${error.message}`);
        json(res, 502, { ok: false, error: `telegram rejected the message: ${error.message}` });
        return;
      }
      log(`unhandled error: ${error.stack || error.message}`);
      json(res, 500, { ok: false, error: 'internal error' });
    }
  });
}
