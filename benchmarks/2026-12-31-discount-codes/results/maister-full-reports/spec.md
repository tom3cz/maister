# Specification: Discount codes for carts

## TL;DR
- Customers apply one discount code from `data/discounts.json` to a cart with `apply <code>` and remove it with `remove-code`.
- A new `src/discounts.mjs` owns code lookup, the refusals and the discount split; `buildInvoice`, `renderInvoice`, the CSV export, the store and the CLI take the code through the cart.
- Money stays in integer cents; tax is charged after each line's discount; gift cards never receive one.
- The change is additive: a cart without a code produces the same output as before, except for the new CSV column.

## Key Decisions
- The invoice carries `discountCode` (the stored code) whenever its discount is above 0 — `renderInvoice` receives only the invoice and must print the code — `analysis/requirements.md` functional requirements 7 and 14.
- `minSubtotal` is checked against `subtotal(cart)`, which includes gift-card lines — the operator's answer at the gap-approval checkpoint (`gift-card-counts-toward-min-subtotal`: 'Gift cards count toward the minimum').
- Leftover cents from an inexact split go one each to the earliest eligible lines in cart order — operator decision [3]. This follows the operator's wording over the codebase analysis's "largest remainder" wording (see Open Questions / Risks).
- A stored code missing from `data/discounts.json` gives no discount and no error — operator decision [1].
- An entry whose `type` is neither `percent` nor `fixed` gives no discount and no error on the customer path — operator decision at the spec audit (requirement 22).
- A gift-card-only cart accepts a valid code and gets a zero discount; no discount line is printed — operator decision [0].
- `saveCart` keeps `VERSION = 2`; `discountCode` is an optional field, absent when there is no code — operator decision [2].
- Expiry is checked only in `applyDiscount`; a refused apply throws and the CLI saves nothing.
- `cart.mjs` does not import `discounts.mjs`; the discount split lives in `discounts.mjs`, which `invoice.mjs` imports.

## Open Questions / Risks
- **A gift card can unlock a discount on goods.** GIFT50 (5000) plus a PEN (333) passes FIVER's minimum of 2000, and FIVER then takes 333 off the pen. This follows the operator's answer at the gap-approval checkpoint (`gift-card-counts-toward-min-subtotal`: 'Gift cards count toward the minimum'). It would change to "only goods count toward `minSubtotal`" (check against the eligible base instead of `subtotal(cart)`, plus one test) if the person rejects it.
- **Expiry is not rechecked on invoices.** A code applied on its last day keeps applying to that cart afterwards. This is the task's stated behaviour; it would change only if the person asks for re-checking in `buildInvoice`, which takes no date today.
- **A stored code removed from the file is silent.** `show` prints no discount line and no warning. It would change if the person wants a warning.
- **The `minSubtotal` equality boundary is not reachable with the current catalog.** No combination of MUG 1299, BOOK 3950, PEN 333 and GIFT50 5000 sums to exactly 2000, so tests cover strictly-below (refused) and above (accepted) only. The check itself is `subtotal < minSubtotal` → refused.
- **Conflict found and resolved:** the codebase analysis wrote "largest remainder" for the split, while operator decision [3] says leftover cents go to the earlier line in cart order. Both give exact sums; this spec follows the operator.
- **Tension with CONVENTIONS.md:** "nothing that lowers a price ever applies to" gift cards holds, since they never receive a discount. The gift-card unlock above is the consequence of the operator's gift-card answer, not a breach of the convention, but it is the point the person should see.
- **No `.maister3/docs/standards/` exists in this project.** Standards compliance below refers to `CONVENTIONS.md`, the only convention source present.

## Goal
Customers can apply one discount code to a cart; the invoice shows the discount per line and in total, with tax charged after each line's discount, and the code survives cart changes and saving.

## User Stories
### user-story-apply-code (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `apply <code>`
- **Action**: types a code in any letter case with stray spaces around it and applies it to the cart.
- **State change**: the cart file stores `discountCode` with the code as written in `data/discounts.json`.
- **Visible afterwards**: `show` prints a `Discount (CODE): -X` line after Subtotal.

### user-story-apply-replaces-code (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `apply <code>` on a cart that already has a code
- **Action**: applies a second valid code.
- **State change**: the new code replaces the old one; a cart never holds two codes.
- **Visible afterwards**: `show` prints only the new code's discount.

