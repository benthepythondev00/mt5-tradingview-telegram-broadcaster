import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workflow = JSON.parse(readFileSync(new URL('../../n8n/tradingview-to-telegram.json', import.meta.url), 'utf8'));

test('the workflow has a webhook, a formatter and a Telegram request', () => {
  const types = workflow.nodes.map((node) => node.type);
  assert.deepEqual(types, ['n8n-nodes-base.webhook', 'n8n-nodes-base.code', 'n8n-nodes-base.httpRequest']);
});

test('every connection points at a node that exists', () => {
  const names = new Set(workflow.nodes.map((node) => node.name));
  for (const [from, connection] of Object.entries(workflow.connections)) {
    assert.ok(names.has(from), `connection from unknown node ${from}`);
    for (const group of connection.main) {
      for (const target of group) assert.ok(names.has(target.node), `connection to unknown node ${target.node}`);
    }
  }
  assert.equal(Object.keys(workflow.connections).length, 2);
});

test('the Telegram node reads its token and chat id from the environment', () => {
  const telegram = workflow.nodes.find((node) => node.type === 'n8n-nodes-base.httpRequest');
  assert.match(telegram.parameters.url, /\$env\.TELEGRAM_BOT_TOKEN/);
  assert.equal(telegram.parameters.sendBody, true);
  assert.match(telegram.parameters.jsonBody, /\$env\.TELEGRAM_CHAT_ID/);
  assert.match(telegram.parameters.jsonBody, /parse_mode: 'HTML'/);
});

test('the formatter node validates the type and escapes HTML', () => {
  const code = workflow.nodes.find((node) => node.type === 'n8n-nodes-base.code').parameters.jsCode;
  assert.match(code, /const allowed = \['entry', 'update', 'close', 'sl_hit', 'tp_hit', 'notice'\]/);
  assert.match(code, /replace\(\/&\/g, '&amp;'\)/);
  assert.match(code, /JSON\.parse\(payload\)/);
});

test('the workflow is valid JSON with no placeholder text', () => {
  assert.ok(workflow.name.length > 0);
  assert.equal(JSON.stringify(workflow).includes('YOUR_'), false);
});
