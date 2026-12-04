# Expense Trend Report

Expense Trend shows how your spending evolves month by month as a stacked bar chart. Each bar is a calendar month and each colored segment is an expense category.

## Categories

A category is the first two segments of an Expense account, so `Expenses:Food:Groceries` and `Expenses:Food:Restaurants` both count towards `Expenses:Food`. The six categories with the largest total over the selected range get their own segment. Everything else is combined into **Other**. Amounts are converted to your base currency.

## Time range

Use the time range chips to choose the period; see [Time ranges](/help/report-expenses). The default is the last 12 months. The first and last month are clipped to the range if it starts or ends mid-month. The selected period is kept in the address, so going Back restores it.

## Drill-down

- Tap a category segment to open [Transaction Search](/help/tx-search) for that category and month.
- Tap an **Other** segment to open the [Expense Categories](/help/report-expenses) report for that month, since Other is not a single account.
- The receipt icon in the toolbar opens Expense Categories for the whole selected period.

## Filtering

The toolbar menu has **Enable filter** / **Disable filter** and **Edit filter**. When the filter is on, accounts you have hidden are left out of the chart and of the top-six ranking. The filter turns on automatically once at least one account is hidden.

## Related

To follow a single account, or any non-expense account, over time, use [Cash Flow](/help/report-cash-flow).
