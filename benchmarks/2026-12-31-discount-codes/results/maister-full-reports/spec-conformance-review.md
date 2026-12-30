# Spec Conformance Review: discount codes for carts

**TL;DR:** The code obeys the spec, the clarifications and the recorded decisions. No critical or warning findings. One info finding: Requirement 22's buildInvoice path has no test; the rule itself holds.

**Verdict:** pass (0 critical, 0 warning, 1 info). Cycle 1, full mode.
**Profile:** source: none. Read as a CLI-style local tool (`node src/cli.mjs`, JSON file, no network). Checks ruled out: health endpoints, rate limiting, CORS, HTTPS, headers, CSP, metrics, error tracking, deploys. Checks kept: correctness of rules, failure paths, documentation.
**Brief:** `verification/review-brief-1.json`. Test result passed 31/31 (context only, not filed here). No other checks exist.

## The rules list

Quoted from `implementation/spec.md` (Core Requirements, Decisions) and `analysis/clarifications.md`.

| # | Rule (quoted) | Source | Enforced in |
|---|---|---|---|
| R1 | "the match ignores letter case and surrounding spaces, and the cart keeps the code as written in the file" | spec Req 1 | `src/discounts.mjs:11`, `:31` |
| R2 | "A cart holds at most one code; a valid code replaces the existing one." | spec Req 2 | `src/discounts.mjs:31` (spread overwrites `discountCode`) |
| R3 | "An unknown code is refused with `DISCOUNT_UNKNOWN` and the cart keeps its previous code." | spec Req 3 | `src/discounts.mjs:24`; pure, so the file is untouched (`src/cli.mjs:14`) |
| R4 | "valid through that day" (UTC `expires`) | spec Req 4 | `src/discounts.mjs:25` |
| R5 | "`minSubtotal` exceeds `subtotal(cart)` (gift cards included) is refused" | spec Req 5, decision `gift-card-counts-toward-min-subtotal` | `src/discounts.mjs:28` |
| R6 | "`removeDiscount` and `remove-code`; the lines are unchanged" | spec Req 6 | `src/discounts.mjs:34-37`, `src/cli.mjs:15` |
| R7 | "`discount` in cents, and `0` without a code"; code on the invoice "whenever its discount is above 0" | spec Req 7, Key Decisions | `src/invoice.mjs:19-20` |
| R8 | "split over the eligible lines in proportion to net; ... leftover cents go to the earliest eligible lines in cart order" | spec Req 8, clarification 4 | `src/discounts.mjs:56-67` |
| R9 | "A discount never exceeds the eligible amount; percent codes use `percentOf`." | spec Req 9 | `src/discounts.mjs:17`, `:56` (`Math.min`); `src/money.mjs` |
| R10 | "Gift-card lines never receive a discount and their nets are not in the base." | spec Req 10 | `src/discounts.mjs:50-52` |
| R11 | "Tax is charged per line after its discount; `total` = `subtotal` - `discount` + `tax`." | spec Req 11 | `src/invoice.mjs:15`, `:19` |
| R12 | "Below `minSubtotal` at invoice time, the invoice has no discount" | spec Req 12 | `src/discounts.mjs:48` |
| R13 | "A stored code missing from the file gives no discount and no error." | spec Req 13, clarification 2 | `src/discounts.mjs:47` |
| R14 | "prints `Discount (CODE): -X` after Subtotal when the discount is above 0" | spec Req 14 | `src/invoice.mjs:25-26` |
| R15 | "a `discount` column after `tax`" | spec Req 15, CONVENTIONS (append columns) | `src/export.mjs:4`, `:8` |
| R16 | "a refusal prints `CODE: message`, exits 1 and leaves the file unchanged" | spec Req 16 | `src/cli.mjs:14-15`, `:19-22` (save only after the call returns) |
| R17 | "The code survives `addLine` and `removeLine`." | spec Req 17 | `src/cart.mjs:15`, `:20` |
| R18 | "saved with the cart and loaded back; ... the version stays 2" | spec Req 18, clarification 3 | `src/store.mjs:17`, `:21` |
| R19 | "Carts without a code give the same lines, subtotal, tax, total and rendered text as before." | spec Req 19 | `src/invoice.mjs`, `src/invoice.mjs:26`; `test/orders.test.mjs` |
| R20 | "`ERROR_CODES` lists the three `DISCOUNT_*` codes." | spec Req 20 | `src/errors.mjs:1` |
| R21 | "`README.md` lists `apply <code>` and `remove-code`." | spec Req 21, CONVENTIONS | `README.md:6` |
| R22 | "A discount entry whose `type` is neither `percent` nor `fixed` gives no discount and no error on the customer path." | spec Req 22, decision at spec audit | `src/discounts.mjs:17-19` (`amountOf` returns 0) |
| R23 | Expiry checked only on apply, "not checked on invoices" | spec Key Decisions, Out of Scope | `src/discounts.mjs:25` only; `buildInvoice` takes no date |
| R24 | Import graph: "`cart.mjs` does not import `discounts.mjs`" | spec Technical Approach, Success Criteria | `src/cart.mjs` imports only `catalog.mjs`, `errors.mjs`; no cycle |
| R25 | Gift-card-only cart: valid code accepted, zero discount, no discount line | clarification 1 | `src/discounts.mjs:54` (base 0 → none); `src/invoice.mjs:25` |
| R26 | "`VERSION` stays 2; no upgrade branch added" | clarification 3 | `src/store.mjs:5`, `upgrade` unchanged |
| R27 | Integer cents; money through `percentOf`; functions return new objects | CONVENTIONS | `src/discounts.mjs`, `src/invoice.mjs` (no argument mutation) |

