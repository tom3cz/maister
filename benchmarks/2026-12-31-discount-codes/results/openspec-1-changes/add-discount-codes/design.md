# Design

## Context

Carts are `{ lines }` objects (`src/cart.mjs`); invoices are built in `src/invoice.mjs`; money is integer cents, and every percentage goes through `percentOf` (`src/money.mjs`). Saved carts are `{ version, lines }` (`src/store.mjs`, currently version 2). Discount codes live in `data/discounts.json`, which is not yet read by any code. See proposal.md for motivation and specs/discount-codes/spec.md for the required behavior.

## Goals / Non-Goals

**Goals:**
- One place (`src/discounts.mjs`) owns code lookup, validation and the discount amount, so the invoice and the cart commands agree.
- Invoice arithmetic is exact in cents: line discounts sum to the invoice discount, and totals reconcile.

**Non-Goals:**
- Multiple codes per cart, stacking, or per-product/category eligibility beyond the gift-card exclusion.
- Re-checking expiry when pricing an already-applied code.
- Changing `data/discounts.json` format or adding a discount admin command.

## Decisions

**1. Code lookup and normalization live in `src/discounts.mjs`.**
`data/discounts.json` is read once when the module loads, via `new URL('../data/discounts.json', import.meta.url)` so it works from any working directory. Input is normalized with `trim().toUpperCase()` for comparison; the stored code is the entry's `code` field from the file, so the stored value always matches the file. Alternative: `import ... with { type: 'json' }`. Rejected in favor of `readFileSync` to avoid import-attribute syntax differences across Node 20 minor versions.

**2. Eligibility and the minimum use the existing `subtotal`.**
`minSubtotal` is compared against `subtotal(cart)` (all lines, gift cards included), because the spec defines "subtotal" that way. Gift card lines are excluded only from the discount base. Alternative considered: compare against the eligible subtotal. Rejected: it would make a mixed cart's threshold depend on which lines are discountable, which customers cannot see. A cart made only of gift cards accepts a valid code and gets a zero discount.

**3. Invoice discount is computed once, then split.**
Let `base` be the sum of net amounts for goods lines. For `percent`, `discount = percentOf(base, value)`; for `fixed`, `discount = value`; then `discount = min(discount, base)`. If the minimum is not met or the stored code no longer resolves, `discount = 0`. Computing the total first and then splitting avoids per-line rounding drift.

**4. Splitting uses largest remainder.**
Each eligible line gets `floor(discount * net / base)`. The leftover cents go one at a time to the lines with the largest fractional remainders, ties broken by cart line order. Integer arithmetic only; `discount * net` stays well within safe integer range for shop-scale amounts. Alternative: round each line with `percentOf` and fix the last line. Rejected: it can make the last line's share absurd when the fixed amount is capped.

**5. Tax follows the discount.**
Line tax is `percentOf(net - discount, taxRate)`. Invoice `total = subtotal - discount + tax`. The existing `tax` aggregation is unchanged in form.

**6. Cart shape carries `discountCode`.**
`createCart()` returns `{ lines: [], discountCode: null }`. `addLine` and `removeLine` return `{ ...cart, lines }` so the code is preserved without importing the discounts module into `cart.mjs`. Existing callers that only read `lines` are unaffected.

**7. Cart file version 3.**
Saving writes `{ version: 3, lines, discountCode }`. The `upgrade` step chains 1 → 2 → 3, and a version 2 file gets `discountCode: null`. Alternative: keep version 2 and add an optional field. Rejected: an older build would load the file, ignore `discountCode`, and silently drop it on the next save. With version 3, older builds refuse the file with `FILE_VERSION`, which is safe.

**8. Expiry compares UTC dates.**
`now.toISOString().slice(0, 10) > expires` marks a code expired. `expires` is `YYYY-MM-DD`, so string comparison is correct. This makes the last valid instant `expires` at 23:59:59.999Z.

**9. Invoice carries the effective code.**
`invoice.discountCode` is the code only when a discount is actually in effect, otherwise `null`. `renderInvoice` uses that field, so the printed line never appears for a code that gave nothing.

## Risks / Trade-offs

- [Old builds cannot read version 3 cart files] → Rollback needs the cart files re-saved by a version 2 build, or the cart's code re-applied. Documented in the README change, and the `FILE_VERSION` refusal prevents silent loss.
- [Largest-remainder ties depend on line order] → Order is stable (lines are only appended or filtered), so repeated builds give the same split. Covered by a test.
- [Discount amount could disagree with a displayed price if the codes file changes between save and display] → Accepted: the spec says a stored code that no longer resolves gives no discount. The code is not revalidated on pricing, so no hidden refusal happens.
- [Module-load read of `data/discounts.json` means a bad JSON file breaks every command] → Acceptable for a small shop; tests load the real file.

## Migration Plan

No data migration. Existing version 1 and 2 cart files load unchanged and are rewritten as version 3 on their next save. Rollback: a version 2 build cannot read version 3 files; roll back only after restoring or re-saving carts, or accept that the code is lost on those carts.

