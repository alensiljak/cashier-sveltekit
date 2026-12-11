# Proposal

## Why

The Expenses report's donut is hard to read on a phone: slices have no visible names (only a hover tooltip, which touch screens lack), no center total, and tapping a slice jumps straight to tx-search with no way to explore the category hierarchy. The shared period picker also lacks Day, Week and Quarter, which are natural periods for expense review.

## What Changes

- Expenses donut shows names and values without hover: a legend (color dot, name, amount, %) as the baseline, plus an optional floating-labels-around-the-ring mode, selectable via a `labels` prop so both can be compared on a device.
- Donut shows the period total and currency in the center.
- Slices aggregate at account level 2 by default (e.g. `Expenses:Food`), with a depth switch (level 2 | all individual accounts).
- Drill-down with breadcrumb: tapping a slice that has children shows its children; tapping a leaf opens tx-search (previous behavior). The drill path is stored in the URL so Back goes up one level and the selected period is preserved.
- "Other" group: appears only when a level has more children than the maximum number of visible slices; the smallest are folded into "Other", which is itself drillable to reveal its members. No "Other" when everything fits (e.g. 98% + 2% shows two slices).
- `TimeRangeSelector` gains Day, Week (calendar, Monday start) and Quarter (calendar) periods. Periods are defined as a typed, exported list instead of magic strings, and callers opt in via a `presets` prop; expense-trend and cash-flow keep their current chips.

## Capabilities

### New Capabilities

- `expenses-report`: the Expenses report's chart behavior - donut presentation, aggregation depth, drill-down navigation and URL state, "Other" folding, and the periods it offers.

### Modified Capabilities

<!-- None: the project has no existing specs. -->

## Impact

- `src/lib/components/ExpensesDonutChart.svelte` (labels/legend, center total, slice model)
- `src/routes/reports/expenses/+page.svelte` (aggregation, drill path, URL state, presets)
- `src/lib/components/TimeRangeSelector.svelte` (typed period list, `presets` prop, day/week/quarter units, generalized stepping and jump list)
- `src/lib/utils/dates.ts` (`startOfWeek`/`endOfWeek`, quarter helpers, generalized `isSameUnit`)
- `src/lib/utils/reportUrlState.ts` (drill path parameter)
- No new dependencies; Chart.js stays.
