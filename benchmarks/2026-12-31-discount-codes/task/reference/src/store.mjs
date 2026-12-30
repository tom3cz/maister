import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createCart } from './cart.mjs';
import { AppError } from './errors.mjs';

const VERSION = 2;

/** Version 1 kept the lines as `{ sku: quantity }`. */
function upgrade(data) {
  if (data.version === 1) return { version: 2, lines: Object.entries(data.lines).map(([sku, quantity]) => ({ sku, quantity })) };
  return data;
}

export function loadCart(file) {
  if (!existsSync(file)) return createCart();
  const data = upgrade(JSON.parse(readFileSync(file, 'utf8')));
  if (data.version !== VERSION) throw new AppError('FILE_VERSION', `Cannot read version ${data.version}`);
  return { lines: data.lines, ...(data.discountCode ? { discountCode: data.discountCode } : {}) };
}

export function saveCart(file, cart) {
  writeFileSync(file, JSON.stringify({ version: VERSION, lines: cart.lines, discountCode: cart.discountCode }, null, 2) + '\n');
}
