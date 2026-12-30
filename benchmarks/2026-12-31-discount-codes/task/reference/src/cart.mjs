import { findProduct } from './catalog.mjs';
import { AppError } from './errors.mjs';

export function createCart() {
  return { lines: [] };
}

export function addLine(cart, sku, quantity) {
  findProduct(sku);
  if (!Number.isInteger(quantity) || quantity < 1) throw new AppError('QUANTITY_INVALID', `Bad quantity ${quantity}`);
  const known = cart.lines.some((line) => line.sku === sku);
  const lines = known
    ? cart.lines.map((line) => (line.sku === sku ? { ...line, quantity: line.quantity + quantity } : line))
    : [...cart.lines, { sku, quantity }];
  return { ...cart, lines };
}

export function removeLine(cart, sku) {
  if (!cart.lines.some((line) => line.sku === sku)) throw new AppError('LINE_MISSING', `${sku} is not in the cart`);
  return { ...cart, lines: cart.lines.filter((line) => line.sku !== sku) };
}

export function subtotal(cart) {
  return cart.lines.reduce((sum, line) => sum + findProduct(line.sku).price * line.quantity, 0);
}
