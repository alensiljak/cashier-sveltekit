# Proposal: Assets Pie Card

## Why

The home screen has a Net Worth card (assets minus liabilities over time) but no glanceable view of _what the user owns right now_. A generic assets pie card complements the Net Worth card: Net Worth answers "how am I doing over time", this card answers "what do I own, spread across which accounts".

## What Changes

- Add a new home screen card, `AssetsCard`, showing a donut/pie chart of gross assets grouped by the account level below `Assets`, valued in the user's base currency as of today. Slices are labeled with the second account segment only (for example `Cash`, `Investments`) rather than the full account name.
- Slices are ordered by value, descending. Only positive balances get a slice; the total is the sum of shown slices.
- Holdings that cannot be valued in the base currency (no price path) are excluded from the pie and named in a warning, rather than silently mixed in unconverted.
- The pie is display-only; tapping anywhere on the card navigates to the existing `/reports/balance-sheet` report, exactly once per tap.
- The card participates in the existing home card system: it starts hidden and can be shown/hidden and reordered in Home Settings like every other card.
- Loading, empty and error states are distinct: a spinner while loading, an error line on query failure, and a zero total without error when there is nothing to show.

## Capabilities

### New Capabilities

- `assets-overview`: Glanceable summary of the user's gross assets — a pie of asset values grouped by top-level account, valued in the base currency, shown on the home screen and refreshable from ledger data.

### Modified Capabilities

None. No existing spec's requirements change; the home card system itself (visibility, ordering) is unchanged — the new card simply joins it.

## Impact

- `src/lib/enums.ts` — new `HomeCardNames` entry.
- `src/routes/+page.svelte` — new case in the card switch.
- `src/routes/home-settings/+page.svelte` — new card label.
- New component `src/lib/components/AssetsCard.svelte`, reusing `DrilldownDonutChart.svelte` (legend mode) and the `fullLedgerService.query` BQL pattern from `NetWorthCard.svelte`.
- No new routes, no new dependencies, no settings page (the card has no user-configurable period — it is always "as of now").
