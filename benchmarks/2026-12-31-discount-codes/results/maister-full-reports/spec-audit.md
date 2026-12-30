## TL;DR
- Verdict: **mostly compliant, pass-with-concerns**. The spec is implementable as written against the current code: `src/cart.mjs`, `src/invoice.mjs`, `src/store.mjs`, `src/export.mjs`, `src/errors.mjs`, `src/cli.mjs`, `src/catalog.mjs`, `src/money.mjs`, `README.md` and `test/orders.test.mjs` match the spec's claims. No discount code exists yet, as the spec says.
- Every worked number in the spec was recomputed with the existing `percentOf` and `format` and is correct (655; 260/395/33 summing to 688; 130; tax 538 and total 2876; `-6.55`; 1965 and 2298 against 2000).
- Issues: 0 critical, 2 important, 6 minor. Fixable without asking: 7. Needs a decision: 1 (minor).
- The spec wrongly says the gift-card minimum rule was never confirmed. The operator answered it in the gap approval, so the spec's caveat should be corrected.

## Key Decisions
- The spec's gift-card-counts-toward-minimum wording is corrected to cite the operator's gap-approval answer, not "not confirmed by the person" — the run state records that answer (`orchestrator-state.yml:150`, answered by the operator, "Gift cards count toward the minimum").
- The CLI tests in the spec's test plan should name a code that is valid today (SPRING10 or FIVER), because the CLI cannot inject `now` and MAY20 expired on 2026-05-31.
- The worked examples in the spec are kept as they are; they were checked and need no change.

## Open Questions / Risks
- **Unknown discount `type` in the file.** The spec defines `percent` and `fixed` only, and says other types are out of scope, but it does not say what an entry with another type does. The calculation as written would treat it as `fixed`. Decision needed: see finding 7.
- **Rollback loses the code silently.** Keeping `VERSION = 2` (operator decision) means an older build that loads a cart with `discountCode` drops the field on its next save. Nothing in the spec covers this. No change proposed; it is a consequence the person should know about if the change is ever reverted.
- **The leftover-cent rule gives the extra cent to the earlier line even when that line's share was already exact.** This is the operator's choice (earlier line in cart order). The spec states it correctly and no change is proposed.

## Findings

### 1. Gift-card minimum decision recorded as unconfirmed (Medium, fixable)
- **Spec reference**: `implementation/spec.md:11` ("operator decision [4] in the run state; gap-analysis default A"), `:20` (Open Question: "which the person has not explicitly confirmed"), `:122` (Assumption: "not separately confirmed by the person"), and `analysis/requirements.md:106` ("not separately confirmed").
- **Evidence**: `orchestrator-state.yml:150` records the gap-approval decision for question `gift-card-counts-toward-min-subtotal`: answer "Gift cards count toward the minimum (Recommended)", `answered_by: Bench`, `via: terminal`. The gap analysis (`analysis/gap-analysis.md:116-119`) asked the same question. The spec therefore states as unconfirmed a decision that was confirmed.
- **Category**: Incorrect (factual claim about the decision history).
- **Severity**: Medium — a reviewer would reopen a settled business rule.
- **Fixability**: Fixable. Change `:11`, `:122` and `:20` to say the operator answered in the gap approval (question `gift-card-counts-toward-min-subtotal`, answer "Gift cards count toward the minimum"). Keep the tradeoff sentence in the Open Question as a known consequence (a gift card can unlock a discount on goods), with the rejection option unchanged. The same correction applies to `requirements.md:106`.

### 2. Requirement 15's discount-valued CSV rows have no test (Medium, fixable)
- **Spec reference**: Requirement 15 acceptance (`spec.md:193`): "with SPRING10 on the MUG×2 + BOOK×1 cart, the row values are the line discounts."
- **Evidence**: the test plan (`spec.md:270-277`) only updates the CSV exact string to the five-column form with `0.00`. No step names a CSV test with a discount.
- **Category**: Missing (planned test absent).
- **Severity**: Medium — an explicit acceptance criterion would go unverified, and the CSV is read by accounting by position.
- **Fixability**: Fixable. Add to step 4 (or step 3) of the test plan: `toCsv(buildInvoice(cart with SPRING10 on MUG×2 + BOOK×1))` equals `sku,quantity,net,tax,discount\nMUG,2,25.98,5.38,2.60\nBOOK,1,39.50,1.78,3.95\n`. I recomputed these values: discounts 260 and 395; taxes `percentOf(2338,23)` = 538 and `percentOf(3555,5)` = 178.

### 3. CLI tests could pick the expired code (Low, fixable)
- **Spec reference**: step 4 (`spec.md:276`): "CLI `apply` then `show` through `spawnSync`" and "CLI refusal exits 1". The spec names no code for these tests.
- **Evidence**: `data/discounts.json:4` gives MAY20 `expires: "2026-05-31"`. The CLI reads the real clock (`src/cli.mjs` calls `applyDiscount` without `now`, per `spec.md:260`), and today is 2026-12-31, so MAY20 is refused on the CLI path.
- **Category**: Ambiguous (test data choice).
- **Severity**: Low — only if the wrong code is chosen.
- **Fixability**: Fixable. Add to step 4: "CLI tests use SPRING10 (or FIVER with a cart of at least 2000); never MAY20."

