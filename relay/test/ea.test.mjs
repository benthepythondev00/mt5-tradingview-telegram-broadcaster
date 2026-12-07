import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../mt5/TelegramSignalSender.mq5', import.meta.url), 'utf8');

// Replace comments and string/char literals with nothing so the structural
// checks see code only. The literal bodies are kept separately.
function stripLiterals(input) {
  let code = '';
  const literals = [];
  let index = 0;
  while (index < input.length) {
    const character = input[index];
    if (character === '/' && input[index + 1] === '/') {
      while (index < input.length && input[index] !== '\n') index += 1;
      continue;
    }
    if (character === '/' && input[index + 1] === '*') {
      index += 2;
      while (index < input.length && !(input[index] === '*' && input[index + 1] === '/')) index += 1;
      index += 2;
      continue;
    }
    if (character === '"' || character === "'") {
      const quote = character;
      index += 1;
      let value = '';
      while (index < input.length && input[index] !== quote) {
        if (input[index] === '\n') throw new Error('unterminated literal');
        if (input[index] === '\\') {
          value += input[index];
          index += 1;
        }
        value += input[index];
        index += 1;
      }
      if (index >= input.length) throw new Error('unterminated literal');
      literals.push(value);
      index += 1;
      code += '""';
      continue;
    }
    code += character;
    index += 1;
  }
  return { code, literals };
}

const { code, literals } = stripLiterals(source);

function occurrences(value, needle) {
  return value.split(needle).length - 1;
}

test('every literal is closed and the blocks are balanced', () => {
  assert.equal(occurrences(code, '{'), occurrences(code, '}'), 'unbalanced braces');
  assert.equal(occurrences(code, '('), occurrences(code, ')'), 'unbalanced parentheses');
  assert.equal(occurrences(code, '['), occurrences(code, ']'), 'unbalanced brackets');
});

test('the EA declares the handlers an MT5 expert needs', () => {
  for (const handler of ['int OnInit()', 'void OnDeinit(const int reason)', 'void OnTradeTransaction', 'void OnTick()']) {
    assert.ok(code.includes(handler), `missing ${handler}`);
  }
});

test('every Inp identifier is used only after it is declared as an input', () => {
  const declared = new Set([...code.matchAll(/^\s*input\s+\w+\s+(Inp\w+)/gm)].map((match) => match[1]));
  const used = new Set([...code.matchAll(/\bInp\w+/g)].map((match) => match[0]));
  const undeclared = [...used].filter((name) => !declared.has(name));
  assert.deepEqual(undeclared, [], `inputs used but not declared: ${undeclared.join(', ')}`);
  assert.equal(declared.size, 10);
});

test('the EA posts through WebRequest with the relay token header', () => {
  assert.match(source, /WebRequest\("POST", InpRelayUrl, headers, InpTimeoutMs, data, result, response_headers\)/);
  assert.match(source, /X-Relay-Token: " \+ InpRelayToken/);
});

test('a WebRequest failure explains the URL allowlist step', () => {
  assert.match(source, /status == -1/);
  assert.match(source, /Allow WebRequest for listed URL/);
});

test('entry and close transactions are both broadcast', () => {
  assert.match(source, /TRADE_TRANSACTION_DEAL_ADD/);
  assert.match(source, /DEAL_ENTRY_IN/);
  assert.match(source, /DEAL_ENTRY_OUT/);
  assert.ok(literals.some((value) => value.includes(String.raw`\"type\":\"entry\"`)), 'no entry payload');
  assert.ok(literals.some((value) => value.includes(String.raw`\"type\":\"close\"`)), 'no close payload');
});

test('the payload builder escapes quotes and backslashes', () => {
  assert.ok(literals.some((value) => value.includes(String.raw`\\`)), 'no backslash escape');
  assert.ok(literals.some((value) => value.includes(String.raw`\"`)), 'no quote escape');
});

test('prices use the symbol digits instead of a hardcoded precision', () => {
  assert.match(source, /SymbolInfoInteger\(symbol, SYMBOL_DIGITS\)/);
  assert.match(source, /DoubleToString\(price, digits\)/);
});

test('the symbol filter reads the semicolon separated list', () => {
  assert.match(source, /StringSplit\(InpSymbols, ';', parts\)/);
  assert.match(source, /StringTrimLeft\(name\)/);
});

test('a dry run never calls the network', () => {
  assert.match(source, /if\(InpDryRun\)[\s\S]{0,120}return true;/);
});

test('the close payload prices the entry from the position deals', () => {
  assert.match(source, /HistorySelectByPosition\(position_id\)/);
  assert.match(source, /DEAL_ENTRY\) != DEAL_ENTRY_IN/);
});
