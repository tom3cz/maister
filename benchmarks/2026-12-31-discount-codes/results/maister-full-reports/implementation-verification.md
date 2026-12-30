# Implementation Verification: Discount codes for carts

## TL;DR
- Verdict: passed. The tests pass (31 of 31), the spec and decisions are met, and the one warning and its follow-up were fixed and re-checked.
- One warning from the first review (unreadable codes file) was fixed in two steps; the re-checks found nothing new.
- Info items remain open for you to judge; none blocks the change.

## Key Decisions
- Verdict passed: no critical or warning issue is open after cycle 3; the info items are listed below and not fixed, since only critical and warning items are fixed without asking.

## Open Questions / Risks
- A gift card counts toward the minimum subtotal, so a gift card can unlock a discount on goods (decided by you at gap approval; stays as recorded).
- A code applied on its last day keeps discounting afterwards, because expiry is checked only on apply (the task's stated behaviour).
- Apply with no code prints "No discount code undefined"; the message could be clearer.
- A negative quantity in a hand-edited cart file gives a negative line discount and an overstated total.
- The minimum-subtotal rule is written twice in src/discounts.mjs; the product lookup happens three times per line.
- Requirement 22 on the buildInvoice path has no direct test; it is covered through amountOf.

## Executive summary
The change adds discount codes to carts: apply and remove-code commands, three DISCOUNT_* refusals, per-line invoice discounts that add up exactly, tax after discount, gift cards excluded, and the code kept through line changes and save/load.

## Plan verification
All five task groups are complete (25 steps).

## Test results
- npm test: 31 of 31 pass in the implementation phase and in each verification cycle (cycles 1, 2 and 3).
- The project has no lint, format, typecheck or build script.

## Reviews
- Spec conformance: pass (1 info: requirement 22 tested only through amountOf).
- Code risk: cycle 1 warning (unreadable codes file breaks every command) fixed in fix-1-1; re-check showed a second warning (silent full-price invoice when the file is unreadable) fixed in fix-2-1; cycle 3 re-check found no new issue.
- Simplicity: pass (2 info).

## Issues by number (findings.json)
1. (warning, fixed) Missing or malformed data/discounts.json breaks every command. Fixed: lazy load; carts without a code never read the file.
2. (info, open) apply with no code prints "No discount code undefined".
3. (info, open) Code applied on its last day keeps discounting afterwards. Stated behaviour.
4. (info, open) Gift card counts toward minSubtotal. Operator decision.
5. (info, open) Minimum-subtotal rule written twice.
6. (info, open) Negative quantity in a hand-edited cart file.
7. (info, open) Product looked up three times per line.
8. (info, open) Requirement 22 tested only through amountOf.
- Second warning (fixed in fix-2-1): unreadable codes file gave a silent full-price invoice; now refused with DISCOUNT_UNKNOWN.

## Fix & Re-Verification History
- Issue 1 → lazy load of the codes file → code-risk re-check (cycle 2): resolved; a new warning raised.
- New warning → allocateDiscount refuses on an unreadable file → code-risk re-check (cycle 3): resolved, no new findings.

## Checklist
- [x] Plan complete
- [x] Tests pass
- [x] Spec conformance review
- [x] Code risk review and re-checks
- [x] Simplicity review
