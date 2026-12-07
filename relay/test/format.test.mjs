import test from 'node:test';
import assert from 'node:assert/strict';
import { formatSignal, escapeHtml } from '../src/format.mjs';
import { normalizeSignal } from '../src/validate.mjs';

function signal(input) {
  const result = normalizeSignal(input);
  assert.equal(result.ok, true, `expected a valid signal: ${result.errors.join(', ')}`);
  return result.signal;
}

test('entry signal prints side, symbol, entry, stop and two take profits', () => {
  const message = formatSignal(signal({
    type: 'entry',
    symbol: 'xauusd',
    side: 'long',
    entry: '2345.12',
    sl: '2330.00',
    tp: ['2370.00', '2395.00'],
    volume: '0.10',
    label: 'Gold desk',
  }));
  assert.equal(message, [
    '<b>BUY XAUUSD</b> @ 2345.12',
    'SL 2330.00',
    'TP1 2370.00',
    'TP2 2395.00',
    'Volume 0.10',
    'Gold desk',
  ].join('\n'));
});

test('a single take profit is labelled TP, not TP1', () => {
  const message = formatSignal(signal({ type: 'entry', symbol: 'EURUSD', side: 'sell', entry: '1.08345', sl: '1.08600', tp: '1.07800' }));
  assert.match(message, /TP 1\.07800/);
  assert.doesNotMatch(message, /TP1/);
});

test('close signal prints the exit price, entry, profit and ticket', () => {
  const message = formatSignal(signal({
    type: 'close',
    symbol: 'XAUUSD',
    side: 'buy',
    price: '2350.00',
    entry: '2345.12',
    pnl: '48.80',
    ticket: '123456789',
  }));
  assert.equal(message, [
    '<b>CLOSE XAUUSD</b> @ 2350.00',
    'Entry 2345.12',
    'P/L 48.80',
    'Ticket 123456789',
  ].join('\n'));
});

test('stop loss and take profit hits have their own headers', () => {
  assert.match(formatSignal(signal({ type: 'sl_hit', symbol: 'GBPUSD', price: '1.26000' })), /^<b>STOP LOSS GBPUSD<\/b> @ 1\.26000/);
  assert.match(formatSignal(signal({ type: 'tp_hit', symbol: 'GBPUSD', price: '1.27000' })), /^<b>TAKE PROFIT GBPUSD<\/b>/);
});

test('an update with only a moved stop loss still reads correctly', () => {
  const message = formatSignal(signal({ type: 'update', symbol: 'XAUUSD', side: 'buy', sl: '2348.00' }));
  assert.equal(message, '<b>BUY XAUUSD update</b>\nSL 2348.00');
});

test('notice prints the label as heading and the notes as body', () => {
  const message = formatSignal(signal({ type: 'notice', notes: 'EA started on XAUUSD', label: 'Gold desk' }));
  assert.equal(message, '<b>Gold desk</b>\nEA started on XAUUSD');
});

test('HTML in a symbol or label cannot inject markup', () => {
  const message = formatSignal(signal({ type: 'entry', symbol: 'XAUUSD', side: 'buy', entry: '1', label: '<b>hi</b>' }));
  assert.match(message, /&lt;b&gt;hi&lt;\/b&gt;/);
  assert.doesNotMatch(message, /<b>hi<\/b>/);
});

test('escapeHtml covers the four characters Telegram parses', () => {
  assert.equal(escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
});

test('a very long message is truncated under the Telegram limit', () => {
  const message = formatSignal(signal({ type: 'entry', symbol: 'XAUUSD', side: 'buy', entry: '1', notes: 'x'.repeat(400) }));
  assert.ok(message.length < 4000);
});
