# Design

## Context

See proposal.md for motivation and the spec deltas for required behavior. Current state that shapes the approach (verified by an independent review against the installed `@rustledger/wasm` 0.25.0):

- Quick-entry's `selectTemplate` (`src/routes/tx/quick-entry/+page.svelte`) clones a past transaction via `SELECT account, number, currency WHERE id = …` and hand-maps rows to `Posting`s — price/cost annotations and posting order are lost, and the last posting's amount is deliberately elided.
- BQL's `entry` column returns only the transaction header (date, flag, payee, narration, tags, links, meta) plus an account-name list — **no postings** — so it cannot rebuild a transaction; `unifiedXacts.ts` uses it only for meta. BQL does expose per-posting `price`, `cost_number`, `cost_currency`, `cost_date`, `lineno`, and `filename` columns, and rows come back in source order.
- The `@@` total-price flag is not recoverable from BQL or `getDirectives()`: `3 VGEB @@ 99 EUR` reads back as price 33 with no total flag. Booking also back-fills cost dates that were never written, so a cloned cost date cannot be trusted.
- Account selection assigns a posting's currency in two places (`XactEditor.svelte` `handleEntitySelection`, `postings/editor/+page.svelte` `onMount`) using `posting.currency ?? defaultCurrency` — an empty-string currency wins over the default. Additionally `loadAccount` does not throw for a missing account (it reports `exists=false`), so `getAccountBalance` returns the default currency and overwrites an existing one.
- `loadInvestmentAccounts` (`accountsService.ts`) only returns accounts with a non-zero value (`HAVING`), includes cash accounts under the root, and throws when the root setting is unset — unsuitable as the Buy form's security-account source.
- The app is a route-per-screen mobile PWA; numeric entry conventionally goes through the read-only field + `AmountKeypad` overlay pattern (see the `xact-editor` spec).

## Goals / Non-Goals

**Goals:**

- Clone past transactions with posting fidelity via dedicated BQL annotation columns, within the documented `@@`/cost-date limitations.
- Add a guided Buy trade form that produces a balanced draft without any hand-computed cash amount, supporting both `@` and `{cost}` annotation styles.
- Make the account-selection currency fallback correct for empty strings and missing accounts in both editor entry points.

**Non-Goals:**

- No Sell template, no lot/cost-basis selection, no tax legs (proposal scope).
- The automated trade flow (broker + commodity → holdings-derived accounts, fee inferred from history) — future work, see Open Questions.
- No change to how the working-set store serializes transactions.
- No new npm dependencies.

## Decisions

### 1. Clone fix: dedicated BQL annotation columns with `ORDER BY lineno`

`selectTemplate` replaces its `SELECT account, number, currency …` fetch with `SELECT account, number, currency, price, cost_number, cost_currency, cost_date, lineno WHERE id = <id> ORDER BY lineno`, and a pure mapping module (extracted from the `.svelte` file for unit testing) builds the `Posting`s: `@` price from the `price` column, cost amount/currency from the `cost_*` columns, cost date **dropped** (see Context), per-posting currency from `currency`. The elision step then blanks the amount of the last _plain_ (un-annotated) posting only — never an annotated one; if every posting is annotated, nothing is elided. `@@` total prices clone as the equivalent per-unit `@` (accepted). When the fetch fails, the clone falls back to the search-result postings with a user-visible warning.

_Rationale:_ the columns are verified to exist and rows arrive in source order, so `ORDER BY lineno` makes ordering deterministic; a pure module keeps the mapping testable without component tests.

_Alternatives considered:_

- BQL `entry` column + `directiveToXact` — rejected: `entry` carries no postings (verified).
- Raw-source read via `filename`/`lineno` + `extractPriceFromSource` to recover exact `@@` and cost dates — rejected for v1: fragile OPFS file locating for acceptable-fidelity gains; revisit if users miss the total flag.

### 2. Buy form as a dedicated route `/tx/buy`

A new route with the app's standard `Toolbar`/`Fab` layout, opened by a "Buy" button on quick-entry next to "Blank transaction" / "Note"; both navigations use `replace: true` so Back after save does not return to the form.

_Rationale:_ matches the app's route-per-screen convention; pickers and the keypad overlay stay full-screen and thumb-friendly. _Alternative:_ a modal inside quick-entry — rejected: nested overlays inside a modal are cramped on mobile.

