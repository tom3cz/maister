# Implementation Plan: Discount codes for carts

## TL;DR
- Five task groups in one chain: persistence and errors, then the discount module, then the invoice split, then render, CSV and CLI, then a test review.
- Each group builds on the one before, so the executor runs them in order, one wave each (five waves); nothing runs in parallel.
- About 23 tests in groups 1 to 4, plus at most 10 in the review group; every requirement 1 to 22 is served by a group.

## Key Decisions
- Five groups, linear order: each group touches a file the next one needs (errors → discount module → invoice → render/CLI), so no two groups can safely run together.
- The CSV exact-string test moves from group 1 (in the spec's step 1) to group 4, because `toCsv` only gains the `discount` column in group 4; updating it in group 1 would fail the suite until group 4.
- Group 1 therefore carries 3 new tests, not 4; the total count is unchanged in substance.
- `allocateDiscount` lives in `src/discounts.mjs` (group 2) and `buildInvoice` in `src/invoice.mjs` only calls it (group 3); `cart.mjs` never imports `discounts.mjs`, which keeps the import graph acyclic.
- The minimum is checked against `subtotal(cart)` including gift-card lines, and leftover cents go to the earlier eligible lines in cart order — both operator answers, carried unchanged.
- Expiry is checked only in `applyDiscount`; `buildInvoice` takes no date.
- CLI tests use SPRING10 or FIVER with a cart of at least 2000, never MAY20, because the CLI reads the real clock and MAY20 expired on 2026-05-31.
- Gift-card lines get discount 0 and are excluded from the base; a gift-card-only cart accepts a valid code with zero discount and prints no discount line.
- Group tiers: group 2 and group 3 are deep (business rules and exact integer splitting); groups 1 and 4 standard; group 5 light.

## Open Questions / Risks
- **A gift card can unlock a discount on goods.** GIFT50 (5000) plus a PEN (333) passes FIVER's 2000 minimum, and FIVER then takes 333 off the pen. This is the operator's gift-card answer. It would change only if you decide that only goods count toward `minSubtotal`; that means checking against the eligible base in `applyDiscount` and adding one test in group 2.
- **Expiry is not rechecked on invoices.** A code applied on its last day keeps applying to that cart afterwards. This is the task's stated behaviour; `buildInvoice` takes no date and group 3 adds a test that pins it.
- **A stored code removed from the file is silent.** `show` prints no discount line and no warning for a code that is no longer in `data/discounts.json`. You have not yet chosen whether to add a warning; that would be a new step in group 4.
- **The `minSubtotal` equality boundary is not reachable with the current catalog.** Group 2 tests strictly-below (refused) and above (accepted) only; the check is `subtotal < minSubtotal` → refused.
- **The leftover cent goes to the earlier line even when that line's share was exact.** Operator's rule; group 3's split test pins the 260/395/33 case.
- **An entry whose `type` is neither `percent` nor `fixed` is only tested through `amountOf`.** The data file has no such entry, so `buildInvoice` giving 0 for it cannot be exercised with real data; group 2 checks `amountOf({ type: 'other', value: 5 }, 100) === 0` and that is the only test for requirement 22.
- **An older build drops `discountCode` on save.** `VERSION` stays 2 by operator decision, so a build without this change that loads and re-saves a cart silently removes the code. This is a followup if the change is ever reverted.

## Overview
Total Steps: 25
Task Groups: 5
Expected Tests: 23 in groups 1–4 (3 + 7 + 8 + 5), plus at most 10 in group 5 → 23–33 total

## Implementation Steps

### Task Group 1: Errors, cart and persistence
**Dependencies:** None
**Files to Modify:** src/errors.mjs, src/cart.mjs, src/store.mjs, test/orders.test.mjs
**Tier:** standard — optional field in the saved file with no version change, touching existing load and save paths
**Serves:** 17, 18, 20
**Estimated Steps:** 5

- [x] 1.0 Complete errors, cart and persistence layer
  - [x] 1.1 Write 3 focused tests in `test/orders.test.mjs`
    - `addLine` and `removeLine` keep `discountCode` on a cart that has one
    - `saveCart` then `loadCart` returns the same `discountCode`
    - A cart without a code saves with no `discountCode` key and loads deep-equal to the original; the file has `version: 2`
    - Do NOT update the CSV exact-string test here; it moves to group 4
  - [x] 1.2 Add `DISCOUNT_UNKNOWN`, `DISCOUNT_EXPIRED` and `DISCOUNT_MIN_SUBTOTAL` to `ERROR_CODES` in `src/errors.mjs`
    - Reuse: the existing `AppError` and `ERROR_CODES` pattern
  - [x] 1.3 Change `addLine` and `removeLine` in `src/cart.mjs` to return `{ ...cart, lines }` so `discountCode` survives
    - `createCart` stays `{ lines: [] }`
  - [x] 1.4 Change `saveCart` and `loadCart` in `src/store.mjs`
    - `saveCart` writes `{ version: VERSION, lines, discountCode }`; `JSON.stringify` drops the key when it is undefined
    - `loadCart` returns `{ lines }` plus `discountCode` only when the file has one; `VERSION` stays 2; `upgrade` is unchanged
  - [x] 1.5 Ensure group 1 tests pass
    - Run ONLY the 3 tests written in 1.1
    - Do NOT run the entire test suite

**Acceptance Criteria:**
- The 3 new tests pass
- `ERROR_CODES` contains the three `DISCOUNT_*` codes
- `addLine` and `removeLine` keep `discountCode`; a saved cart without a code has no `discountCode` key in the file

### Task Group 2: Discount module
**Dependencies:** 1
**Files to Modify:** src/discounts.mjs, test/discounts.test.mjs, test/orders.test.mjs
**Tier:** deep — lookup normalisation, refusal order, expiry and the allocation rule for money
**Serves:** 1, 2, 3, 4, 5, 6, 9, 22
**Estimated Steps:** 5

- [x] 2.0 Complete discount module
  - [x] 2.1 Write 7 focused tests in `test/discounts.test.mjs`
    - Case and whitespace normalisation: `'  spring10 '` gives `discountCode === 'SPRING10'`; a mixed-case stored entry is returned as written in `data/discounts.json` (read the file in the test and compare)
    - Replacement: applying FIVER to a cart with SPRING10 leaves one `discountCode` key equal to `FIVER`
    - `DISCOUNT_UNKNOWN` is thrown for `'NOPE'`, and the input cart object is unchanged afterwards
    - MAY20 applied with `now` at `2026-05-31T23:59:00Z` succeeds; with `now` at `2026-06-01T00:00:00Z` it throws `DISCOUNT_EXPIRED`
    - FIVER on MUG×1 + PEN×2 (1965) throws `DISCOUNT_MIN_SUBTOTAL`; on MUG×1 + PEN×3 (2298) it succeeds
    - FIVER on an empty cart throws
    - `removeDiscount` returns a cart with no `discountCode` key and the same `lines`
  - [x] 2.2 Implement the loader and `applyDiscount` in `src/discounts.mjs`
    - Load `data/discounts.json` once at module load via `fileURLToPath(new URL('../data/discounts.json', import.meta.url))`
    - Normalise with `String(code ?? '').trim().toUpperCase()`, match against `entry.code.toUpperCase()`
    - Check order: unknown → `DISCOUNT_UNKNOWN`; `expires` present and `now.toISOString().slice(0, 10) > expires` → `DISCOUNT_EXPIRED`; `minSubtotal` present and `subtotal(cart) < minSubtotal` → `DISCOUNT_MIN_SUBTOTAL`
    - Return `{ ...cart, discountCode: entry.code }`; a refusal throws and touches nothing
    - Reuse: `subtotal` from `src/cart.mjs`, `AppError` from `src/errors.mjs`
  - [x] 2.3 Implement `removeDiscount` and `amountOf` in `src/discounts.mjs`
    - `amountOf(entry, base)`: `percentOf(base, value)` for `percent`, `value` for `fixed`, 0 for any other type; export it
    - `removeDiscount` returns a new cart without the `discountCode` key
  - [x] 2.4 Implement `allocateDiscount(cart, lines)` in `src/discounts.mjs`
    - No `discountCode`, unknown stored code, or `subtotal(cart) < minSubtotal` → discount 0, all shares 0
    - Eligible lines are those whose `findProduct(sku).kind` is not `'giftcard'`; `base` is the sum of their nets; `base` 0 → discount 0
    - Amount is `amountOf(entry, base)` capped at `base`; each eligible line gets `Math.floor(amount * net / base)`; the leftover cents go one each to the earliest eligible lines in cart order; gift-card lines get 0
    - Returns `{ discount, discounts }` with `discounts` aligned to `lines`
    - Reuse: `findProduct` from `src/catalog.mjs`, `percentOf` from `src/money.mjs`
  - [x] 2.5 Ensure group 2 tests pass
    - Run ONLY the 7 tests in `test/discounts.test.mjs` written in 2.1, plus the two checks added to existing tests in 2.1 (no new tests)
    - Do NOT run the entire test suite

**Acceptance Criteria:**
- The 7 discount tests pass
- `amountOf({ type: 'other', value: 5 }, 100) === 0`
- `src/cart.mjs` does not import `src/discounts.mjs`

### Task Group 3: Invoice split and tax
**Dependencies:** 2
**Files to Modify:** src/invoice.mjs, test/discounts.test.mjs
**Tier:** deep — integer split across lines with leftover cents, and tax computed after each line's discount
**Serves:** 7, 8, 10, 11, 12, 13, 19, 22
**Estimated Steps:** 5

- [x] 3.0 Complete invoice math
  - [x] 3.1 Write 8 focused tests in `test/discounts.test.mjs`
    - Exact split: SPRING10 on MUG×2, BOOK×1, PEN×1 (base 6881) gives discount 688 and line discounts 260, 395, 33
    - Tax after discount: SPRING10 on MUG×2 gives discount 260, MUG tax `percentOf(2598 - 260, 23)` = 538, total 2876; `subtotal` stays 2598
    - Cap: BIG100 (fixed 10000) on a PEN×1 cart gives discount 333 and total 0; `amountOf({ type: 'other', value: 5 }, 100) === 0`
    - Gift card excluded: SPRING10 on GIFT50×1 + MUG×1 gives discount 130; the GIFT50 line has `discount === 0` and `tax === 0`
    - Minimum re-checked on the invoice: MUG×1 + PEN×3 with FIVER (discount 500), then remove PEN → `discount === 0`, no `discountCode`, stored code still on the cart
    - Stored code missing from the file: a cart with `discountCode: 'GONE'` gives `discount === 0` and no exception
    - No-code invoice unchanged: `test/orders.test.mjs` expectations still hold, and every line `discount` is 0
    - Expiry not checked by `buildInvoice`: a cart with MAY20 applied with `now` on 2026-05-31 still gets a discount on the invoice built later
  - [x] 3.2 Update `buildInvoice` in `src/invoice.mjs` to call `allocateDiscount(cart, lines)`
    - Each line gets `discount` and `tax = percentOf(net - discount, taxRate)`
    - Keep `net` and `subtotal` before the discount; `total = subtotal - discount + tax`
    - Carry `discountCode` on the invoice only when `discount > 0`
  - [x] 3.3 Add `discount` to each line and to the invoice object
    - Line fields: `sku, name, quantity, net, discount, tax`
    - Invoice: `{ lines, subtotal, discount, tax, total }` plus `discountCode` when `discount > 0`
    - Reuse: `allocateDiscount` from group 2
  - [x] 3.4 Confirm `buildInvoice` does not read a date and does not import `cart.mjs` in a way that creates a cycle
    - Review only; no new test
  - [x] 3.5 Ensure group 3 tests pass
    - Run ONLY the 8 tests written in 3.1 and the existing invoice expectations in `test/orders.test.mjs`
    - Do NOT run the entire test suite

**Acceptance Criteria:**
- The 8 invoice tests pass
- Every invoice's `total === subtotal - discount + tax` in every test case
- The sum of line discounts equals `invoice.discount` in every test case
- Existing expectations in `test/orders.test.mjs` still pass unchanged

### Task Group 4: Render, CSV and CLI
**Dependencies:** 3
**Files to Modify:** src/invoice.mjs, src/export.mjs, src/cli.mjs, README.md, test/orders.test.mjs, test/discounts.test.mjs
**Tier:** standard — mirrors existing render, export and dispatch code with new lines
**Serves:** 14, 15, 16, 19, 21
**Estimated Steps:** 6

- [x] 4.0 Complete render, CSV and CLI
  - [x] 4.1 Write 5 focused tests
    - In `test/discounts.test.mjs`: `renderInvoice` of SPRING10 on MUG×2 + BOOK×1 contains `Discount (SPRING10): -6.55` directly after `Subtotal: 65.48`
    - In `test/discounts.test.mjs`: `toCsv(buildInvoice(...))` for SPRING10 on MUG×2 + BOOK×1 equals `sku,quantity,net,tax,discount\nMUG,2,25.98,5.38,2.60\nBOOK,1,39.50,1.78,3.95\n`
    - In `test/discounts.test.mjs`: CLI `apply SPRING10` then `show` through `spawnSync('node', ['src/cli.mjs', ...])` prints the discount line
    - In `test/discounts.test.mjs`: CLI `apply FIVER` on a cart below 2000 exits 1, prints `DISCOUNT_MIN_SUBTOTAL: ...` on stderr, and leaves the file byte-identical
    - In `test/discounts.test.mjs`: CLI `remove-code` clears `discountCode` and keeps the lines
  - [x] 4.2 Update the existing CSV exact-string test in `test/orders.test.mjs` to the five-column form with `0.00` in each row
    - Header `sku,quantity,net,tax,discount`; each row ends `,0.00`
  - [x] 4.3 Update `renderInvoice` in `src/invoice.mjs` to print `Discount (${invoice.discountCode}): ${format(-invoice.discount)}` after the Subtotal line only when `invoice.discount > 0`
    - Reuse: `format` from `src/money.mjs`
  - [x] 4.4 Update `COLUMNS` in `src/export.mjs` to `['sku', 'quantity', 'net', 'tax', 'discount']` and append `format(line.discount)` to each row
  - [x] 4.5 Add `apply <code>` and `remove-code` to `src/cli.mjs`
    - `apply <code>`: `saveCart(file, applyDiscount(cart, args[0]))`; no argument is refused with `DISCOUNT_UNKNOWN` through `applyDiscount`
    - `remove-code`: `saveCart(file, removeDiscount(cart))`
    - Errors keep the existing `AppError` → `CODE: message`, exit 1 path; nothing is saved on refusal
    - Update `README.md` line 6 so the CLI bullet lists `apply <code>` and `remove-code` with the other commands
  - [x] 4.6 Ensure group 4 tests pass
    - Run ONLY the 5 tests in 4.1 and the updated CSV test in `test/orders.test.mjs`
    - Do NOT run the entire test suite

**Acceptance Criteria:**
- The 5 new tests and the updated CSV test pass
- `show` and `export` for a cart without a code print the same values as before, plus the `0.00` discount column
- `README.md` line 6 lists `apply <code>` and `remove-code`
- CLI tests never use MAY20

### Task Group 5: Test Review & Gap Analysis
**Dependencies:** 1, 2, 3, 4
**Files to Modify:** test/discounts.test.mjs, test/orders.test.mjs
**Tier:** light — running the suite and checking the listed items, with at most ten gap tests
**Serves:** None
**Estimated Steps:** 4

- [x] 5.0 Review and fill critical gaps
  - [x] 5.1 Review tests from groups 1 to 4 (about 23 tests)
  - [x] 5.2 Analyze gaps for this feature only (requirements 1–22 against the tests)
  - [x] 5.3 Write up to 10 additional strategic tests only where a requirement has no test
  - [x] 5.4 Run the feature tests only (`node --test test/discounts.test.mjs test/orders.test.mjs`), expect 23–33 total; then `npm test` once as a final check, and confirm `src/cart.mjs` has no import of `discounts.mjs`

**Acceptance Criteria:**
- All feature tests pass (about 23–33 total)
- No more than 10 additional tests added
- Every requirement 1–22 has at least one passing test or a named manual check

## Execution Order

1. Group 1: Errors, cart and persistence (5 steps)
2. Group 2: Discount module (5 steps, depends on 1)
3. Group 3: Invoice split and tax (5 steps, depends on 2)
4. Group 4: Render, CSV and CLI (6 steps, depends on 3)
5. Group 5: Test Review & Gap Analysis (4 steps, depends on 1, 2, 3, 4)

## Standards Compliance

No Maister standards found.

Project convention source: `CONVENTIONS.md` applies to every group (integer cents; `percentOf` for percentages; pure functions returning new objects; `AppError` with codes in `ERROR_CODES`; CSV columns appended last; saved carts keep a version; README lists every CLI command).

## Notes

- Test-Driven: Each group starts with its tests
- Run Incrementally: Only the new tests after each group; the full suite runs once in group 5
- Mark Progress: Check off steps as completed
- Reuse First: `subtotal`, `findProduct`, `percentOf`, `format`, `AppError`, the `store.mjs` version pattern, the `export.mjs` COLUMNS list, the `cli.mjs` dispatch, and the `cart()` helper in `test/orders.test.mjs`
