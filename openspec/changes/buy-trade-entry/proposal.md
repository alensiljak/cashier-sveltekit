# Proposal: buy-trade-entry

## Why

Manually entering a security Buy trade in the transaction editor is error-prone: the cash leg must carry the *price* currency (e.g. EUR), not the security's currency (e.g. VGEB.DE), and nothing in the free-form posting editor enforces that — the live validator then correctly reports "Transaction does not balance". Cloning a past trade from quick entry doesn't fully help either, because the clone silently drops `@`/`{}` price and cost annotations, forcing manual re-entry. A guided Buy template constructs the postings correctly by design, and fixing the clone makes past trades reliable starting points.

## What Changes

- **New: guided Buy trade template**, started from a button on the quick-entry screen next to "Blank transaction" / "Note". The user picks the security (shares) account, the cash account, enters quantity and price per share with its currency (defaulting to the book's operating currency), and optionally a fee. The system generates the transaction draft: shares leg `+qty SECURITY @ price CCY`, cash leg `−(qty × price [+ fee]) CCY` (amount elided for auto-balance), and an optional `Expenses` fee leg — balanced by construction, in the right currencies.
- **Fix: quick-entry clone preserves full posting fidelity.** Cloning a past transaction now carries `@`/`@@` price and `{}` cost annotations (today the BQL fetch only selects `account, number, currency`), preserves the original posting order (adds deterministic `ORDER BY`), and keeps each posting's own currency.
- **Fix: account-selection currency fallback.** When picking an account for a posting whose currency is empty (including empty string, not just null/undefined) or when the account lookup fails, the posting currency falls back to the book's default currency instead of staying blank.
- Out of scope: Sell trades, taxes, multiple fee legs, lot/cost-basis selection — the template produces a plain `@` price annotation only.

## Capabilities

### New Capabilities

- `trade-entry`: guided entry of a security Buy trade from quick entry — inputs (security account, cash account, quantity, price, fee) and the balanced transaction draft the system generates from them.
- `quick-entry-clone`: cloning a past transaction from quick entry as a starting point for a new one, preserving the original's postings in full detail (amounts, currencies, price/cost annotations, order).

### Modified Capabilities

- `xact-editor`: adds a requirement for how account selection assigns a posting's currency — from the account's balance currency, falling back to the book's default currency when the posting's currency is empty or the account cannot be loaded.

## Impact

- `src/routes/tx/quick-entry/+page.svelte` — new "Buy" button; clone fetch query gains price/cost columns and `ORDER BY`.
- New Buy trade form component/route (e.g. `src/routes/tx/buy/` or a quick-entry dialog) plus a builder that turns trade inputs into an `Xact` draft (`src/lib/utils/` or `src/lib/tradeEntry/`).
- `src/lib/components/XactEditor.svelte` and `src/routes/postings/editor/+page.svelte` — currency fallback (`??` → empty-string-aware) in account selection.
- `src/lib/services/accountsService.ts` / `appService.ts` — reused for account lists and the default/operating currency; no new dependencies expected.
- Specs: new `trade-entry` and `quick-entry-clone` capabilities; delta to `xact-editor`.
