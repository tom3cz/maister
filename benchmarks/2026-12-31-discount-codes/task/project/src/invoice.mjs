import { findProduct } from './catalog.mjs';
import { subtotal } from './cart.mjs';
import { format, percentOf } from './money.mjs';

export function buildInvoice(cart) {
  const lines = cart.lines.map(({ sku, quantity }) => {
    const { name, price, taxRate } = findProduct(sku);
    const net = price * quantity;
    return { sku, name, quantity, net, tax: percentOf(net, taxRate) };
  });
  const net = subtotal(cart);
  const tax = lines.reduce((sum, line) => sum + line.tax, 0);
  return { lines, subtotal: net, tax, total: net + tax };
}

export function renderInvoice(invoice) {
  const rows = invoice.lines.map((line) => `${line.quantity} x ${line.name}: ${format(line.net)}`);
  return [...rows, `Subtotal: ${format(invoice.subtotal)}`, `Tax: ${format(invoice.tax)}`, `Total: ${format(invoice.total)}`].join('\n');
}
