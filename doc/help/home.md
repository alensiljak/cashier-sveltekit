# Home

The Home screen is your dashboard — a stack of cards summarizing the state of your ledger, plus quick access to the most common actions.

## Cards

- **Favourites** — quick links to your most-used accounts.
- **Journal** — the most recent transactions across all your books.
- **Scheduled Transactions** — upcoming recurring transactions due soon.
- **Financial Forecast** — a projected balance trend for the accounts you choose to track.
- **Expenses** — top spending categories and a period-over-period total for the current period.
- **Assets** — gross assets grouped by top-level account as a pie chart, valued in your base currency.

Cards can be shown, hidden, and reordered from the toolbar menu (⋮) — see **Home Settings** and **Reorder Cards**.

### Favourites card

Shows the first 5 accounts marked as Favourites. Tap the card to open the full Favourites screen.

### Journal card

Shows the 5 most recent transactions stored on this device — a quick check that your latest entries are recorded. Tap the card to open the full Journal.

### Scheduled Transactions card

Shows the next 5 scheduled transactions, ordered by due date, color-coded:

- green — due in the future
- yellow — due today
- red — overdue

Dates use your Short Date display preference; the amount and payee share one line, with the payee truncated to fit. Tap the card to open the full Scheduled Transactions list.

### Financial Forecast card

Projects the balance trend for a chosen set of accounts over a chosen period, using upcoming Scheduled Transactions. Configure the forecast period (days) and which accounts to include from the cog icon on the card, or via **Home Settings**.

### Expenses card

Shows the top 5 Expense categories for the current period as bars sized by amount, with the overall total shown alongside a trend arrow (red for a rise, green for a drop) and the prior period's total for comparison. Amounts are converted to your base currency. Accounts hidden in the Expenses report filter are excluded here too. Configure the period — current calendar month or a rolling number of days — from the cog icon on the card. Each device keeps its own period. Tap the card to open the full Expenses report.

### Assets card

Shows your gross assets as a pie chart, grouped by top-level account (for example `Cash`, `Investments`). Each slice sums all positions in that account and its sub-accounts, converted to your base currency as of today. Only positive balances get a slice; the total is the sum of the shown slices. Slices are ordered by value, largest first, and the legend lists each slice's name, amount and percentage alongside the total. Holdings that cannot be valued in your base currency (no price path) are excluded from the pie and named in a warning line under the chart. Tap anywhere on the card to open the balance sheet report. The card is hidden by default — enable it in **Home Settings**.

## Quick entry

Tap the **+** button (bottom-right) to record a new transaction.

## Notifications

A **bell** appears in the toolbar of every page when something is pending, and is hidden otherwise. Tap it for the list.

- The **number** on it counts what needs you: failed uploads, checks and syncs; Beancount files to review; devices that wait for your approval; news that [this or another device was removed](/help/devices), and data still to delete; [missing changes](/help/sync); validation errors in your ledger; changed ledger files; scheduled transactions that are due today or overdue; and a long time without a sync.
- A small **up arrow** shows that something waits to be uploaded. The list has **Preview** and **Upload now** for it.
- Changes that wait to be downloaded are listed too, but not counted.
- **A new version of Cashier** is listed with **Reload**, and not counted, so it does not interrupt you.

An entry goes away once it is resolved. News, such as a removed device, stays until you tap **Dismiss**. The list contacts no channel: what a check or sync found is shown from the last one since the app was started.

Whether your ledger files changed is looked for only when you choose **Check files** in the Home toolbar menu. If they did, the list offers **Reload**.
