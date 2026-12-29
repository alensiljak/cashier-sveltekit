# Design

## Context

See proposal.md for motivation and the spec deltas for required behavior. Current state that shapes the approach:

- Quick-entry's `selectTemplate` (`src/routes/tx/quick-entry/+page.svelte`) clones a past transaction via `SELECT account, number, currency WHERE id = …` and hand-maps rows to `Posting`s — price/cost annotations and posting order are lost, and the last posting's amount is deliberately elided.
- The codebase already has a proven full-fidelity path: BQL's `entry` column returns the whole transaction object (used in `src/lib/utils/unifiedXacts.ts` with `metaFromBqlEntry`), and `directiveToXact` (`src/lib/utils/transactionParser.ts`) maps such an object to an `Xact` including price, cost, and meta.
- Account selection assigns a posting's currency in two places (`XactEditor.svelte` `handleEntitySelection`, `postings/editor/+page.svelte` `onMount`) using `posting.currency ?? defaultCurrency` — an empty-string currency wins over the default.
- The app is a route-per-screen mobile PWA; numeric entry conventionally goes through the read-only field + `AmountKeypad` overlay pattern (see the `xact-editor` spec).

## Goals / Non-Goals

**Goals:**
- Clone past transactions with full posting fidelity by reusing the existing directive→Xact mapping instead of hand-rolled row mapping.
- Add a guided Buy trade form that produces a balanced draft without any hand-computed cash amount.
- Make the account-selection currency fallback empty-string-aware in both editor entry points.

**Non-Goals:**
- No Sell template, no lot/cost-basis selection, no tax legs (proposal scope).
- No change to how the working-set store serializes transactions.
- No new npm dependencies.

## Decisions

### 1. Clone fix: fetch the BQL `entry` column and rebuild via `directiveToXact`

`selectTemplate` replaces its `SELECT account, number, currency …` fetch + manual row mapping with `SELECT entry WHERE id = <id>`; the first row's `entry` object goes through `directiveToXact(entry)` (no raw source available via BQL), then the existing "elide the last posting's amount" step runs on top. Posting order comes from the entry object's `postings` array (source order), not from BQL row order, which also resolves the missing-`ORDER BY` issue.

*Rationale:* one authoritative directive→Xact mapping (already handles price, cost, meta) instead of growing a second hand-rolled mapper; no reliance on unknown per-posting BQL price/cost columns.

*Alternatives considered:*
- Add price/cost columns to the BQL select — rejected: rustledger's BQL column inventory for annotations is unverified, and it duplicates parsing logic.
- Read the raw book file text by filename/lineno — rejected: fragile, and full-ledger transactions live in OPFS book files with no stable source locator in the query result.

### 2. Buy form as a dedicated route `/tx/buy`

A new route with the app's standard `Toolbar`/`Fab` layout, opened by a "Buy" button on quick-entry next to "Blank transaction" / "Note".

*Rationale:* matches the app's route-per-screen convention; account pickers and the keypad overlay stay full-screen and thumb-friendly. *Alternative:* a modal inside quick-entry — rejected: nested overlays (picker + keypad) inside a modal are cramped on mobile and break the navigation conventions.

### 3. Inline account pickers inside the form

The security account field lists accounts from `loadInvestmentAccounts` (root investment account setting); the cash and fee account fields list the book's asset/expense accounts. Pickers render inline in the form (tappable list rows), not via the `/accounts` selection round-trip.

*Rationale:* the `selectionMetadata` round-trip targets `$xact` postings by `postingIndex`; the Buy form edits form state, not a staged transaction, so reusing it would need a parallel selection channel. Inline lists keep the whole flow on one screen. *Alternative:* reuse `/accounts` with a new selection type — rejected as more machinery for three fields.

### 4. Cash leg elided; the builder computes no amounts

The generated draft stores: shares leg `+qty SECURITY` with `priceAmount/priceCurrency` (`@`), optional fee leg `-fee CCY` explicit, cash leg with `amount == null` and `currency = price currency`. Beancount auto-balances the cash leg, so the builder never multiplies quantity × price. The form shows a read-only total preview (`qty × price + fee`) computed with the app's exact-decimal helper (`Dec`, `#lib/utils/decimal`) for display only.

*Rationale:* the ledger engine stays the single source of truth for balancing — same philosophy as `elideMirroredAmount`; eliminates the entire class of currency/amount mismatch the screenshot shows. *Alternative:* explicit computed cash amount — rejected: reintroduces rounding/currency mistakes the template exists to prevent.

### 5. Currency fallback: `||` instead of `??`

In both account-selection sites, initialize with `posting.currency || defaultCurrency` so an empty string falls back to the default while an existing non-empty currency is still kept when the account lookup fails.

### 6. Numeric entry reuses `AmountKeypad`

Quantity, price, and fee fields are read-only displays that open the existing keypad overlay, per the `xact-editor` spec's interaction contract.

## Risks / Trade-offs

- [BQL `entry` objects may normalize `@@` total prices to per-unit `@`, or drop the total flag (the WASM `Amount` type has no `total` field)] → Verify with a test transaction during implementation; a per-unit `@` clone is semantically equivalent and still balances, so this is an acceptable fallback. If price is dropped entirely, fall back to the previous column-based clone and log a warning.
- [Entry `postings` array order vs. source order] → Verify with a 3-posting transaction test; if order differs, sort by original line position if the object exposes it, else document the limitation.
- [Full ledger not loaded] → quick-entry already depends on `fullLedgerService`; the Buy form shows a notice and disables confirmation when account lists cannot be loaded.
- [Fee account default] → no smart default in v1; the field starts empty and offers expense accounts.

## Migration Plan

None — client-side PWA, purely additive routes/handlers. Rollback is a revert of the change; no stored data format changes.

## Open Questions

- Should the Buy action also be reachable from the home screen or the securities page, not only quick-entry? (Deferrable; the spec only requires the quick-entry entry point.)
