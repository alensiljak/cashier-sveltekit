# Design

## Context

See proposal.md for motivation and `specs/assets-overview/spec.md` for required behavior. The home card system (`HomeCardNames` + switch in `src/routes/+page.svelte` + labels in `home-settings`) is the integration point; `NetWorthCard.svelte` is the pattern to follow (settings load in `onMount`, ledger subscription in `$effect`, BQL via `fullLedgerService.query`, `CashierCardTemplate` wrapper). `DrilldownDonutChart.svelte` (Chart.js doughnut, legend mode) already renders name/amount/percentage rows and a center total, and takes an optional `onslice` callback. The card is NOT added to `appService.getVisibleCards`' default list — `NetWorthCard` is absent from it too; the precedent is that new cards start hidden and users enable them in Home Settings.

## Goals / Non-Goals

**Goals:**

- Add the card with the smallest possible footprint: one new component, one pure helper module, three one-line registrations (enum, switch case, settings label).
- Reuse existing chart, card template, and data-loading patterns; no new dependencies, routes, or settings pages.

**Non-Goals:**

- No slice capping / "Other" folding (the `expenseSlices` MAX_SLICES logic stays expense-specific; legend mode handles any slice count).
- No in-card drill-down, no per-card settings (no period picker — always "as of today").
- No changes to `NetWorthCard`, the balance-sheet report, or `DrilldownDonutChart` itself.

## Decisions

### 1. Query per-account values with the convert-based shape, aggregate in JS

BQL (the `str(convert(...))` shape already proven in `src/lib/portfolioReturns/cashFlows.ts` `marketValueByAccount`):

```
SELECT account, str(convert(value(sum(position)), '<baseCurrency>')) AS value
WHERE account ~ "^Assets" AND date <= <today>
GROUP BY account
```

_Why this shape and not the simpler `value(sum(position), '<base>')`:_ probed against the real engine (demo data), the bare `value(sum(position), '<base>')` cell **zeroes unconvertible holdings** — an unpriced 29 RING position returns `{number: '0', currency: 'EUR'}` — so the spec's unconvertible-holdings warning could never fire and the holding would be silently invisible. The `str(convert(value(sum(position)), '<base>'))` shape instead returns parens-wrapped original-currency strings for unconvertible holdings (e.g. `"(1261.50 AUD)"`) and plain strings for convertible ones (e.g. `"16796.0500 EUR"`, negatives keep their minus sign), making the gap detectable. This was a user-approved design change after the implementer surfaced the zeroing behavior.

`<today>` is the current LOCAL date formatted `YYYY-MM-DD` (from `getFullYear`/`getMonth`/`getDate`), not the UTC date from `toISOString()` — the two can differ near midnight and the card should reflect the user's today.

Each returned row's account is truncated to its first two segments (`Assets:Cash:Bank` → `Assets:Cash`) and values are summed per truncated name in JS, then sorted descending.

_Alternative considered:_ BQL-side grouping by parent account — rejected until rledger's BQL function support is confirmed (see Open Questions).

Edge case: an account with fewer than two segments (e.g. a bare `Assets`) groups under itself.

### 2. Single navigation via a no-op `onslice` and event bubbling

Pass a no-op `onslice` (e.g. `onslice={() => {}}`) to `DrilldownDonutChart` and let the card's own `onclick` (on the `CashierCardTemplate` article) perform the one navigation to `/reports/balance-sheet`.

_Why:_ legend rows render as `disabled` buttons when `onslice` is undefined, and clicks on disabled buttons do not bubble — so `onslice` must be defined to keep rows tappable. But a navigating `onslice` PLUS the article `onclick` fires `goto` twice per tap (legend-button and canvas clicks bubble; `DrilldownDonutChart` has no `stopPropagation`). A no-op `onslice` keeps every tap — body, ring, legend row — bubbling to the article exactly once. Tests must assert exactly one navigation per tap.

### 3. Build `Slice` objects locally in the card

Map each aggregated account to the chart's `Slice` shape: `key` = full truncated account name (e.g. `Assets:Cash`, kept for uniqueness), `label` = second account segment only (e.g. `Cash`), or the full name when the account has no second segment (bare `Assets` → label `Assets`); `value`, `percent` = share of the total, `hasChildren: false`, `isOther: false`. Pass `total` (sum of shown slices) and `currency` (base currency) so the center total renders.

_Why:_ `expenseSlices.ts` is expense-domain code (drill paths, OTHER_KEY); reusing it would import concepts this card deliberately excludes. The `Slice` interface itself is generic enough to construct directly.

### 4. Parse every engine value shape; sum base-currency positions, warn on the rest

