# Simplicity review: discount codes for carts (cycle 1, full)

**TL;DR:** The change is lean. It adds one module with no new dependency, no new service and no configuration switch, and it follows the spec's layout. Two `info` findings only: a duplicated minimum-subtotal rule and repeated product lookups. No `warning` or `critical`.

## Profile used

Source: `inferred`. The project has no `project:` key in `.maister3/config.yml` and no `.maister3/docs/project/`, so the fields come from the manifests and README:
- `kind: cli`: `package.json` has no dependencies and a `test` script only; README says `node src/cli.mjs <cart.json> <command>`.
- `deploy: none`: no Dockerfile or chart; README describes running the script locally.
- `exposure: local`: a command-line tool reading a local cart file.
- `data: [files]`: cart JSON files and `data/discounts.json`; no database.
- `scale: single-user`: a CLI on one cart file per run.
- `ui: none`: text output only.

Checks ruled out by this profile (not run, not reported): health and readiness endpoints, rate limiting, CORS, HTTPS, security headers, CSP, error-tracking services, metrics, graceful shutdown, zero-downtime deploys, migrations, connection pooling, transactions, N+1 queries, indexes, query pagination, XSS, loading states.

## Findings

### Warning
None.

### Critical
None.

### Info

1. **Minimum-subtotal rule is written twice.** `src/discounts.mjs:28` (in `applyDiscount`) and `src/discounts.mjs:48` (in `allocateDiscount`) both test `subtotal(cart) < entry.minSubtotal`. The spec's open question on goods-only minimums would need edits in both places. *Simpler form:* one `belowMinimum(entry, cart)` helper called from both. *Saves:* one copy of the rule. Fixable, not risky. (`simp-1`)

2. **Each line's product is looked up three times.** `src/invoice.mjs:8` and `src/invoice.mjs:13` call `findProduct(sku)` for the same line, and `src/discounts.mjs:52` calls it again to read `kind`. The `eligible` list at `src/discounts.mjs:50-52` wraps each line as `{ line, index }` only to get the index back. *Simpler form:* carry `taxRate` and `kind` on the priced lines and pass them into `allocateDiscount`. *Saves:* two lookups per line and the wrapper array. Fixable, not risky. (`simp-2`)

## Checked and not reported

- The spec-mandated module split (`discounts.mjs` holds lookup, rules and allocation; `cart.mjs` does not import it) adds one file and no cycle. Kept.
- `DISCOUNTS` is read once at module load. This is the simplest form of the spec's data file. Kept.
- Two passes for leftover cents are needed to match the operator's rule. Kept.
- The `now` injection and the `amountOf` export serve the tests the spec requires. Kept.
- The conditional `discountCode` on the invoice and on `loadCart` keeps the no-code output unchanged, which the spec requires. Kept.
- No new dependency, build step, service or environment variable.

## Counts

| Severity | Count |
|---|---|
| critical | 0 |
| warning | 0 |
| info | 2 |

Findings file: `.maister3/tasks/development/2026-12-31-discount-codes-carts/verification/simplicity-findings.json`

Verdict: no blocking complexity. The two info items are optional.