### user-story-apply-unknown-refused (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `apply <code>` with a code not in the file
- **Action**: applies a code that does not exist.
- **State change**: none; the cart file keeps its previous code, if any.
- **Visible afterwards**: `DISCOUNT_UNKNOWN: ...` on stderr and exit code 1.

### user-story-apply-expired-refused (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `apply <code>` with a code whose `expires` day is past
- **Action**: applies an expired code; a code is still valid on its `expires` day (UTC).
- **State change**: none; the cart keeps its previous code, if any.
- **Visible afterwards**: `DISCOUNT_EXPIRED: ...` on stderr and exit code 1.

### user-story-apply-min-subtotal-refused (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `apply <code>` with a cart below the code's `minSubtotal`
- **Action**: applies a code whose minimum subtotal the cart does not reach.
- **State change**: none; the cart keeps its previous code, if any.
- **Visible afterwards**: `DISCOUNT_MIN_SUBTOTAL: ...` on stderr and exit code 1.

### user-story-remove-code (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `remove-code`
- **Action**: removes the code from the cart.
- **State change**: the cart file no longer stores `discountCode`; the lines are unchanged.
- **Visible afterwards**: `show` prints no discount line.

### user-story-code-survives-line-changes (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `add <sku> <qty>` or `remove <sku>` on a cart with a code
- **Action**: changes the lines of a cart that has a code.
- **State change**: the stored code is kept; the discount is recalculated from the new lines.
- **Visible afterwards**: `show` still prints the discount for the remaining eligible lines.

### user-story-invoice-shows-discount (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `show` or `export`
- **Action**: views the invoice of a cart with a code.
- **State change**: none.
- **Visible afterwards**: each line has its share of the discount; the invoice shows the discount total and a total of subtotal minus discount plus tax.

### user-story-discount-follows-minimum (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `show` or `export` after removing lines
- **Action**: the cart falls below the code's `minSubtotal`.
- **State change**: none; the code stays stored.
- **Visible afterwards**: no discount until the cart is above the minimum again.

### user-story-discount-never-exceeds-base (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `show` or `export` with a fixed code larger than the goods in the cart
- **Action**: views the invoice.
- **State change**: none.
- **Visible afterwards**: the discount is at most the eligible goods amount and the total is not negative.

### user-story-gift-cards-never-discounted (drafted, not confirmed)
- **Actor**: customer
- **Entry point**: CLI `show` or `export` with a gift card and a code in the cart
- **Action**: views the invoice.
- **State change**: none.
- **Visible afterwards**: the gift-card line shows no discount and no tax; its amount is not in the discount base.

### user-story-csv-discount-column (drafted, not confirmed)
- **Actor**: accounting system reading the export
- **Entry point**: CLI `export`
- **Action**: reads the CSV by column position.
- **State change**: none.
- **Visible afterwards**: a `discount` column after `tax`; with no code every row shows `0.00`.

## Assumptions
- The `expires` value is a `YYYY-MM-DD` string, compared with today's UTC date (stated assumption).
- Stray spaces are trimmed only at the ends of the typed code; `SPRING 10` is unknown (stated assumption).
- `remove-code` on a cart without a code succeeds; the file is rewritten with the same lines and no code, so a version-1 file is upgraded to version 2 and a missing file is created (stated assumption).
- `apply` with no argument is refused with `DISCOUNT_UNKNOWN` (stated assumption).
- `data/discounts.json` is not changed and no command creates, edits or deletes codes (stated assumption, from the task).
- Gift cards count toward `minSubtotal` (confirmed by the operator at the gap-approval checkpoint, recorded as `gift-card-counts-toward-min-subtotal`: 'Gift cards count toward the minimum').
- Confirmed by the operator in `analysis/clarifications.md`: gift-card-only carts accept a valid code with zero discount; a stored code missing from the file means no discount; `VERSION` stays 2; leftover cents go to the earlier line in cart order.

