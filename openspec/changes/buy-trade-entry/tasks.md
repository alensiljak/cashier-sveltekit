# Tasks

## 1. Verify BQL `entry` round-trip (spike for the clone fix)

- [ ] 1.1 Write a throwaway test/script that queries `SELECT entry WHERE id = <id>` for (a) a transaction with a `@@` total-price annotation, (b) one with a `{}` cost annotation, and (c) a 3-posting transaction; confirm via `directiveToXact` that price/cost survive and the `postings` array is in source order. Record the outcome in design.md Risks (update the mitigation if the fallback is needed).

## 2. Quick-entry clone fidelity fix

- [ ] 2.1 Rewrite `selectTemplate` in `src/routes/tx/quick-entry/+page.svelte` to fetch `SELECT entry WHERE id = …` and rebuild the draft via `directiveToXact`, keeping the existing "elide the last posting's amount" step and the payee/note/flag/date cloning. Verify: unit test cloning a past Buy trade yields a draft whose shares leg keeps `@ price CCY`, whose postings are in original order, and whose last amount is blank.
- [ ] 2.2 Add unit tests for clone fidelity: price annotation preserved, cost annotation preserved, per-posting currencies preserved on a mixed-currency transaction, posting order preserved, only the last amount elided (2- and 3-posting cases). Verify: `npm run test:unit` passes for the new tests.

## 3. Account-selection currency fallback

- [ ] 3.1 In `src/lib/components/XactEditor.svelte` (`handleEntitySelection`) and `src/routes/postings/editor/+page.svelte` (`onMount`), change the fallback initialization from `posting.currency ?? defaultCurrency` to an empty-string-aware form (`posting.currency || defaultCurrency`). Verify: unit test — account lookup failure with a blank posting currency yields the default currency; with an existing currency it is kept; successful lookup still uses the account's balance currency.

## 4. Buy trade draft builder

- [ ] 4.1 Create a pure builder module (e.g. `src/lib/tradeEntry/buildBuyTrade.ts`) that turns form inputs (date, payee/note, security account, cash account, quantity, price + price currency, optional fee + fee account) into an `Xact` draft: shares leg `+qty SECURITY` with `priceAmount/priceCurrency`, optional fee leg `-fee CCY`, cash leg with blank amount and the price currency. Verify: unit tests for the no-fee and with-fee shapes.
- [ ] 4.2 Add a unit test that the generated draft (a) produces no balance error via the existing validation path (`xactToBeancountText` + `validateSource`/`bookXacts`) and (b) auto-balances the cash leg to `-(qty × price + fee)` in the price currency. Verify: `npm run test:unit` passes.

## 5. Buy form route and quick-entry wiring

- [ ] 5.1 Create `src/routes/tx/buy/+page.svelte` with the standard Toolbar/Fab layout: date field, security account picker (accounts from `loadInvestmentAccounts`), cash account picker (asset accounts), quantity/price/price-currency fields (price currency defaulting to the book's operating currency via `getOperatingCurrencies` with `getDefaultCurrency` fallback), optional fee amount + fee account picker (expense accounts), and a read-only total preview using `Dec`. Quantity/price/fee use the read-only field + `AmountKeypad` pattern. Verify: the form renders and pickers list the expected accounts against the demo data (manual check in the dev server).
- [ ] 5.2 Wire confirmation: build the draft via 4.1, `xactStore.set(draft)`, `xactId.set(undefined)`, `goto('/tx')`; show a notice and disable confirmation when the full ledger is not loaded. Verify: manual run-through — quick-entry → Buy → fill → confirm lands in `/tx` with the generated postings and no balance error in the live validation.
- [ ] 5.3 Add the "Buy" button on `src/routes/tx/quick-entry/+page.svelte` next to "Blank transaction" / "Note", navigating to `/tx/buy` (use `goto('/tx/buy')`; keep the history-replace convention used by the other quick-entry actions where applicable). Verify: manual check that the button appears and opens the form.

## 6. Docs and overall verification

- [ ] 6.1 Document the Buy template and the clone fidelity behavior in the help docs (`doc/help/`, quick-entry / transaction-editor topics). Verify: help pages render the new content.
- [ ] 6.2 Run `npm run format` and `npm run lint` on the touched files and the full unit suite (`npm run test:unit`). Verify: no new lint/format errors, all unit tests pass. (E2E and `npm run verify` are run by the user.)
