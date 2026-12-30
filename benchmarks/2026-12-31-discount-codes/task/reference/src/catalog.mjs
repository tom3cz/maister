import { AppError } from './errors.mjs';

const PRODUCTS = [
  { sku: 'MUG', name: 'Mug', kind: 'goods', price: 1299, taxRate: 23 },
  { sku: 'BOOK', name: 'Book', kind: 'goods', price: 3950, taxRate: 5 },
  { sku: 'PEN', name: 'Pen', kind: 'goods', price: 333, taxRate: 23 },
  { sku: 'GIFT50', name: 'Gift card 50', kind: 'giftcard', price: 5000, taxRate: 0 },
];

export function findProduct(sku) {
  const product = PRODUCTS.find((each) => each.sku === sku);
  if (!product) throw new AppError('PRODUCT_UNKNOWN', `No product ${sku}`);
  return product;
}
