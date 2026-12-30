# Spec Delta

## Purpose

Lets customers apply one promotional discount code to a cart, so that invoices, exports and saved carts reflect the reduced price. Codes are defined in `data/discounts.json`.

## ADDED Requirements

### Requirement: Applying a code sets the cart's single code
The system SHALL apply a discount code to a cart by returning a new cart with the code stored on it. Input is trimmed of surrounding whitespace and matched case-insensitively. The stored code SHALL be the code as written in `data/discounts.json`. Applying a code to a cart that already has one SHALL replace it.

#### Scenario: Lower-case input with spaces
- **WHEN** a customer applies `"  spring10 "` to a cart
- **THEN** the returned cart has the discount code `SPRING10`

#### Scenario: Replacing a code
- **WHEN** a cart with code `SPRING10` has `FIVER` applied and its subtotal is at least 2000
- **THEN** the returned cart has the code `FIVER` and no other code

### Requirement: Removing a code
The system SHALL remove the discount code from a cart by returning a new cart without one. Removing when there is no code SHALL return an equivalent cart.

#### Scenario: Remove an applied code
- **WHEN** a cart with code `SPRING10` is passed to removal
- **THEN** the returned cart has no discount code and its lines are unchanged

### Requirement: Unknown codes are refused
The system SHALL refuse a code that does not match any entry in `data/discounts.json` with the error code `DISCOUNT_UNKNOWN`, and SHALL leave the cart unchanged.

#### Scenario: Unknown code
- **WHEN** a customer applies `"NOPE"`
- **THEN** the system refuses with `DISCOUNT_UNKNOWN`

### Requirement: Expired codes are refused when applied
The system SHALL refuse a code whose `expires` date is before the current UTC date with the error code `DISCOUNT_EXPIRED`. A code is valid through the end of its `expires` day (UTC). Expiry SHALL be checked only when a code is applied.

#### Scenario: Last valid day
- **WHEN** a code with `expires` `2026-05-31` is applied at 2026-05-31T23:59:59Z
- **THEN** the code is accepted

#### Scenario: Day after expiry
- **WHEN** a code with `expires` `2026-05-31` is applied at 2026-06-01T00:00:00Z
- **THEN** the system refuses with `DISCOUNT_EXPIRED`

#### Scenario: Expiry is not rechecked when pricing
- **WHEN** a code applied before its expiry is priced after it has expired
- **THEN** the invoice still shows the discount

### Requirement: Subtotal minimum is enforced when applying
The system SHALL refuse a code whose `minSubtotal` is greater than the cart subtotal with the error code `DISCOUNT_MIN_SUBTOTAL`. A subtotal equal to `minSubtotal` is accepted. The subtotal includes gift card lines.

#### Scenario: Below the minimum
- **WHEN** `FIVER` (minimum 2000) is applied to a cart with subtotal 1999
- **THEN** the system refuses with `DISCOUNT_MIN_SUBTOTAL`

#### Scenario: At the minimum
- **WHEN** `FIVER` is applied to a cart with subtotal 2000
- **THEN** the code is accepted

### Requirement: Invoice discount amount
When a cart has a valid code, the invoice SHALL include a positive integer `discount` in cents. For `percent` codes the invoice discount is the percentage of the eligible net amount, rounded as other percentages are. For `fixed` codes it is the fixed value. The invoice discount SHALL NOT exceed the eligible net amount. Without a code, the discount is `0`.

#### Scenario: Percent code
- **WHEN** `SPRING10` is applied to a cart of goods with net total 6548
- **THEN** the invoice discount is 655

#### Scenario: Fixed code capped at eligible amount
- **WHEN** `BIG100` (fixed 10000) is applied to a cart whose eligible net total is 6548
- **THEN** the invoice discount is 6548

### Requirement: Gift cards are never discounted
Gift card lines SHALL receive no discount and SHALL NOT count toward the eligible net amount. Gift card lines still count toward `subtotal` and the `minSubtotal` check.

#### Scenario: Mixed cart
- **WHEN** `SPRING10` is applied to a cart with goods net 3950 and a gift card line of 5000
- **THEN** the invoice discount is 395 and the gift card line's discount is 0

#### Scenario: Gift card only
- **WHEN** `SPRING10` is applied to a cart containing only a gift card
- **THEN** the code is accepted and the invoice discount is 0

### Requirement: Line discounts are split and sum to the invoice discount
Each invoice line SHALL carry an integer `discount` in cents. The invoice discount SHALL be split across eligible lines in proportion to their net amounts so that the line discounts sum exactly to the invoice discount. Ties in rounding SHALL be resolved in cart line order, deterministically.

