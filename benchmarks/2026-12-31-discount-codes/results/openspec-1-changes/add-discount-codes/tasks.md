# Tasks

## 1. Error codes and code lookup

- [x] 1.1 Add `DISCOUNT_UNKNOWN`, `DISCOUNT_EXPIRED` and `DISCOUNT_MIN_SUBTOTAL` to `ERROR_CODES` in `src/errors.mjs`; verify `new AppError('DISCOUNT_UNKNOWN', ...)` is accepted and an unlisted code still throws.
- [x] 1.2 Create `src/discounts.mjs` that loads `data/discounts.json` relative to the module, and normalizes input with trim and upper-case; verify a unit test loads `SPRING10` for input `"  spring10 "`.

## 2. Applying and removing codes

- [x] 2.1 Implement `applyDiscount(cart, code, { now })` with the three refusals (unknown, expired by UTC date, below `minSubtotal` using `subtotal(cart)`), returning a new cart and never mutating the input; verify tests cover unknown code, expiry at 23:59:59Z and 00:00Z of the day after, minimum at 1999 and 2000, and that the input cart is unchanged.
- [x] 2.2 Implement `removeDiscount(cart)` returning a new cart with `discountCode: null`; verify it keeps the lines and is a no-op when there is no code.
- [x] 2.3 Update `createCart`, `addLine` and `removeLine` in `src/cart.mjs` to return `{ ...cart, lines }` so the code is kept; update the existing expectations in `test/orders.test.mjs` for the `discountCode: null` field; verify adding and removing lines on a discounted cart keeps `SPRING10`.

## 3. Invoice pricing

- [x] 3.1 Add the discount computation in `src/discounts.mjs`: base is goods net only, percent uses `percentOf(base, value)`, fixed is capped at base, zero when below `minSubtotal` or when the stored code no longer resolves; verify tests for `SPRING10` on goods 6548 (655), `BIG100` capped at 6548, a gift-card-only cart (0), and a stored unknown code (0, no throw).
- [x] 3.2 Update `buildInvoice` in `src/invoice.mjs` to add `discount` on the invoice and each line via largest-remainder split, tax as `percentOf(net - discount, taxRate)`, `total = subtotal - discount + tax`, and `invoice.discountCode` set only when a discount applies; verify tests that line discounts sum exactly to the invoice discount for the 655 split over lines 2598 and 3950 (259 and 395 plus one cent to the largest remainder, giving 260 and 395), that gift card lines have 0, that totals reconcile, and that the below-minimum invoice has discount 0 with the code still on the cart.
- [x] 3.3 Update `renderInvoice` to print `Discount (<CODE>): -<amount>` after the `Subtotal` line only when `invoice.discount > 0`; verify the exact rendered text for `SPRING10` on subtotal 6548 and that no discount line appears without a code.

## 4. CSV export

- [x] 4.1 Add `discount` as the fifth column in `src/export.mjs` (after `tax`) with each line's discount formatted as decimal; update the existing CSV expectation in `test/orders.test.mjs`; verify the header is `sku,quantity,net,tax,discount` and the first four columns are unchanged.

## 5. Saved carts

- [x] 5.1 Change `src/store.mjs` to write version 3 with `discountCode`, chain the upgrade 1 → 2 → 3 so version 2 files get `discountCode: null`, and make `loadCart` return `discountCode`; verify tests that a saved cart with `SPRING10` loads with the code, that a version 2 file loads with lines and no code, that a version 1 file still loads, and that a version 3 file written by this build keeps `version: 3`.

## 6. CLI and documentation

- [x] 6.1 Add `apply <code>` and `remove-code` to `src/cli.mjs`; a refused code prints the error code to stderr, exits non-zero and leaves the file unchanged; verify with a test that runs the CLI on a temp cart file for `apply spring10` (saved with `SPRING10`), `apply NOPE` (stderr `DISCOUNT_UNKNOWN`, exit code 1, file unchanged) and `remove-code`.
- [x] 6.2 Update `README.md` to list `apply <code>` and `remove-code` in the command list and to note that cart files are version 3 with a rollback caveat; verify the README lists both commands.

## 7. Integration check

- [x] 7.1 Run `npm test` and confirm all tests pass, then run an end-to-end CLI session on a fresh cart file (`add MUG 2`, `add BOOK 1`, `apply " spring10 "`, `show`, `export`) and verify the output shows `Discount (SPRING10): -6.55` and a CSV `discount` column whose values sum to 655.

## Workflow follow-up

- Archive the change after review.
