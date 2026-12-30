import { addLine, removeLine } from './cart.mjs';
import { applyDiscount, removeDiscount } from './discounts.mjs';
import { AppError } from './errors.mjs';
import { toCsv } from './export.mjs';
import { buildInvoice, renderInvoice } from './invoice.mjs';
import { loadCart, saveCart } from './store.mjs';

const [file, command, ...args] = process.argv.slice(2);

try {
  const cart = loadCart(file);
  if (command === 'add') saveCart(file, addLine(cart, args[0], Number(args[1])));
  else if (command === 'remove') saveCart(file, removeLine(cart, args[0]));
  else if (command === 'apply') saveCart(file, applyDiscount(cart, args[0]));
  else if (command === 'remove-code') saveCart(file, removeDiscount(cart));
  else if (command === 'show') console.log(renderInvoice(buildInvoice(cart)));
  else if (command === 'export') process.stdout.write(toCsv(buildInvoice(cart)));
  else throw new AppError('COMMAND_UNKNOWN', `No command ${command}`);
} catch (error) {
  if (!(error instanceof AppError)) throw error;
  console.error(`${error.code}: ${error.message}`);
  process.exitCode = 1;
}