#### Scenario: Exact split
- **WHEN** an invoice discount of 655 is split over lines with net 2598 and 3950
- **THEN** the line discounts sum to 655 and each is proportional to its net within one cent

### Requirement: Tax is charged after the line discount
Each line's tax SHALL be computed on its net amount minus its discount, using the product's tax rate. `subtotal` and each line `net` SHALL remain the amounts before the discount. `total` SHALL equal `subtotal - discount + tax`.

#### Scenario: Totals with a discount
- **WHEN** `SPRING10` is applied to a cart of MUG x2 and BOOK x1
- **THEN** `subtotal` is 6548, `discount` is 655, and `total` is `subtotal - discount + tax`, where each line's tax is charged on its net after its discount

### Requirement: Discount follows the subtotal minimum at pricing time
When the cart subtotal is below the code's `minSubtotal` at pricing time, the invoice SHALL carry no discount. The discount SHALL apply again once the subtotal is at or above the minimum. The code remains on the cart throughout.

#### Scenario: Falls below minimum
- **WHEN** `FIVER` is applied at subtotal 2000 and a line is then removed so the subtotal is 1500
- **THEN** the invoice discount is 0 and the cart still has code `FIVER`

#### Scenario: Back above minimum
- **WHEN** a line is added so the subtotal returns to 2000
- **THEN** the invoice discount is 500 again

### Requirement: Code survives line changes and saving
The discount code SHALL remain on the cart when lines are added, merged or removed, and when the cart is saved and loaded.

#### Scenario: Adding a line keeps the code
- **WHEN** a line is added to a cart with code `SPRING10`
- **THEN** the cart still has code `SPRING10`

#### Scenario: Save and load keeps the code
- **WHEN** a cart with code `SPRING10` is saved and loaded again
- **THEN** the loaded cart has code `SPRING10`

### Requirement: Stored code that no longer resolves gives no discount
When a stored code is not found in `data/discounts.json` at pricing time, the invoice SHALL carry no discount and the invoice build SHALL NOT fail.

#### Scenario: Code removed from data
- **WHEN** a cart stored with code `OLD1` is priced and `OLD1` is no longer in `data/discounts.json`
- **THEN** the invoice discount is 0

### Requirement: Invoice rendering shows the discount
When the invoice discount is greater than 0, the rendered invoice SHALL print a line `Discount (<CODE>): -<amount>` directly after the `Subtotal` line, using the cents-to-decimal format used elsewhere.

#### Scenario: Rendered with discount
- **WHEN** `SPRING10` is applied to a cart with subtotal 65.48
- **THEN** the rendered invoice contains `Discount (SPRING10): -6.55` after `Subtotal: 65.48`

#### Scenario: Rendered without discount
- **WHEN** no code is applied
- **THEN** the rendered invoice contains no `Discount` line

### Requirement: CSV export has a discount column
The CSV export SHALL have a `discount` column appended after the existing `tax` column, with one value per invoice line formatted as decimal currency. Existing columns SHALL keep their positions.

#### Scenario: Export header and row
- **WHEN** a discounted invoice is exported
- **THEN** the header is `sku,quantity,net,tax,discount` and each row's fifth field is that line's discount

### Requirement: CLI applies and removes codes
The CLI SHALL provide `apply <code>` to apply a discount code to the cart file and `remove-code` to remove the cart's code. Refusals SHALL be reported with the error code and exit with a non-zero status, as other commands do.

#### Scenario: Apply from the command line
- **WHEN** the user runs `apply spring10` on a cart file
- **THEN** the cart file is saved with code `SPRING10`

#### Scenario: Refused from the command line
- **WHEN** the user runs `apply NOPE`
- **THEN** the CLI prints `DISCOUNT_UNKNOWN` to stderr, exits non-zero, and leaves the file unchanged

### Requirement: Cart file version 3 stores the code
Saved carts SHALL be written as version 3 with a `discountCode` field (or `null`). Version 1 and version 2 files SHALL still load, with no discount code. Version 3 files SHALL NOT be readable by builds that do not understand them and SHALL fail with `FILE_VERSION` in that case.

#### Scenario: Old version 2 file loads
- **WHEN** a version 2 cart file is loaded
- **THEN** the cart loads with its lines and no discount code

#### Scenario: Version 1 file loads
- **WHEN** a version 1 cart file is loaded
- **THEN** the cart loads with its lines and no discount code