With the Decision 1 query shape, value cells arrive as STRINGS from `str(convert(...))`: plain `"16796.0500 EUR"` when converted, parens-wrapped original currency `"(1261.50 AUD)"` when no price path exists (probed against the real engine; negatives keep their minus sign, e.g. `"-1183.33 EUR"`). Parse them like `cashFlows.ts` does with `BeancountParser.getMoneyFromTupleString` (strips parens): the value counts only when the currency token equals the base currency; a parens-wrapped or non-base token means the holding is unconvertible — exclude it and name it in the warning.

Object shapes from the `CellValue` union in `node_modules/@rustledger/wasm/rustledger_wasm.d.ts` — `{number, currency}` amounts, `{units: {number, currency}}` positions, `{positions: [...]}` inventories, the shapes `src/lib/utils/queryValueFormatter.ts` and `src/lib/services/rustledger.ts` already parse — are still handled defensively (other query shapes return them; a parser reading a `commodity` field matches none of them):

- **Single amount** `{number, currency}` or **position** `{units: {...}}`: the value counts only when `currency` equals the base currency; otherwise the holding is excluded and named in the warning.
- **Inventory** `{positions: [...]}`: sum the positions denominated in the base currency toward the slice; name each non-base position in the warning. An empty positions list is a zero balance — no contribution, no warning.

Note the engine-behavior discovery behind Decision 1: the bare `value(sum(position), '<base>')` cell ZEROES unconvertible holdings in this engine version (an unpriced 29 RING returns `{number: '0', currency: 'EUR'}`), while `str(convert(value(sum(position)), '<base>'))` preserves the original currency in parens. The portfolio-returns doc's premise holds for the `convert()` shape, not the bare `value()` cell.

This keeps the spec's holding-level exclusion: a mixed inventory loses only its unconvertible positions, not the whole account. Warning lines name the affected accounts, mirroring the portfolio-returns precedent: omit rather than silently mix or hide, and surface the gap. Open detail for the implementer: probe what the new query shape returns for a mixed-commodity account (EUR cash plus an unpriced security) before finalizing the string parser.

### 5. Only positive values get slices; total is the sum of shown slices

Accounts whose summed value is zero or negative get no slice, and the displayed total is the sum of the shown (positive) slices, so percentages sum to 100. Precedent: `expenseSlices.getSliceView` filters `value > 0` ("Non-positive items ... cannot be drawn and are left out of the level"). A doughnut cannot draw negative arcs, and including negatives in the total would distort every percentage.

### 6. Copy NetWorthCard's loading pattern, with three distinct states

`onMount` reads the base currency from `settings` (`SettingKeys.currency`, default `'EUR'`); a `$effect` subscribes to `fullLedgerService.loaded` and reloads on change. Three distinct states, per the spec:

- **Loading** — spinner until the first data load completes (not a premature 0.00 total).
- **Error** — query failure shows an error line, mirroring NetWorthCard. A result WITH columns is a valid answer even when it carries load errors (e.g. a failed balance assertion; see `rustledger_wasm.d.ts` query result docs) — fail only when there are errors AND no columns. Missing `account`/`value` columns is an "Unexpected query result columns" error (balance-sheet precedent, `src/routes/reports/balance-sheet/+page.svelte`), not a silent 0.00.
- **Nothing to show** — no positions, all values zero, or all excluded: zero total, no slices, no error text. `DrilldownDonutChart` already skips chart creation for empty input. Additionally, when holdings were excluded for missing prices (Decision 4), a warning line names the affected accounts.

_Why not extract the value parser into a shared util:_ keeps this change additive and zero-risk to the existing card; extraction can happen later if a third consumer appears.

## Risks / Trade-offs

- [Many top-level accounts → long legend on a small card] → accepted; legend mode is documented to work at any slice count, and users can hide the card. No capping in this change.
- [Holdings without price data are invisible in the pie] → mitigated by the exclusion warning (Decision 4); the user sees which accounts are missing rather than a silently wrong total.
- [Negative asset balances (overdrafts) are invisible] → accepted per Decision 5; the balance-sheet report remains the place to see them.
- [Duplicated value-parsing logic between two cards] → accepted for minimal change; flagged for future extraction.
- [Spinner shows forever if the ledger never reports loaded] → accepted; ledger-not-loaded is transient and the home toolbar offers "Reload ledger". NetWorthCard's "No data available" alternative considered and rejected to keep the three states distinct.

## Migration Plan

None — purely additive. Rollback is removing the enum entry, switch case, settings label, and the new component and module.

## Open Questions

- Does rledger's BQL support parent-account grouping natively (e.g. a depth/parent function)? If yes, the JS truncation in Decision 1 could be simplified later. Deferrable — does not change specs or task breakdown.
