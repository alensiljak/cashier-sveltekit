# Buy Trade

The guided Buy form (started from the **Buy** button on [Quick Entry](/help/quick-entry)) enters a security purchase without hand-computing the cash leg — the postings are balanced by construction, in the right currencies.

## Inputs

- **Date** — defaults to today.
- **Security account** — all accounts under your configured root investment account, including ones with no current position.
- **Commodity** — derived automatically when the chosen account holds exactly one commodity (e.g. its VTI position); otherwise — first purchase, or several holdings — pick it explicitly from your book's commodity directives.
- **Cash account** — your asset accounts; the purchase is paid from here.
- **Quantity** and **Price per share** — entered via the in-app keypad; the price currency defaults to your book's operating currency.
- **Annotation** — `{cost}` (cost basis, typical for stocks; the default) or `@ price` (no cost basis, typical for currency conversions).
- **Fee** (optional) — an amount plus an expense account; the fee leg is a positive debit in the price currency.

The confirm button stays disabled until everything required is valid (quantity and price above zero, fee zero or greater, accounts and commodity chosen), and a notice appears when the full ledger is not loaded. A read-only **Total** preview shows quantity × price + fee in the price currency.

## What gets generated

Confirming hands a draft to the standard [transaction editor](/help/transaction-editor) as a new, unsaved transaction:

- a shares leg `+quantity COMMODITY` carrying the chosen annotation (`@ price CCY` or `{price CCY}`),
- a fee leg `+fee CCY` when a fee was entered,
- a cash leg in the annotation currency with its **amount left blank**, so the ledger auto-balances it to `-(quantity × price + fee)`.

Review, adjust, and save it like any other entry — changing the quantity, for example, keeps the blank cash leg auto-balancing. The fee currency is always the annotation currency. Account-currency restrictions are only checked against the full ledger, not by the editor's live validation (which filters ledger-context errors), so a cash account that does not allow the annotation currency is caught by full-ledger validation rather than while you type.
