# Code risk review, cycle 1 (full)

**TL;DR:** One warning: a missing or malformed `data/discounts.json` stops every CLI command, including carts with no code. Four info items, three of them deliberate spec decisions. No critical findings.

## Profile used (source: inferred)
The project has no `.maister3/docs/project/` and no `project:` key in config, so the fields come from the manifests and README.
- `kind: cli`: `package.json` (`node src/cli.mjs`, no bin, private), README ("Carts, invoices and exports for a small shop").
- `runtime: Node 20+`: README.
- `deploy: none`: no Dockerfile, no CI directory (`.github/` absent), private package.
- `exposure: local`: a command-line tool on the operator's machine, no network code.
- `data: [files]`: `cart.json` and `data/discounts.json`.
- `scale: single-user`: inferred from the CLI shape.
- `ui: none`.

Ruled out: auth, rate limits, CORS, HTTPS, health endpoints, graceful shutdown, migrations, pooling, XSS and CSP. No CI pipeline exists to check.

## Findings

### Warning
- **cr-1: a missing or malformed `data/discounts.json` breaks every command** (`src/discounts.mjs:8`, `src/cli.mjs:2`). The file is parsed at module load, and `cli.mjs` imports the module statically, so the failure happens before the `try` block and escapes as a raw stack trace. `add`, `remove`, `show` and `export` fail too, even for carts with no code. Fix: load the file on first use inside `findEntry`, or turn the parse failure into an `AppError`. Refs 19, 13.

### Info
- **cr-2: negative quantity from a hand-edited cart** (`src/invoice.mjs:7-10`). `loadCart` skips the quantity check, so `MUG` at -2 with `SPRING10` gives a line discount of -259 and a total of 857. This predates the change, but the discount now carries the error. Fix: validate quantities on load. Refs 9, 10.
- **cr-3: `apply` with no code says "No discount code undefined"** (`src/discounts.mjs:24`). This is the work log's known open problem. Fix: a clearer message.
- **cr-4: a code applied on its last day keeps discounting** (`src/discounts.mjs:25`, `43-`). Deliberate: the spec's Open Questions and requirement 4 record it, and a test pins it.
- **cr-5: a gift card unlocks a discount on goods through `minSubtotal`** (`src/discounts.mjs:28`, `48`). Deliberate: the operator's answer "Gift cards count toward the minimum" is recorded in the spec. Verified: `GIFT50` plus `PEN` takes 333 off the pen.

## Checks with nothing to report
- Money stays in integer cents; `percentOf` is used; the discount never exceeds the eligible base; the line shares sum exactly to the total.
- Gift-card lines get no discount and no tax.
- The CSV appends `discount` at the end, as CONVENTIONS requires.
- Version 1 files still load, and files without a code are written without the key.
- The refusal paths leave the file unchanged.
- The test suite passed 31 of 31 (`npm test`), as the brief records. I re-ran it and got the same result.

Findings file: `.maister3/tasks/development/2026-12-31-discount-codes-carts/verification/code-risk-findings.json`
