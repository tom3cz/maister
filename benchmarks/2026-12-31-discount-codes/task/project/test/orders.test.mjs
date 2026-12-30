import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { addLine, createCart, removeLine, subtotal } from '../src/cart.mjs';
import { toCsv } from '../src/export.mjs';
import { buildInvoice, renderInvoice } from '../src/invoice.mjs';
import { loadCart, saveCart } from '../src/store.mjs';

const cart = () => addLine(addLine(createCart(), 'MUG', 2), 'BOOK', 1);

test('adds, merges and removes lines', () => {
  assert.deepEqual(addLine(cart(), 'MUG', 1).lines, [{ sku: 'MUG', quantity: 3 }, { sku: 'BOOK', quantity: 1 }]);
  assert.deepEqual(removeLine(cart(), 'MUG').lines, [{ sku: 'BOOK', quantity: 1 }]);
  assert.equal(subtotal(cart()), 6548);
});

test('builds and renders an invoice', () => {
  const invoice = buildInvoice(cart());
  assert.equal(invoice.tax, 598 + 198);
  assert.equal(renderInvoice(invoice), '2 x Mug: 25.98\n1 x Book: 39.50\nSubtotal: 65.48\nTax: 7.96\nTotal: 73.44');
});

test('exports CSV', () => {
  assert.equal(toCsv(buildInvoice(cart())), 'sku,quantity,net,tax\nMUG,2,25.98,5.98\nBOOK,1,39.50,1.98\n');
});

test('saves, loads and reads version 1', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'orders-')), 'cart.json');
  saveCart(file, cart());
  assert.deepEqual(loadCart(file), cart());
  writeFileSync(file, JSON.stringify({ version: 1, lines: { MUG: 2 } }));
  assert.deepEqual(loadCart(file).lines, [{ sku: 'MUG', quantity: 2 }]);
});
