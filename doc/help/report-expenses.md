# Expenses Report

The Expenses report charts all Expense-account activity for a selected time period, as either a bar chart or a donut chart. Use the toggle above the chart to switch between bar and donut.

## Donut chart

The donut groups spending by second-level account (for example `Expenses:Food`), with each slice adding up its sub-accounts. The period total and currency are shown in the middle.

- **Legend** — under the donut, one row per slice with its name, amount and percentage. Tap a row (or the slice itself) to explore it. The **Labels** button puts names around the ring instead; very thin slices are left unlabelled there.
- **Drilling down** — tapping a category with sub-accounts shows those sub-accounts, with a path such as _Expenses › Food_ above the chart (tap a step to go back up). Tapping an account with no sub-accounts opens [Transaction Search](/help/tx-search) filtered to that account and period. The drill position is stored in the page URL (`path`), so reloading or sharing the link restores the same view, and the browser's Back button steps up a level while keeping the selected period.
- **Transactions** — the button under the donut opens [Transaction Search](/help/tx-search) for every account listed at the current level (including those inside **Other**) and the selected period. Drilled into a category, it covers just that category.
- **All accounts** — the **All accounts** button lists individual accounts instead of second-level groups.
- **Other** — when a level has more than eight items, the smallest are combined into one **Other** slice. Tap it to see what is inside. A level with eight or fewer items shows everything, however small.

In the bar chart, tap a bar to jump to [Transaction Search](/help/tx-search) for that account and period.

## Time ranges

This report, [Expense Trend](/help/report-expense-trend) and [Cash Flow](/help/report-cash-flow) share the same time range control. Only this report also offers Day, Week and Quarter.

- **Chips** — Day, Week, Month, Quarter, 3 Mo, 12 Mo, Year and Custom pick the shape of the period. (Expense Trend and Cash Flow offer Month, 3 Mo, 12 Mo, Year and Custom.)
- **Anchor** — the control remembers a specific day (or week, month, quarter or year) that the period is positioned on. The arrows and the jump list move the anchor by one unit of the selected period. You cannot move into the future.
- **Calendar vs rolling** — Day, Week, Month, Quarter and Year are calendar periods (for example 12 Mar 2026, the week Monday to Sunday, March 2026, Q1 2026, or 2026). 3 Mo and 12 Mo are rolling: a trailing window that ends in the anchor month. The arrows slide it by one month, not by its whole length.
- **Switching chips** keeps the anchor, so you stay on the same period. For example, April followed by 3 Mo shows the quarter ending in April.
- **Custom** — enter any start and end date. The arrows do not apply.

## Filtering

The funnel icon in the toolbar toggles the expense filter on and off — when on, accounts you've hidden are excluded from the chart and total. The list icon next to it opens the filter settings page, where you check off which Expense accounts to hide. The filter turns on automatically once you hide at least one account.
