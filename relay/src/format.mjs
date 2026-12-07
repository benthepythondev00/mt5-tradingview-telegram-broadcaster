const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };
const MAX_MESSAGE = 4000;

export function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, (character) => HTML_ESCAPES[character]);
}

function header(signal) {
  const symbol = escapeHtml(signal.symbol);
  const side = signal.side ? signal.side.toUpperCase() : '';
  const price = signal.price ? ` @ ${escapeHtml(signal.price)}` : '';
  switch (signal.type) {
    case 'entry':
      return `<b>${side} ${symbol}</b>${signal.entry ? ` @ ${escapeHtml(signal.entry)}` : ''}`;
    case 'update':
      return `<b>${side ? `${side} ` : ''}${symbol} update</b>`;
    case 'close':
      return `<b>CLOSE ${symbol}</b>${price}`;
    case 'sl_hit':
      return `<b>STOP LOSS ${symbol}</b>${price}`;
    case 'tp_hit':
      return `<b>TAKE PROFIT ${symbol}</b>${price}`;
    default:
      return '';
  }
}

/**
 * Build the Telegram HTML message for one normalized signal.
 */
export function formatSignal(signal, options = {}) {
  const label = signal.label || options.label || '';
  const lines = [];

  if (signal.type === 'notice') {
    lines.push(`<b>${escapeHtml(label || 'Signal relay')}</b>`);
    lines.push(escapeHtml(signal.notes));
  } else {
    lines.push(header(signal));
    if (signal.type !== 'entry' && signal.entry) lines.push(`Entry ${escapeHtml(signal.entry)}`);
    if (signal.sl) lines.push(`SL ${escapeHtml(signal.sl)}`);
    signal.tps.forEach((tp, index) => {
      const name = signal.tps.length > 1 ? `TP${index + 1}` : 'TP';
      lines.push(`${name} ${escapeHtml(tp)}`);
    });
    if (signal.volume) lines.push(`Volume ${escapeHtml(signal.volume)}`);
    if (signal.rr) lines.push(`R:R ${escapeHtml(signal.rr)}`);
    if (signal.pnl) lines.push(`P/L ${escapeHtml(signal.pnl)}`);
    if (signal.notes) lines.push(escapeHtml(signal.notes));
    if (signal.ticket) lines.push(`Ticket ${escapeHtml(signal.ticket)}`);
    if (label) lines.push(escapeHtml(label));
  }

  const message = lines.filter(Boolean).join('\n');
  return message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE - 3)}...` : message;
}
