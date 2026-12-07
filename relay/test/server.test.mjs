import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createServer } from '../src/server.mjs';

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

function startFakePort(handler) {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      calls.push({ url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null });
      handler(calls.length, res, body);
    });
  });
  return listen(server).then((url) => ({ server, url, calls }));
}

function telegramOk(call, res) {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ ok: true, result: { message_id: 42 } }));
}

const baseConfig = (telegramUrl, extra = {}) => ({
  telegramToken: '123:abc',
  chatId: '-1001234567890',
  relayToken: 'relay-secret',
  port: 0,
  apiBase: telegramUrl,
  threadId: undefined,
  label: '',
  forwardUrl: '',
  forwardToken: '',
  ...extra,
});

async function withRelay(config, run) {
  const server = createServer(config, { log: () => {}, delay: async () => {} });
  const url = await listen(server);
  try {
    return await run(url);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function post(url, body, headers = {}, rawBody) {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-relay-token': 'relay-secret', ...headers },
    body: rawBody ?? JSON.stringify(body),
  });
}

test('health answers without a token', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const response = await fetch(`${url}/health`);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true, service: 'signal-broadcaster' });
    });
  } finally {
    telegram.server.close();
  }
});

test('a valid signal reaches Telegram with the chat id and HTML text', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url, { label: 'Gold desk' }), async (url) => {
      const response = await post(`${url}/signal`, {
        type: 'entry',
        symbol: 'XAUUSD',
        side: 'buy',
        entry: '2345.12',
        sl: '2330.00',
        tp: ['2370.00'],
        volume: '0.10',
      });
      const payload = await response.json();
      assert.equal(response.status, 200);
      assert.equal(payload.ok, true);
      assert.equal(payload.message_id, 42);

      assert.equal(telegram.calls.length, 1);
      assert.equal(telegram.calls[0].url, '/bot123:abc/sendMessage');
      assert.equal(telegram.calls[0].body.chat_id, '-1001234567890');
      assert.equal(telegram.calls[0].body.parse_mode, 'HTML');
      assert.match(telegram.calls[0].body.text, /^<b>BUY XAUUSD<\/b> @ 2345\.12/);
      assert.match(telegram.calls[0].body.text, /TP 2370\.00/);
      assert.match(telegram.calls[0].body.text, /Gold desk/);
    });
  } finally {
    telegram.server.close();
  }
});

test('a TradingView plain text alert that holds JSON is accepted', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const alert = JSON.stringify({ type: 'close', symbol: 'EURUSD', price: '1.07000', entry: '1.08000' });
      const response = await post(`${url}/tradingview`, null, { 'content-type': 'text/plain' }, alert);
      assert.equal(response.status, 200);
      assert.match(telegram.calls[0].body.text, /CLOSE EURUSD/);
    });
  } finally {
    telegram.server.close();
  }
});

test('a quoted JSON string from TradingView is unwrapped once', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const alert = JSON.stringify(JSON.stringify({ type: 'notice', notes: 'hello from TradingView' }));
      const response = await post(`${url}/tradingview`, null, { 'content-type': 'text/plain' }, alert);
      assert.equal(response.status, 200);
      assert.match(telegram.calls[0].body.text, /hello from TradingView/);
    });
  } finally {
    telegram.server.close();
  }
});

test('a wrong token is rejected and nothing is sent', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const response = await post(`${url}/signal`, { type: 'notice', notes: 'x' }, { 'x-relay-token': 'nope' });
      assert.equal(response.status, 401);
      assert.equal(telegram.calls.length, 0);
    });
  } finally {
    telegram.server.close();
  }
});

test('a bearer token in the Authorization header also works', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const response = await fetch(`${url}/signal`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer relay-secret' },
        body: JSON.stringify({ type: 'notice', notes: 'x' }),
      });
      assert.equal(response.status, 200);
      assert.equal(telegram.calls.length, 1);
    });
  } finally {
    telegram.server.close();
  }
});

