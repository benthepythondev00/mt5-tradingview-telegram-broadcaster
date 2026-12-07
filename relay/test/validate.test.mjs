import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSignal } from '../src/validate.mjs';

test('a TradingView style entry payload is accepted', () => {
  const { ok, signal } = normalizeSignal({
    type: 'entry',
    symbol: 'xauusd',
    side: 'long',
    entry: '2345.12',
    sl: '2330.00',
    tp1: '2370.00',
  });
  assert.equal(ok, true);
  assert.equal(signal.symbol, 'XAUUSD');
  assert.equal(signal.side, 'buy');
  assert.deepEqual(signal.tps, ['2370.00']);
});

test('aliases open, exit, tp and sl are mapped to real types', () => {
  assert.equal(normalizeSignal({ type: 'open', symbol: 'EURUSD', side: 'short', entry: '1.08' }).signal.type, 'entry');
  assert.equal(normalizeSignal({ type: 'exit', symbol: 'EURUSD', price: '1.07' }).signal.type, 'close');
  assert.equal(normalizeSignal({ type: 'tp', symbol: 'EURUSD', price: '1.07' }).signal.type, 'tp_hit');
  assert.equal(normalizeSignal({ type: 'sl', symbol: 'EURUSD', price: '1.09' }).signal.type, 'sl_hit');
});

test('a missing type is reported, not guessed', () => {
  const { ok, errors } = normalizeSignal({ symbol: 'XAUUSD', side: 'buy', entry: '1' });
  assert.equal(ok, false);
  assert.match(errors.join(' '), /type is required/);
});

test('an entry without a price is rejected', () => {
  const { ok, errors } = normalizeSignal({ type: 'entry', symbol: 'XAUUSD', side: 'buy' });
  assert.equal(ok, false);
  assert.match(errors.join(' '), /entry price is required/);
});

test('a close without the exit price is rejected', () => {
  const { ok, errors } = normalizeSignal({ type: 'close', symbol: 'XAUUSD' });
  assert.equal(ok, false);
  assert.match(errors.join(' '), /price is required/);
});

test('a negative or non numeric price is rejected', () => {
  assert.equal(normalizeSignal({ type: 'entry', symbol: 'XAUUSD', side: 'buy', entry: '-5' }).ok, false);
  assert.equal(normalizeSignal({ type: 'entry', symbol: 'XAUUSD', side: 'buy', entry: 'abc' }).ok, false);
});

test('an unknown side is rejected', () => {
  const { ok, errors } = normalizeSignal({ type: 'entry', symbol: 'XAUUSD', side: 'flat', entry: '1' });
  assert.equal(ok, false);
  assert.match(errors.join(' '), /side must be buy or sell/);
});

test('a symbol with spaces is rejected', () => {
  const { ok, errors } = normalizeSignal({ type: 'entry', symbol: 'XAU USD', side: 'buy', entry: '1' });
  assert.equal(ok, false);
  assert.match(errors.join(' '), /symbol must be/);
});

test('more than three take profits is rejected', () => {
  const { ok, errors } = normalizeSignal({ type: 'entry', symbol: 'XAUUSD', side: 'buy', entry: '1', tps: ['1', '2', '3', '4'] });
  assert.equal(ok, false);
  assert.match(errors.join(' '), /at most 3/);
});

test('notes over 400 characters are rejected', () => {
  const { ok, errors } = normalizeSignal({ type: 'notice', notes: 'x'.repeat(401) });
  assert.equal(ok, false);
  assert.match(errors.join(' '), /notes must be/);
});

test('an update with no changed level is rejected', () => {
  const { ok, errors } = normalizeSignal({ type: 'update', symbol: 'XAUUSD', side: 'buy' });
  assert.equal(ok, false);
  assert.match(errors.join(' '), /update needs at least one/);
});

test('a non object payload is rejected', () => {
  assert.equal(normalizeSignal('hello').ok, false);
  assert.equal(normalizeSignal(null).ok, false);
  assert.equal(normalizeSignal([1, 2]).ok, false);
});

test('the normalized signal carries a received timestamp', () => {
  const { signal } = normalizeSignal({ type: 'notice', notes: 'hello' });
  assert.match(signal.receivedAt, /^\d{4}-\d{2}-\d{2}T/);
});