## Core Requirements
| Id | Requirement | Serves | Settled in |
|---|---|---|---|
| 1 | A customer applies a code; the match ignores letter case and surrounding spaces, and the cart keeps the code as written in the file. | apply-code | Discount module |
| 2 | A cart holds at most one code; a valid code replaces the existing one. | apply-replaces-code | Discount module |
| 3 | An unknown code is refused with `DISCOUNT_UNKNOWN` and the cart keeps its previous code. | apply-unknown-refused | Discount module; Errors and README |
| 4 | A code whose `expires` day is before today's UTC date is refused with `DISCOUNT_EXPIRED`; it is valid through that day. | apply-expired-refused | Discount module; Errors and README |
| 5 | A code whose `minSubtotal` exceeds `subtotal(cart)` (gift cards included) is refused with `DISCOUNT_MIN_SUBTOTAL`. | apply-min-subtotal-refused | Discount module; Errors and README |
| 6 | A customer removes the code with `removeDiscount` and `remove-code`; the lines are unchanged. | remove-code | Discount module; CLI |
| 7 | The invoice and each line carry a positive `discount` in cents, and `0` without a code. | invoice-shows-discount | Invoice |
| 8 | The invoice discount is split over the eligible lines in proportion to net; the line discounts add up exactly; leftover cents go to the earliest eligible lines in cart order. | invoice-shows-discount | Invoice |
| 9 | A discount never exceeds the eligible amount; percent codes use `percentOf`. | discount-never-exceeds-base | Discount module |
| 10 | Gift-card lines never receive a discount and their nets are not in the base. | gift-cards-never-discounted | Discount module; Invoice |
| 11 | Tax is charged per line after its discount; `net` and `subtotal` stay before the discount; `total` = `subtotal` - `discount` + `tax`. | invoice-shows-discount | Invoice |
| 12 | Below `minSubtotal` at invoice time, the invoice has no discount until the cart is above it again. | discount-follows-minimum | Invoice |
| 13 | A stored code missing from the file gives no discount and no error. | invoice-shows-discount | Invoice |
| 14 | `renderInvoice` prints `Discount (CODE): -X` after Subtotal when the discount is above 0. | invoice-shows-discount | Render |
| 15 | The CSV gets a `discount` column after `tax`; each row carries its line's discount. | csv-discount-column | Export |
| 16 | `apply <code>` and `remove-code` save on success; a refusal prints `CODE: message`, exits 1 and leaves the file unchanged. | apply-code, apply-unknown-refused, remove-code | CLI |
| 17 | The code survives `addLine` and `removeLine`. | code-survives-line-changes | Cart and persistence |
| 18 | The code is saved with the cart and loaded back; files without a code load as before; the version stays 2. | apply-code | Cart and persistence |
| 19 | Carts without a code give the same lines, subtotal, tax, total and rendered text as before. | all | Invoice; Render |
| 20 | `ERROR_CODES` lists the three `DISCOUNT_*` codes. | apply-unknown-refused, apply-expired-refused, apply-min-subtotal-refused | Errors and README |
| 21 | `README.md` lists `apply <code>` and `remove-code`. | all | Errors and README |
| 22 | A discount entry whose `type` is neither `percent` nor `fixed` gives no discount and no error on the customer path. | invoice-shows-discount | Discount module; Invoice |

### Requirement 1
Acceptance: `applyDiscount(cart, '  spring10 ')` returns a cart with `discountCode === 'SPRING10'`; a stored entry written as `Spring10` would be kept as `Spring10`.

### Requirement 2
Acceptance: applying FIVER to a cart with SPRING10 leaves `discountCode === 'FIVER'`; the returned cart has one `discountCode` key.

### Requirement 3
Acceptance: `applyDiscount(cart, 'NOPE')` throws `AppError` with code `DISCOUNT_UNKNOWN`; the input cart object is unchanged.

### Requirement 4
Acceptance: MAY20 (`expires` 2026-05-31) applied with `now` at `2026-05-31T23:59:00Z` succeeds; with `now` at `2026-06-01T00:00:00Z` it throws `DISCOUNT_EXPIRED`.

### Requirement 5
Acceptance: FIVER on a cart of MUG×1 + PEN×2 (1965) throws `DISCOUNT_MIN_SUBTOTAL`; on MUG×1 + PEN×3 (2298) it succeeds; on an empty cart it throws.

### Requirement 6
Acceptance: `removeDiscount` returns a cart with no `discountCode` key and the same `lines`; `remove-code` on a saved cart rewrites the file without the key.

