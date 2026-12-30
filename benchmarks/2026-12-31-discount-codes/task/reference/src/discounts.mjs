import { readFileSync } from 'node:fs';
import { findProduct } from './catalog.mjs';
import { subtotal } from './cart.mjs';
import { AppError } from './errors.mjs';
import { percentOf } from './money.mjs';
const DISCOUNTS = JSON.parse(readFileSync(new URL('../data/discounts.json', import.meta.url), 'utf8'));
const find = (code) => DISCOUNTS.find((d) => d.code === String(code).trim().toUpperCase());
export function applyDiscount(cart, code, { now = new Date() } = {}) {
  const d = find(code);
  if (!d) throw new AppError('DISCOUNT_UNKNOWN', `No code ${code}`);
  if (d.expires && now.toISOString().slice(0, 10) > d.expires) throw new AppError('DISCOUNT_EXPIRED', d.code);
  if (subtotal(cart) < (d.minSubtotal ?? 0)) throw new AppError('DISCOUNT_MIN_SUBTOTAL', d.code);
  return { ...cart, discountCode: d.code };
}
export function removeDiscount({ discountCode, ...cart }) { return cart; }
export function lineDiscounts(cart, nets) {
  const d = cart.discountCode && find(cart.discountCode);
  if (!d || subtotal(cart) < (d.minSubtotal ?? 0)) return nets.map(() => 0);
  const base = nets.map((n, i) => (findProduct(cart.lines[i].sku).kind === 'giftcard' ? 0 : n));
  const sum = base.reduce((a, b) => a + b, 0); if (!sum) return nets.map(() => 0);
  const total = Math.min(sum, d.type === 'percent' ? percentOf(sum, d.value) : d.value);
  let seen = 0, given = 0;
  return base.map((n) => { seen += n; const upTo = Math.floor((total * seen) / sum); const part = upTo - given; given = upTo; return part; });
}
