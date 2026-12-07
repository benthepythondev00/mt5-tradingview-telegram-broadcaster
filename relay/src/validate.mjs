export const SIGNAL_TYPES = ['entry', 'update', 'close', 'sl_hit', 'tp_hit', 'notice'];

const TYPE_ALIASES = {
  open: 'entry',
  exit: 'close',
  closed: 'close',
  tp: 'tp_hit',
  sl: 'sl_hit',
};

const SIDE_ALIASES = { long: 'buy', short: 'sell' };
const SYMBOL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._#/:]{0,23}$/;
const MAX_NOTES = 400;
const MAX_TPS = 3;

function asText(value) {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

function asPrice(value, field, errors) {
  const raw = asText(value);
  if (raw === '') return '';
  const number = Number(raw);
  if (!Number.isFinite(number) || number <= 0) {
    errors.push(`${field} must be a positive number`);
    return '';
  }
  return raw;
}

function collectTakeProfits(input) {
  const raw = [];
  for (const key of ['tps', 'tp', 'tp1', 'tp2', 'tp3']) {
    const value = input[key];
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) raw.push(...value);
    else raw.push(value);
  }
  return raw;
}

/**
 * Turn a caller's payload into a signal the formatter can print.
 * Returns { ok, signal, errors }; signal is null when ok is false.
 */
export function normalizeSignal(input) {
  const errors = [];
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, signal: null, errors: ['payload must be a JSON object'] };
  }

  const rawType = asText(input.type).toLowerCase();
  const type = TYPE_ALIASES[rawType] || rawType;
  if (!type) {
    errors.push(`type is required (one of ${SIGNAL_TYPES.join(', ')})`);
  } else if (!SIGNAL_TYPES.includes(type)) {
    errors.push(`type must be one of ${SIGNAL_TYPES.join(', ')}, got "${rawType}"`);
  }

  const symbol = asText(input.symbol).toUpperCase();
  const rawSide = asText(input.side).toLowerCase();
  const side = SIDE_ALIASES[rawSide] || rawSide;

  if (type !== 'notice') {
    if (!symbol) errors.push('symbol is required');
    else if (!SYMBOL_PATTERN.test(symbol)) errors.push('symbol must be 2 to 24 characters of letters, digits or . _ # / :');
  }

  if (type === 'entry' || type === 'update') {
    if (!side) errors.push('side is required for entry and update signals (buy or sell)');
    else if (side !== 'buy' && side !== 'sell') errors.push('side must be buy or sell');
  }

  const entry = asPrice(input.entry, 'entry', errors);
  const sl = asPrice(input.sl, 'sl', errors);
  const price = asPrice(input.price, 'price', errors);
  const tps = collectTakeProfits(input).map((value) => asPrice(value, 'tp', errors)).filter(Boolean);

  if (tps.length > MAX_TPS) errors.push(`at most ${MAX_TPS} take-profit levels are supported`);

  if (type === 'entry' && !entry) errors.push('entry price is required for an entry signal');
  if ((type === 'close' || type === 'sl_hit' || type === 'tp_hit') && !price) {
    errors.push(`price is required for a ${type} signal (the price the position was closed at)`);
  }
  if (type === 'update' && !entry && !sl && tps.length === 0) {
    errors.push('update needs at least one of entry, sl or tp');
  }

  const notes = asText(input.notes || input.text);
  if (type === 'notice' && !notes) errors.push('notes is required for a notice');
  if (notes.length > MAX_NOTES) errors.push(`notes must be ${MAX_NOTES} characters or fewer`);

  const label = asText(input.label);
  if (label.length > 64) errors.push('label must be 64 characters or fewer');

  const volume = asText(input.volume);
  const ticket = asText(input.ticket);
  const pnl = asText(input.pnl);
  const rr = asText(input.rr);

  if (errors.length > 0) return { ok: false, signal: null, errors };

  return {
    ok: true,
    signal: {
      type,
      symbol,
      side: side || '',
      entry,
      sl,
      price,
      tps,
      volume,
      ticket,
      pnl,
      rr,
      label,
      notes,
      receivedAt: new Date().toISOString(),
    },
    errors: [],
  };
}