test('an invalid signal is rejected with the field reasons', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const response = await post(`${url}/signal`, { type: 'entry', symbol: 'XAUUSD' });
      const payload = await response.json();
      assert.equal(response.status, 400);
      assert.equal(payload.ok, false);
      assert.ok(payload.details.length >= 2);
      assert.equal(telegram.calls.length, 0);
    });
  } finally {
    telegram.server.close();
  }
});

test('a body that is not JSON gets a readable 400', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const response = await post(`${url}/signal`, null, { 'content-type': 'text/plain' }, 'BUY XAUUSD NOW');
      const payload = await response.json();
      assert.equal(response.status, 400);
      assert.match(payload.error, /JSON object/);
    });
  } finally {
    telegram.server.close();
  }
});

test('a Telegram failure becomes a 502 and is not reported as sent', async () => {
  const telegram = await startFakePort((call, res) => {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: false, description: 'Bad Request: chat not found' }));
  });
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const response = await post(`${url}/signal`, { type: 'notice', notes: 'x' });
      const payload = await response.json();
      assert.equal(response.status, 502);
      assert.match(payload.error, /chat not found/);
    });
  } finally {
    telegram.server.close();
  }
});

test('a Telegram 429 is retried once before it fails', async () => {
  const telegram = await startFakePort((call, res) => {
    if (call === 1) {
      res.writeHead(429, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, description: 'Too Many Requests', parameters: { retry_after: 1 } }));
      return;
    }
    telegramOk(call, res);
  });
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const response = await post(`${url}/signal`, { type: 'notice', notes: 'x' });
      assert.equal(response.status, 200);
      assert.equal(telegram.calls.length, 2);
    });
  } finally {
    telegram.server.close();
  }
});

test('the optional forward webhook receives the normalized signal', async () => {
  const telegram = await startFakePort(telegramOk);
  const forward = await startFakePort((call, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  try {
    const config = baseConfig(telegram.url, { forwardUrl: `${forward.url}/ingest`, forwardToken: 'forward-secret' });
    await withRelay(config, async (url) => {
      const response = await post(`${url}/signal`, { type: 'entry', symbol: 'GBPUSD', side: 'sell', entry: '1.26000', sl: '1.26200' });
      const payload = await response.json();
      assert.equal(payload.ok, true);
      assert.equal(payload.forwarded, true);
      assert.equal(forward.calls.length, 1);
      assert.equal(forward.calls[0].headers.authorization, 'Bearer forward-secret');
      assert.equal(forward.calls[0].body.symbol, 'GBPUSD');
      assert.equal(forward.calls[0].body.type, 'entry');
      assert.match(forward.calls[0].body.message, /SELL GBPUSD/);
    });
  } finally {
    telegram.server.close();
    forward.server.close();
  }
});

test('a failing forward webhook does not lose the Telegram send', async () => {
  const telegram = await startFakePort(telegramOk);
  const forward = await startFakePort((call, res) => {
    res.writeHead(500);
    res.end('boom');
  });
  try {
    const config = baseConfig(telegram.url, { forwardUrl: `${forward.url}/ingest` });
    await withRelay(config, async (url) => {
      const response = await post(`${url}/signal`, { type: 'notice', notes: 'x' });
      const payload = await response.json();
      assert.equal(response.status, 200);
      assert.equal(payload.ok, true);
      assert.equal(payload.forwarded, false);
      assert.match(payload.forwardError, /HTTP 500/);
    });
  } finally {
    telegram.server.close();
    forward.server.close();
  }
});

test('unknown paths and wrong methods are refused', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      assert.equal((await fetch(`${url}/nope`)).status, 404);
      assert.equal((await fetch(`${url}/signal`)).status, 405);
    });
  } finally {
    telegram.server.close();
  }
});

test('an oversized body is refused before it is parsed', async () => {
  const telegram = await startFakePort(telegramOk);
  try {
    await withRelay(baseConfig(telegram.url), async (url) => {
      const response = await post(`${url}/signal`, null, { 'content-type': 'application/json' }, 'x'.repeat(20000));
      assert.equal(response.status, 400);
      assert.equal(telegram.calls.length, 0);
    });
  } finally {
    telegram.server.close();
  }
});
