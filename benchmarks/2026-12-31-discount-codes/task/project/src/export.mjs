import { format } from './money.mjs';

const COLUMNS = ['sku', 'quantity', 'net', 'tax'];

/** One row per invoice line. */
export function toCsv(invoice) {
  const rows = invoice.lines.map((line) => [line.sku, line.quantity, format(line.net), format(line.tax)].join(','));
  return [COLUMNS.join(','), ...rows].join('\n') + '\n';
}