### 4. README and the error-code check have no named verification (Low, fixable)
- **Spec reference**: Requirement 21 (`spec.md:211`): "`README.md` lists `apply <code>` and `remove-code`"; Requirement 20 (`spec.md:208`).
- **Evidence**: the test plan (`spec.md:278`) runs "only the new tests and the updated ones", and no step checks the README. Requirement 20 is covered implicitly: every refusal test would throw a `TypeError` if an error code were unlisted (`src/errors.mjs:5`).
- **Category**: Missing (verification step).
- **Severity**: Low.
- **Fixability**: Fixable. Add to the verification line (`spec.md:278`): "and a manual check that `README.md` line 6 lists `apply <code>` and `remove-code`."

### 5. Requirement 1 and 3 acceptance parts are untested (Low, fixable)
- **Spec reference**: Requirement 1 (`spec.md:151`): "a stored entry written as `Spring10` would be kept as `Spring10`"; Requirement 3 (`spec.md:157`): "the input cart object is unchanged."
- **Evidence**: step 2 (`spec.md:274`) tests normalisation and replacement but not a mixed-case stored entry or the unchanged input cart.
- **Category**: Missing (acceptance without a test).
- **Severity**: Low.
- **Fixability**: Fixable. Step 2 already has seven tests and the cap is eight, so add the checks to existing tests rather than new ones: extend the case-normalisation test with a mixed-case stored entry returned as written, and extend the `DISCOUNT_UNKNOWN` test with an assertion that the input cart object is unchanged.

### 6. `remove-code` described as "changes nothing" (Low, fixable)
- **Spec reference**: Assumption (`spec.md:119`): "`remove-code` on a cart without a code succeeds and changes nothing."
- **Evidence**: the CLI calls `saveCart(file, removeDiscount(cart))` (`spec.md:260`), and `saveCart` always rewrites the file (`src/store.mjs:20-21`). On a version-1 file it upgrades the file to version 2, and on a missing file it creates one.
- **Category**: Incorrect (wording of behaviour).
- **Severity**: Low.
- **Fixability**: Fixable. Change to: "`remove-code` on a cart without a code succeeds and saves the cart unchanged in content (the file is rewritten, as `add` and `remove` already do)."

### 7. Discount `type` other than `percent` or `fixed` is undefined (Low, needs decision)
- **Spec reference**: Technical approach (`spec.md:232`): `type` is `percent` or `fixed`; Out of Scope (`spec.md:288`): "discount types other than percent and fixed". The amount formula (`spec.md:239`) reads "`percent` ? `percentOf(base, value)` : `value`", so an entry with another type is treated as fixed.
- **Evidence**: `data/discounts.json` has only `percent` and `fixed` entries (lines 2-5), but the file is hand-maintained.
- **Category**: Ambiguous.
- **Severity**: Low.
- **Fixability**: Needs decision — two plausible behaviours.
- **Options**:
  - (0) Treat an entry with any other type as giving no discount, with no error on the customer path. Recommended.
  - (1) Reject such an entry at apply time with `DISCOUNT_UNKNOWN`, so customers never see it applied.
  - Accept the risk as it stands (the entry is treated as fixed).
- **Recommended**: 0 — it fails safe on the invoice and needs no new error path; the file is controlled by the shop.

### 8. Wrong requirement citation for the invoice `discountCode` rule (Low, fixable)
- **Spec reference**: Key Decision 1 (`spec.md:10`) cites "`analysis/requirements.md` functional requirement 14".
- **Evidence**: requirement 14 (`requirements.md:126`) covers only the render line; the invoice carrying `discountCode` is implied by requirement 7 and by the spec's own rule (`spec.md:246`).
- **Category**: Incorrect (citation).
- **Severity**: Low.
- **Fixability**: Fixable. Change the citation to requirements 7 and 14.

## Verified claims (no change needed)
- Current code matches: `src/cart.mjs:15,20` return `{lines}` only; `src/store.mjs:17,21` load and save only `lines`; `src/export.mjs:3` has the four-column `COLUMNS`; `src/invoice.mjs:13` has no discount; `src/errors.mjs:1` lists five codes; `src/catalog.mjs:7` gives GIFT50 `kind: 'giftcard'`; `README.md:6` lists the four commands; `package.json` runs `node --test test/*.test.mjs`.
- No `.maister3/docs/standards/` exists; `CONVENTIONS.md` is the only convention source.
- No import cycle is created by the planned `discounts.mjs` → `cart.mjs`, `catalog.mjs`, `money.mjs`, `errors.mjs` and `invoice.mjs` → `discounts.mjs`.
- The three `DISCOUNT_*` refusals are reachable with the planned checks (`spec.md:234`).
- The `minSubtotal` equality boundary is unreachable with this catalog (verified: no combination of 1299, 3950, 333 and 5000 sums to 2000), so the spec's note is correct.
- The existing suite passes (`node --test test/*.test.mjs`, fail 0) before the change.

## Recommendations
- Apply the seven fixable changes (findings 1-6 and 8) to `spec.md` and `requirements.md` before planning.
- Decide finding 7 (recommended option 0).
- No code change is needed to close this audit.
