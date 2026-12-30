import { findProduct } from './catalog.mjs';
import { subtotal } from './cart.mjs';
import { lineDiscounts } from './discounts.mjs';
import { format, percentOf } from './money.mjs';

export function buildInvoice(cart) {
  const off = lineDiscounts(cart, cart.lines.map((l) => findProduct(l.sku).price * l.quantity));
  const lines = cart.lines.map(({ sku, quantity }, i) => {
    const { name, price, taxRate } = findProduct(sku);
    const net = price * quantity;
    return { sku, name, quantity, net, discount: off[i], tax: percentOf(net - off[i], taxRate) };
  });
  const net = subtotal(cart);
  const tax = lines.reduce((sum, line) => sum + line.tax, 0);
  const discount = off.reduce((a, b) => a + b, 0);
  return { lines, subtotal: net, discount, discountCode: cart.discountCode, tax, total: net - discount + tax };
}

export function renderInvoice(invoice) {
  const rows = invoice.lines.map((line) => `${line.quantity} x ${line.name}: ${format(line.net)}`);
  return [...rows, `Subtotal: ${format(invoice.subtotal)}`, ...(invoice.discount ? [`Discount (${invoice.discountCode}): ${format(-invoice.discount)}`] : []), `Tax: ${format(invoice.tax)}`, `Total: ${format(invoice.total)}`].join('\n');
}
