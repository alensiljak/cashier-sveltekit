# Design

## Context

- The Expenses report ([+page.svelte](../../../src/routes/reports/expenses/+page.svelte)) runs one BQL query returning a per-account total for the period, and already has a bar/donut toggle, a hidden-accounts filter, and URL-synced period state (`period`, `anchor`, `dateFrom`, `dateTo`) via `writeReportState`.
- `ExpensesDonutChart` is a bare Chart.js doughnut: hue-rotated colors, tooltip only, click goes straight to tx-search.
- `TimeRangeSelector` is shared with expense-trend and cash-flow. It steps by `'month'` or `'year'` only; the unit is hard-wired in `unit`, `isSameUnit` and the jump list (`diffMonths`/`diffYears`). `dates.add()` already supports `'day'`/`'week'`.
- See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Readable on touch devices without hover.
- Explore the account hierarchy without re-querying.
- Period (and drill position) survive navigation and Back.
- Other reports using the selector are unaffected.

**Non-Goals:**

- Category icons (accounts have no icon metadata; revisit as an optional per-account setting).
- YTD chip (the calendar Year chip on the current year already behaves as YTD; `rolling_12` covers a rolling year).
- Changing the bar chart's behavior.

## Decisions

### D1. Client-side account tree; drill-down and depth are derived views

The existing single query stays. Rows are rolled up into a tree keyed by account segments, once per data load. Depth and drill path only select which node's children are shown, so no re-query on drill.
_Alternative:_ re-query with `GROUP BY` per level. Rejected: slower, and the tree is tiny.

### D2. Slice model per level

For the current node, slices are its children (subtotal each). The node's own direct postings (if any) appear as a slice for the node itself. Depth setting: `2` (default) shows level-2 accounts at the top; `all` flattens to individual leaf accounts at the top. Drill path is independent of depth.

### D3. "Other" only when the donut is full

A constant `MAX_SLICES` (initially 8) caps visible slices. If a level has `<= MAX_SLICES` children there is no "Other". If it has more, the largest `MAX_SLICES - 1` are shown and the rest fold into "Other". "Other" is drillable: it shows the folded members unfolded (and, since they number at most the original count minus 7, they are folded again by the same rule if still above the cap). No percentage threshold, so 98%/2% shows two slices.
_Alternative:_ percentage threshold (~3%). Rejected by the user: tiny slices are fine when there is room.

### D4. Drill state in the URL

Add a `path` param (e.g. `?path=Expenses:Food`, `Other` encoded as a reserved sentinel segment) written via the existing `writeReportState`. Drilling pushes history entries (so Back goes up one level); period changes keep using `replaceState`. Period params are untouched by drilling, so Back always restores the selected period.

### D5. Typed period list in TimeRangeSelector

Replace string keys with an exported `const` list (`PERIODS`) whose entries carry key, chip label, shape and unit; derive a `PeriodKey` union type from it. The `presets?: PeriodKey[]` prop selects/orders chips; default equals today's chips, so expense-trend and cash-flow behave identically. URL `?period=` values use the same keys. Expenses passes `day, week, month, quarter, year, custom` plus rolling 3 and 12.

### D6. Generalized unit

Add `'quarter'` to `DateUnit` (step = 3 months). `isSameUnit`, the jump list and "is at newest" check get unit-generic implementations (compare the period start via `startOf(unit)`). Week is calendar, Monday start (`startOfWeek`/`endOfWeek` added to `dates.ts`). The anchor stays an absolute ISO date, so switching chips re-frames the same period.

### D7. Labels: legend first, ring labels optional

A new `DrilldownDonutChart` takes `labels: 'legend' | 'ring'` (a separate component, because the securities page still uses the plain `ExpensesDonutChart` with its label/value props). The legend (HTML list: color dot, name, amount, %) is the baseline and handles taps for drill-down. Ring labels are a Chart.js plugin drawing on the canvas; if collisions on small slices prove unmanageable, fall back to SVG. Both are built so they can be compared on a device before one is chosen as default.
_Alternative:_ SVG donut from the start. Deferred: costs replacing Chart.js for this chart.

### D8. Center total

Drawn by a small Chart.js plugin (or an absolutely positioned element), showing the period total in the default currency. The currency-switch chip from the reference image is out of scope.

## Risks / Trade-offs

- [Shared selector regression in expense-trend/cash-flow] → default `presets` equals current chips; run their tests and check manually.
- [Quarter/week edge cases at year boundaries (ISO weeks spanning years)] → unit tests for `startOfWeek`, quarter helpers and stepping across year boundaries.
- [Ring-label collisions on thin slices] → legend is the baseline; labels may hide below a size threshold.
- [History growth from drill pushes] → acceptable; one entry per drill step.
- [Account hierarchies deeper/shallower than expected, e.g. `Expenses:Food` only] → missing level falls back to the deepest available segment.

## Open Questions

- Exact `MAX_SLICES` value (8 proposed); tune on a phone.
- ~~Whether the label mode default should be legend or ring after the comparison.~~ Resolved 2026-12-12: both modes stay behind the Legend/Labels switch; legend remains the default (ring labels remain available via the Labels button, `?labels=ring`).
