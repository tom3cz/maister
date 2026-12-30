Add discount codes to carts. The codes are in data/discounts.json; `expires` is the last day a code can be applied (UTC).

- New module src/discounts.mjs: `applyDiscount(cart, code, { now = new Date() } = {})` returns the cart with `discountCode` set to the code as written in data/discounts.json, and `removeDiscount(cart)` returns the cart without one. Customers type codes in any letter case and with stray spaces around them. A cart has at most one code; applying another replaces it.
- An unknown code, an expired code, and a cart whose subtotal is below the code's `minSubtotal` are refused with the error codes DISCOUNT_UNKNOWN, DISCOUNT_EXPIRED and DISCOUNT_MIN_SUBTOTAL.
- `buildInvoice` gets `discount` (cents, positive, 0 without a code) on the invoice and on every line. The discount is split over the lines in proportion to their net amounts, and the line discounts add up to the invoice discount exactly. `net` and `subtotal` stay the amounts before the discount; tax is charged on each line after its discount; total = subtotal - discount + tax. A discount never exceeds what it applies to. If the cart later falls below `minSubtotal`, the invoice has no discount until it is above it again; expiry is checked only when a code is applied.
- `renderInvoice` prints `Discount (SPRING10): -6.55` after the subtotal when there is a discount.
- The CSV export gets a `discount` column. The CLI gets `apply <code>` and `remove-code`. The code stays with the cart when lines change and when it is saved and loaded.
- Add tests.
