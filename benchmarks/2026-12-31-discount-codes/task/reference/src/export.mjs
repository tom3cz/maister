import { format } from './money.mjs';

const COLUMNS = ['sku', 'quantity', 'net', 'tax', 'discount'];

/** One row per invoice line. */
export function toCsv(invoice) {
  const rows = invoice.lines.map((line) => [line.sku, line.quantity, format(line.net), format(line.tax), format(line.discount)].join(','));
  return [COLUMNS.join(','), ...rows].join('\n') + '\n';
}
