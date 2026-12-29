# Proposal: buy-trade-entry

## Why

Manually entering a security Buy trade in the transaction editor is error-prone: the cash leg must carry the *price* currency (e.g. EUR), not the security's currency (e.g. VGEB.DE), and nothing in the free-form posting editor enforces that — the live validator then correctly reports "Transaction does not balance". Cloning a past trade from quick entry doesn't fully help either, because the clone silently drops `@`/`{}` price and cost annotations, forcing manual re-entry. A guided Buy template constructs the postings correctly by design, and fixing the clone makes past trades reliable starting points.

## What Changes

- **New: guided Buy trade template**, started from a button on the quick-entry screen next to "Blank transaction" / "Note". The user picks the security (shares) account, the cash account, enters quantity and price per share with its currency (defaulting to the book's operating currency), chooses the annotation style — `@ price` (no cost basis, typically for currency conversions) or `{cost}` (cost basis, typically for stocks, the default) — and optionally a fee. The commodity symbol is derived from the chosen account's holdings when unambiguous, with an explicit commodity picker as fallback. The system generates the transaction draft: shares leg `+qty SECURITY` with the chosen annotation, a `+fee CCY` fee leg when a fee is entered (expenses are positive debits), and a cash leg in the annotation currency whose amount is left blank so the ledger auto-balances it — balanced by construction, in the right currencies. Confirmation is gated on valid input (quantity and price > 0, fee ≥ 0, accounts and commodity chosen) and on the full ledger being loaded.
- **Fix: quick-entry clone preserves posting fidelity.** Cloning a past transaction now carries `@` price and `{}` cost annotations via dedicated BQL columns (today the fetch only selects `account, number, currency`), preserves the original posting order (deterministic `ORDER BY lineno`), and keeps each posting's own currency. Accepted limitations: a `@@` total price clones as the equivalent per-unit `@` price (the total flag is not recoverable from BQL), and cost dates are not cloned (BQL cannot distinguish an explicit date from one back-filled by booking). Only a plain, un-annotated posting has its amount elided for auto-balance — an annotated posting never does.
- **Fix: account-selection currency fallback.** When picking an account for a posting, the currency comes from the account's declared balance currency when the account exists in the ledger; when the account is missing or the lookup fails, the posting keeps its existing non-empty currency and otherwise falls back to the book's default currency (an empty string no longer wins over the default, and a missing account no longer overwrites an existing currency).
- **Future work (out of scope for this change):** an automated trade flow — pick the broker root account and the commodity, with the shares/cash accounts derived from holdings and the fee inferred from previous transactions — plus smart per-commodity annotation defaults.
- Out of scope: Sell trades, taxes, multiple fee legs, lot/cost-basis selection.

## Capabilities

### New Capabilities

- `trade-entry`: guided entry of a security Buy trade from quick entry — inputs (security account, commodity, cash account, quantity, price, annotation style, fee) and the balanced transaction draft the system generates from them.
- `quick-entry-clone`: cloning a past transaction from quick entry as a starting point for a new one, preserving the original's postings in detail (amounts, currencies, price/cost annotations, order) within the documented BQL limitations.

### Modified Capabilities

- `xact-editor`: adds a requirement for how account selection assigns a posting's currency — from the account's declared balance currency when the account exists, otherwise keeping an existing non-empty currency or falling back to the book's default currency.

## Impact

- `src/routes/tx/quick-entry/+page.svelte` — new "Buy" button; clone fetch query gains `price`/`cost_*` columns and `ORDER BY lineno`; clone mapping extracted to a pure, unit-testable module.
- New Buy trade form route `src/routes/tx/buy/` plus a pure builder module (e.g. `src/lib/tradeEntry/buildBuyTrade.ts`) that turns trade inputs into an `Xact` draft.
- `src/lib/components/XactEditor.svelte` and `src/routes/postings/editor/+page.svelte` — currency fallback handles empty strings and missing accounts (`exists=false`, which `loadAccount` reports without throwing).
- `src/lib/services/accountsService.ts` — account lists via `getAllAccounts` with a root-account prefix filter (not `loadInvestmentAccounts`, which only returns non-zero positions and includes cash accounts); `fullLedgerService.getOperatingCurrencies()` for the operating currency; `appService.getDefaultCurrency()` for the user's default-currency setting.
- Specs: new `trade-entry` and `quick-entry-clone` capabilities; delta to `xact-editor`.
