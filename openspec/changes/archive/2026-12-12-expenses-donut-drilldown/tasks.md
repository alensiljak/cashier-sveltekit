# Tasks

## 1. Date utilities

- [x] 1.1 Add `startOfWeek`/`endOfWeek` (Monday start), quarter helpers (`startOfQuarter`/`endOfQuarter`), `'quarter'` in `DateUnit`/`add()`, and a unit-generic `isSameUnit` in `src/lib/utils/dates.ts`; verify with unit tests covering year-boundary weeks, quarter boundaries and month-end stepping
- [x] 1.2 Add a unit-generic "periods between" helper for the jump list (day/week/month/quarter/year) and verify with unit tests

## 2. TimeRangeSelector

- [x] 2.1 Replace string preset keys with an exported typed `PERIODS` list and derived `PeriodKey` type; verify existing expense-trend and cash-flow selector tests still pass with unchanged chips
- [x] 2.2 Add Day, Week and Quarter periods and a `presets` prop (default = current chips); generalize `unit`, step, "at newest" and jump list; verify with component tests for stepping, clamping at today and chip switching keeping the same period
- [x] 2.3 Update the selector's header doc comment and verify it describes the new units and `presets` prop

## 3. Account tree and slice model

- [x] 3.1 Build a pure function that rolls (account, number) rows into a tree and, given a drill path and depth (`2` | `all`), returns the slices for that level; verify with unit tests (default level, all accounts, parent with own postings, shallow hierarchy fallback)
- [x] 3.2 Add the "Other" rule (`MAX_SLICES`, no "Other" when children fit, drillable "Other" with the same rule applied to its members, sized relative to the current level); verify with unit tests including the 98%/2% case

## 4. Donut component

- [x] 4.1 Add legend mode to `ExpensesDonutChart` (color, name, amount, %; tappable rows) and center total with currency; verify with a component test that every slice has a legend row and the total is shown
- [x] 4.2 Add ring-label mode behind a `labels` prop (small slices unlabelled); verify with a component test that the prop switches modes, then compare both on a phone and record the default choice in design.md (legend stays the default; the Labels switch keeps ring mode available — recorded in design.md)

## 5. Expenses page

- [x] 5.1 Wire the tree/slice model, depth switch and breadcrumb into the Expenses page; tapping a slice with children drills, a leaf opens tx-search; verify with a component test
- [x] 5.2 Store the drill path in the URL (pushed history entries; period stays `replaceState`), restore on load and on Back, and keep the period when returning from tx-search; verified by `tests/components/expensesDrilldown.test.ts` and `tests/unit/reportUrlState.test.ts` (URL read/write, push vs replace) plus manual Back navigation
- [x] 5.3 Pass the Day/Week/Month/Quarter/Year/Custom + rolling presets to the selector on the Expenses page only; verify expense-trend and cash-flow chips are unchanged

## 6. Wrap-up

- [x] 6.1 Update `/doc/architecture.md` or the relevant doc if the selector or report description changed; verify the doc matches the implementation (updated `doc/help/report-expenses.md`; architecture.md does not describe either)
- [ ] 6.2 Run `npm run verify` (lint, check, unit and e2e) and fix any failures

## Workflow follow-up

- Archive the change once implementation is verified.