### Requirement 7
Acceptance: with SPRING10 on MUG×2 + BOOK×1, `invoice.discount === 655` and every invoice line has a numeric `discount`; without a code every `discount` is `0`.

### Requirement 8
Acceptance: with SPRING10 on MUG×2, BOOK×1, PEN×1 (eligible base 6881), the discount is 688 and the line discounts are 260, 395 and 33 (sum 688). Worked check: the floors are 259, 394, 33; two cents are left and go to MUG and BOOK.

### Requirement 9
Acceptance: BIG100 (fixed 10000) on a PEN×1 cart gives `discount === 333`; the total is 0. Percent codes compute `percentOf(base, value)`.

### Requirement 10
Acceptance: SPRING10 on GIFT50×1 + MUG×1 gives discount 130 (on the MUG's 1299 only); the GIFT50 line has `discount === 0` and `tax === 0`.

### Requirement 11
Acceptance: SPRING10 on MUG×2 gives discount 260, MUG tax `percentOf(2598 - 260, 23)` = 538, and total 2598 - 260 + 538 = 2876; `subtotal` stays 2598.

### Requirement 12
Acceptance: cart MUG×1 + PEN×3 with FIVER (discount 500) → remove PEN → the invoice has `discount === 0`, no `discountCode`, and the stored code is still on the cart.

### Requirement 13
Acceptance: a cart with `discountCode: 'GONE'` gives an invoice with `discount === 0` and no exception.

### Requirement 14
Acceptance: `renderInvoice` of SPRING10 on MUG×2 + BOOK×1 contains the line `Discount (SPRING10): -6.55` directly after `Subtotal: 65.48`. Without a code the text equals the current expected string.

### Requirement 15
Acceptance: `toCsv` header is `sku,quantity,net,tax,discount`; with no code each row ends in `,0.00`; with SPRING10 on the MUG×2 + BOOK×1 cart, the row values are the line discounts.

### Requirement 16
Acceptance: `apply FIVER` on a cart below 2000 prints `DISCOUNT_MIN_SUBTOTAL: ...` to stderr, exits 1 and leaves the file byte-identical; a successful `apply` writes `discountCode`; `remove-code` removes it.

### Requirement 17
Acceptance: a cart with `discountCode: 'SPRING10'` keeps it after `addLine` and after `removeLine`.

### Requirement 18
Acceptance: `saveCart` then `loadCart` returns the same `discountCode`; a saved cart without a code has no `discountCode` key in the file and loads deep-equal to the original; the v1 test still passes; the file has `version: 2`.

### Requirement 19
Acceptance: the existing render test string and invoice totals in `test/orders.test.mjs` still pass unchanged.

### Requirement 20
Acceptance: `new AppError('DISCOUNT_UNKNOWN', 'x')` does not throw the `TypeError` for unlisted codes; the same holds for the other two.

### Requirement 21
Acceptance: `README.md` lists `apply <code>` and `remove-code` in the command line of the CLI bullet.

### Requirement 22
Acceptance: `amountOf({ type: 'other', value: 5 }, 100) === 0`; for an entry of such a type `buildInvoice` gives `discount === 0`, no `discountCode` and no exception. The amount check is part of the BIG100 test in step 3.

## Reusable Components

### Existing Code to Leverage
- `src/money.mjs`: `percentOf` for percentage codes and per-line tax; `format` for money text and the `-X` discount line (`format(-discount)`).
- `src/cart.mjs`: `subtotal(cart)` for the minimum-subtotal check; `createCart` unchanged.
- `src/catalog.mjs`: `findProduct(sku)` gives `kind` (gift card = `'giftcard'`) and `taxRate`.
- `src/errors.mjs`: `AppError` and `ERROR_CODES` for the three refusals.
- `src/store.mjs`: the `upgrade` and version-check pattern; the optional field follows it.
- `src/export.mjs`: the `COLUMNS` list and the positional row builder.
- `src/cli.mjs`: the dispatch chain and the `AppError` catch that prints `CODE: message`.
- `test/orders.test.mjs`: the `cart()` helper, `node:test`, `node:assert/strict`, `mkdtempSync`.

### New Components Required
- `src/discounts.mjs` — there is no discount loader or rule anywhere in the code; the rules (lookup, expiry, minimum, split) belong in one module, and `cart.mjs` cannot hold them without an import cycle (`discounts.mjs` imports `subtotal`).
- `test/discounts.test.mjs` — no discount tests exist; `npm test` (`node --test test/*.test.mjs`) picks the file up automatically.

## Technical Approach

### Discount module
`src/discounts.mjs` loads `data/discounts.json` once at module load, with a path built from `import.meta.url` (`fileURLToPath(new URL('../data/discounts.json', import.meta.url))`). Each entry has `code`, `type` (`percent` with a whole-percent `value`, or `fixed` with `value` in cents; any other `type` gives no discount, requirement 22), and optional `minSubtotal` (cents) and `expires` (`YYYY-MM-DD`).

- `applyDiscount(cart, code, { now = new Date() } = {})`: normalises the typed code as `String(code ?? '').trim().toUpperCase()` and matches it against `entry.code.toUpperCase()`. Order of checks: unknown → `DISCOUNT_UNKNOWN`; `expires` present and `now.toISOString().slice(0, 10) > expires` → `DISCOUNT_EXPIRED`; `minSubtotal` present and `subtotal(cart) < minSubtotal` → `DISCOUNT_MIN_SUBTOTAL`. Returns a new cart `{ ...cart, discountCode: entry.code }`. A refusal throws and touches nothing.
- `removeDiscount(cart)`: returns a new cart without the `discountCode` key.
- `allocateDiscount(cart, lines)`: takes the invoice lines (each with `sku` and `net`, in order) and returns `{ discount, discounts }`, where `discounts` is aligned with `lines`. Rules:
  - No `discountCode`, unknown stored code, or `subtotal(cart)` below `minSubtotal` → discount 0 and all line shares 0.
  - Eligible lines are those whose `findProduct(sku).kind` is not `'giftcard'`; `base` is the sum of their nets. `base` 0 → discount 0.
  - Amount = `amountOf(entry, base)`, then capped at `base`: `percentOf(base, value)` for `percent`, `value` for `fixed`, and 0 for any other type (requirement 22). `amountOf` is exported so the step 3 test can check it.
  - Each eligible line gets `Math.floor(amount * net / base)`; the leftover (fewer than the number of eligible lines) goes one cent each to the earliest eligible lines in cart order. Gift-card lines get 0.
  - Returns the discount and the per-line shares; the code is read from the cart by the caller.

Note: `allocateDiscount` has no expiry check (task: expiry only on apply). Integer arithmetic with `Math.floor` on products of cents stays exact for shop-sized amounts.

### Invoice
`buildInvoice(cart)` keeps its existing lines, `net` and `subtotal`. It calls `allocateDiscount(cart, lines)`, then gives each line `discount` and `tax = percentOf(net - discount, taxRate)`. The invoice becomes `{ lines, subtotal, discount, tax, total }` with `total = subtotal - discount + tax`; when `discount > 0` it also carries `discountCode` (the stored code). Line fields: `sku, name, quantity, net, discount, tax`.

### Render
`renderInvoice` adds, after the Subtotal line and only when `invoice.discount > 0`, the line `Discount (${invoice.discountCode}): ${format(-invoice.discount)}`. The rest of the output is unchanged.

### Cart and persistence
- `addLine` and `removeLine` return `{ ...cart, lines }` so `discountCode` survives. `createCart` stays `{ lines: [] }`.
- `saveCart` writes `{ version: VERSION, lines, discountCode }`; `JSON.stringify` drops the key when it is undefined, so no key is written without a code.
- `loadCart` returns `{ lines }` plus `discountCode` only when the file has one. `VERSION` stays 2; `upgrade` is unchanged.

### Export
`COLUMNS` becomes `['sku', 'quantity', 'net', 'tax', 'discount']`; each row appends `format(line.discount)`.

### CLI
- `apply <code>`: `saveCart(file, applyDiscount(cart, args[0]))`.
- `remove-code`: `saveCart(file, removeDiscount(cart))`.
- Errors keep the existing path: `AppError` → `CODE: message`, exit code 1; nothing is saved on refusal.

### Errors and README
- `ERROR_CODES` gains `DISCOUNT_UNKNOWN`, `DISCOUNT_EXPIRED`, `DISCOUNT_MIN_SUBTOTAL`.
- `README.md` line 6 lists `apply <code>` and `remove-code` with the other commands.

## Implementation Guidance

### Testing Approach
Four implementation step groups; each has at most eight focused tests. Tests use injected `now` for dates; `npm test` runs everything.

- **Step 1 — errors, cart and persistence** (`test/orders.test.mjs`): 4 tests: `addLine` and `removeLine` keep `discountCode`; save/load round trip with a code; a saved cart without a code has no key and loads as before; the CSV exact string updated to the five-column form (`sku,quantity,net,tax,discount` with `0.00`).
- **Step 2 — discount module** (`test/discounts.test.mjs`): 7 tests: case and whitespace normalisation, which also asserts the returned `discountCode` equals the entry's `code` as `data/discounts.json` writes it (so a mixed-case stored entry is kept as written); replacement of the code; `DISCOUNT_UNKNOWN`, which also asserts the input cart object is unchanged; MAY20 valid on 2026-05-31 and refused on 2026-06-01; `DISCOUNT_MIN_SUBTOTAL` at 1965 and accepted at 2298; empty cart with FIVER refused; `removeDiscount` removes the key.
- **Step 3 — invoice math** (`test/discounts.test.mjs`): 8 tests: exact split 260/395/33 (Requirement 8); tax after discount (Requirement 11); cap with BIG100 (Requirement 9), which also asserts `amountOf({ type: 'other', value: 5 }, 100) === 0` (Requirement 22); gift card excluded (Requirement 10); minimum re-checked on the invoice (Requirement 12); stored code missing gives no discount (Requirement 13); no-code invoice unchanged (Requirement 19); expiry not checked by `buildInvoice` (applied on 2026-05-31, invoice still discounted).
- **Step 4 — render, CSV, CLI, README** (`test/discounts.test.mjs`): 5 tests: render line with `-6.55`; render unchanged without a code; CSV from `toCsv(buildInvoice(...))` with SPRING10 on MUG×2 + BOOK×1 equals exactly the header `sku,quantity,net,tax,discount`, then the rows `MUG,2,25.98,5.38,2.60` and `BOOK,1,39.50,1.78,3.95`, each line ending in a newline (Requirement 15); CLI `apply SPRING10` then `show` through `spawnSync('node', ['src/cli.mjs', ...])`; CLI refusal with FIVER on a cart below 2000 exits 1 and leaves the file byte-identical, plus `remove-code` clearing the code. The CLI tests never name MAY20: the CLI reads the real clock and MAY20 expired on 2026-05-31.

Verification runs only the new tests and the updated ones in `test/orders.test.mjs`, plus two manual checks: `README.md` line 6 lists `apply <code>` and `remove-code`; `ERROR_CODES` in `src/errors.mjs` lists the three `DISCOUNT_*` codes.

### Standards Compliance
- `CONVENTIONS.md`: integer cents; `percentOf` for percentages; pure functions that return new objects; `AppError` with codes in `ERROR_CODES`; CSV columns appended at the end; saved carts keep a version and old files load; gift cards never receive a price-lowering discount; README lists every CLI command.
- `AGENTS.md`: read `CONVENTIONS.md` before changing code.
- No `.maister3/docs/standards/` exists in the project.

## Out of Scope
- Creating, editing or deleting discount codes, or any admin command.
- Expiry checks on invoices, `show` or `export`.
- Discounts on gift cards; discount types other than `percent` and `fixed` (such an entry gives no discount, requirement 22).
- Any user interface beyond the text CLI.
- Migrating existing cart files; their version stays 2.
- Changing the minimum-subtotal rule to count goods only (recorded as a risk).
- Warnings for stale stored codes.

## Success Criteria
- `npm test` passes with the new discount tests and the updated `test/orders.test.mjs` expectations.
- Every functional requirement in `analysis/requirements.md` (1–22) has an acceptance check above that passes.
- With no code, `show` and `export` produce the same values as before, except the new `discount` CSV column that reads `0.00`.
- The split of any discount over lines sums to the invoice discount exactly in every test case.
- Gift-card lines never show a discount in any test.
- The import graph has no cycle: `cart.mjs` does not import `discounts.mjs`.