## Findings by severity

### Critical
None.

### Warning
None.

### Info
- **spec-1** `test/discounts.test.mjs:101-107` (category `tests`, refs 22). Requirement 22 asks that `buildInvoice` gives `discount === 0`, no `discountCode` and no exception for an entry of type other. The code does this (`src/discounts.mjs:17-19`, `:56`, `src/invoice.mjs:20`). The test only checks `amountOf` (`test/discounts.test.mjs:105`), which the spec's Step 3 wording accepts. The `buildInvoice` path has no test because `data/discounts.json` has no such entry. Fix: add a test with a stubbed entry, or accept `amountOf` as the evidence in the spec.

## Requirements and stories

- All 22 requirements are built and match their text. Requirement 22 is built; its `buildInvoice` evidence is the info above.
- The spec's worked numbers check out by hand against the code. SPRING10 on 6881 gives 688 split 259+1, 394+1, 33, which is 260/395/33. MUG×2 + BOOK×1 gives 655 and the render line `Discount (SPRING10): -6.55`. MAY20 on 6548 gives 1310 split 520/790.
- Stories followed through the code: apply (CLI → `applyDiscount` → `saveCart`); replace; unknown and expired and minimum refusals (throw before save); remove-code; code survives `addLine`/`removeLine`; invoice and CSV; discount follows minimum; discount never exceeds base; gift cards undiscounted; CSV discount column. Each path ends where the story says.

## Claims against evidence

- Work log "Test suite: passed 31 of 31" and "CLI refusal ... leaves the file byte-identical" are backed by `test/discounts.test.mjs:159-166` and `:220-227`, which assert the file bytes. Not re-run here.
- Work-log "Requirement 22 ... covered through amountOf" is accurate and is the info above.
- The work log's open problem (`apply` with no code prints "No discount code undefined") is the change's own known wording issue. Spec is silent on the message. Not re-reported.

## Docs

- `README.md:6` lists `apply <code>` and `remove-code` (R21 holds). No other project-level doc lists commands or the CSV columns, so none is made false.

## Decisions and recorded risks (not findings)

- Gift cards count toward `minSubtotal` (decision `gift-card-counts-toward-min-subtotal`). A gift card can unlock FIVER for goods; this is recorded in the spec's Open Questions. Not a finding.
- Leftover cents to earlier lines in cart order (clarification 4) is followed, not the codebase analysis's "largest remainder". Not a finding.
- Expiry not rechecked on invoices (spec Out of Scope). Not a finding.

## Files

- Report: `verification/spec-conformance-review.md` (this file)
- Findings: `verification/spec-conformance-findings.json` (one info finding, `spec-1`)
- Processes started: none.
