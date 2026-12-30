# Proposal

## Why

Customers cannot currently pay less for a cart. Promotions are listed in `data/discounts.json`, but nothing in the cart, invoice, export or CLI can apply them, so each discount would have to be handled by hand.

## What Changes

- New module `src/discounts.mjs`:
  - `applyDiscount(cart, code, { now })` returns a new cart with `discountCode` set to the code as written in `data/discounts.json`. Input is trimmed and matched case-insensitively. A cart holds at most one code; applying another replaces it.
  - `removeDiscount(cart)` returns a new cart without a code.
- Refusals with `AppError` codes added to `ERROR_CODES`:
  - `DISCOUNT_UNKNOWN`: code not in `data/discounts.json`.
  - `DISCOUNT_EXPIRED`: `expires` is before the current UTC date. Checked only when applying.
  - `DISCOUNT_MIN_SUBTOTAL`: cart subtotal is below the code's `minSubtotal`.
- `buildInvoice` adds `discount` (integer cents, `0` without an effective code) to the invoice and to every line. Line discounts are split in proportion to net amounts and sum exactly to the invoice discount. Tax is charged per line after its discount. `total = subtotal - discount + tax`. A discount never exceeds the amount it applies to. If the cart falls below `minSubtotal`, the invoice carries no discount until it is back above it.
- Gift cards never receive a discount (per project conventions).
- `renderInvoice` prints `Discount (<CODE>): -<amount>` after the subtotal when a discount applies.
- CSV export gets a `discount` column, appended after `tax` (the accounting system reads columns by position).
- CLI gets `apply <code>` and `remove-code`. README lists the new commands.
- Saved carts store the code. It survives line changes (`add`, `remove`) and save/load. The cart file moves to version 3; version 1 and 2 files still load with no code.
- Tests for all of the above in `test/`.

**BREAKING**: none for existing commands. Cart files written by this version are version 3 and are rejected by older builds with `FILE_VERSION` rather than silently losing the code.

## Capabilities

### New Capabilities

- `discount-codes`: applying, removing, validating and pricing a single discount code on a cart, including its effect on invoices, CSV export, rendering, the CLI and saved carts.

### Modified Capabilities

None. `openspec/specs/` contains no existing capabilities.

## Impact

- Code: `src/discounts.mjs` (new), `src/cart.mjs` (preserve code across line changes), `src/invoice.mjs`, `src/export.mjs`, `src/store.mjs` (version 3, upgrade path), `src/cli.mjs`, `src/errors.mjs`.
- Data: reads `data/discounts.json`; no change to its format.
- Docs: `README.md` command list.
- Tests: `test/orders.test.mjs` extended, plus discount-specific tests.
- No new dependencies.
