# Cash Flow Report

Cash Flow charts a single account over time, one bar (or point) per time bucket. Pick any Income, Expenses, Assets, Liabilities or Equity account. The account works as a prefix, so choosing a parent account includes all of its child accounts.

Amounts are converted to your base currency. For credit-normal accounts (Income, Liabilities, Equity) the sign is flipped, so more income or more owed shows as a positive value.

## Time range

The report uses the shared time range control; see [Time ranges](/help/report-expenses) for how the chips, anchor and Custom range work.

## Granularity

The **Granularity** chips set the bucket size: Day, Week (starting Monday), Month, Quarter or Year. Until you pick one yourself, the report chooses a sensible size for the selected range (for example months for a 12-month range). Once you pick one, it stays while you change the range. Tap the chosen chip again, or the **Auto** chip that appears, to go back to automatic.

The first and last buckets are clipped to the range, so they can be partial (a Custom range starting mid-month gives a short first bucket).

## Activity vs Balance

The metric toggle changes what each bucket means.

- **Activity** — the net amount posted to the account within the bucket. This is a flow: what you spent, earned, or how much the account changed in that period.
- **Balance** — the account balance at the end of the bucket. This is a stock: it includes everything posted before the range started, not just the visible period.

Use Activity to answer "how much did I spend on groceries each month?" and Balance to answer "how much was in my savings account at the end of each month?"

## Drill-down

In Activity mode, tap a bar to open [Transaction Search](/help/tx-search) filtered to that account and that bucket's dates.

## How it differs from other reports

- [Expense Trend](/help/report-expense-trend) — stacks the top Expense categories per month. Cash Flow shows one account of any type, with a choice of bucket size.
- [Expense Categories](/help/report-expenses) — compares categories for one period. Cash Flow shows one account over many buckets.
- **Income Statement** — compares total income and expenses month by month. Cash Flow looks at one account at a time.
- **Running Balance** — month-end balances of an account over the last 12 months or a calendar year. This is the same idea as Cash Flow's Balance mode, which adds other bucket sizes and the shared time range, and is meant to replace Running Balance. Note that Running Balance does not flip signs.

See [Reports](/help/reports) for a guide to choosing between reports.