### 3. Account and commodity sources

Security account choices come from `getAllAccounts` filtered by the configured root-investment-account prefix (all accounts, including zero-position ones; **not** `loadInvestmentAccounts` — see Context). Cash choices are asset accounts, fee choices expense accounts. The commodity symbol is derived from the chosen account's holdings when it holds exactly one non-operating-currency commodity; otherwise an explicit picker populated from the book's commodity directives is shown and required. Pickers render inline in the form, not via the `/accounts` selection round-trip (which targets `$xact` postings by `postingIndex`).

### 4. Cash leg elided; the builder computes no amounts; fee leg is positive

The generated draft stores: shares leg `+qty SECURITY` with either `priceAmount/priceCurrency` (`@`) or `costAmount/costCurrency` (`{}`) per the chosen annotation style (default `{}`), an optional fee leg `+fee CCY` explicit (positive — expenses are debits; a negative fee would under-charge the cash leg and can trip `xactToBeancountText`'s force-to-zero path), and a cash leg with `amount == null` and `currency = CCY`. Beancount auto-balances the cash leg to `-(qty × price + fee)`, so the builder never multiplies. The form shows a read-only total preview (`qty × price + fee`) computed with `Dec` (`#lib/utils/decimal`) for display only. The fee currency is the annotation currency (a stated limit; a cash account that does not allow that currency is NOT surfaced by the editor's live validation — E5002 is filtered as ledger-context — and is only caught by full-ledger validation).

_Rationale:_ the ledger engine stays the single source of truth for balancing — same philosophy as `elideMirroredAmount`.

### 5. Currency fallback: existence-aware, empty-string-aware

In both account-selection sites, the posting currency is set from the account's declared balance currency only when the account exists in the ledger (`loadAccount` reports `exists=false` rather than throwing for missing accounts); otherwise the posting keeps its existing non-empty currency, falling back to the default currency when empty (`||`, not `??`).

### 6. Numeric entry reuses `AmountKeypad`

Quantity, price, and fee fields are read-only displays that open the existing keypad overlay, per the `xact-editor` spec's interaction contract.

## Risks / Trade-offs

- [Spike outcome 2026-12-29 (task 1.1): GO for Decision 1] Verified against the installed `@rustledger/wasm` 0.25.0 via a throwaway test querying `SELECT account, number, currency, price, cost_number, cost_currency, cost_date, lineno WHERE id = <id> ORDER BY lineno`: all columns exist; rows arrive in source order (lineno ascending); `@` price reads back as a `price` object `{number, currency}`; `@@ 99 EUR` on 3 units reads back as per-unit `{number: "33", currency: "EUR"}` with no total flag; a `{}` cost **without** an explicit date comes back with `cost_date` back-filled to the transaction date — confirming cost dates cannot be trusted and are dropped in clones. Also noted for the mapping: `number`, `cost_number` arrive as strings and `price` as an object (or null), not flat columns.
- [`@@` total prices clone as per-unit `@`] → Accepted by the user; semantically equivalent and balances identically. Revisit via raw-source reading only if users miss the flag.
- [Cost dates are dropped in clones] → Mitigation: documented in the spec; the alternative (trusting BQL dates) risks carrying stale back-filled lot dates.
- [Fee currency is always the annotation currency] → Stated limit in the spec; multi-currency fees are out of scope.
- [Cash account may not allow the annotation currency] → Not caught by the editor's live validation (E5002 is filtered as ledger-context); caught only by full-ledger validation. Accepted for v1.
- [Full ledger not loaded] → Spec requirement: notice + disabled confirm; check `fullLedgerService.isLoaded` explicitly (its `query` returns empty rows without an error).
- [First purchase has no holdings to derive the commodity from] → Explicit commodity picker fallback (spec requirement).

## Migration Plan

None — client-side PWA, purely additive routes/handlers. Rollback is a revert of the change; no stored data format changes.

## Open Questions

- **Automated trade flow (future work, user-requested):** pick the broker root account and the commodity; derive the shares and cash accounts from holdings; infer the fee from previous transactions with that broker. Not in this change's scope.
- **Smart annotation default (future work):** default `@` vs `{cost}` per commodity type (currencies vs stocks) instead of a fixed `{cost}` default.
- Should the Buy action also be reachable from the home screen or the securities page, not only quick-entry? (Deferrable; the spec only requires the quick-entry entry point.)
