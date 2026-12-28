# Proposal

## Why

The Device Journal list renders every posting of every transaction in full: mirrored amounts (the same number shown twice with opposite signs) and full hierarchical account paths. Most working-set transactions are simple payments or transfers whose essential information fits on one line, so the list is harder to scan than it needs to be. The full detail remains valuable, but it belongs in the detail view, not in every list row.

## What Changes

- The `/journal` (Device Journal) page classifies each transaction by shape and renders it with the simplest template that fits.
- New **From → To template** for transactions with exactly one source (negative) posting and one destination (positive) posting — payments, transfers, salary. One amount shown once; direction is expressed by the From/To wording; account names are shortened by stripping the leftmost type prefix (`Expenses:Groceries:Milk` → `Groceries:Milk`).
- New **split template** for transactions with one source and multiple destinations (and the mirror case): the source line plus a list of destinations with their individual amounts.
- **Everything else keeps the existing full-detail rendering**: transactions with elided/null amounts, cost or price annotations, multiple currencies, multiple sources *and* multiple destinations, or any shape the classifier is unsure about. No information is ever hidden — tapping a row still opens the full detail.
- The new templates are implemented as **new components alongside `JournalXactRow.svelte`**, which is left untouched and remains the fallback. The change is fully revertible, and the ~10 other views that use `JournalXactRow` are unaffected.

Out of scope for this change: resolving elided amounts via the ledger engine, currency-aware leaf shortening, user-defined account aliases, investment/multi-currency-specific templates, and adopting the new templates in any view other than `/journal`.

## Capabilities

### New Capabilities

- `journal-row-display`: adaptive rendering of transaction rows in the Device Journal list — shape classification from posting signs, the From → To and split templates, account-name shortening, and the full-detail fallback.

### Modified Capabilities

None.

## Impact

- `src/routes/journal/+page.svelte` — selects the row template per transaction.
- New code in `src/lib/components/` and `src/lib/utils/` — row template components, shape classifier, account-name shortening helper.
- `src/lib/components/JournalXactRow.svelte` — unchanged; remains the fallback and the renderer for all other views.
- No API, dependency, storage, or sync changes.
