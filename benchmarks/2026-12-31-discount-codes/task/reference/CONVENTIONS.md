# Conventions

- Money is an integer number of cents. Every percentage goes through `percentOf` in `src/money.mjs`.
- Functions never change their arguments; they return new objects.
- Errors a caller can cause are `AppError`s, and every code is listed in `ERROR_CODES` in `src/errors.mjs`.
- The CSV export is read by the accounting system by column position: new columns go at the end.
- A saved cart file has a `version`. Files written by older versions must still load.
- Gift cards are a means of payment: nothing that lowers a price ever applies to them.
- README lists every CLI command.
