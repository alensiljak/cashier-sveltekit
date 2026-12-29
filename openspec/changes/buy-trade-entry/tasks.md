# Tasks

## 1. Verify BQL annotation columns (spike for the clone fix)

- [ ] 1.1 Write a throwaway test/script that queries `SELECT account, number, currency, price, cost_number, cost_currency, cost_date, lineno WHERE id = <id> ORDER BY lineno` for (a) a transaction with a `@` price, (b) one with a `@@` total price, (c) one with a `{}` cost annotation (with and without an explicit date), and (d) a 3-posting transaction; confirm the columns exist, rows arrive in source order, and note what `price` returns for `@@`. End with an explicit go/no-go for the design in design.md Decision 1 and record the outcome in design.md Risks.

## 2. Quick-entry clone fidelity fix

- [ ] 2.1 Extract the clone mapping into a pure module (e.g. `src/lib/utils/xactClone.ts`) and rewrite `selectTemplate` in `src/routes/tx/quick-entry/+page.svelte` to use the 1.1 query: map `@` price from `price`, cost amount/currency from `cost_*` (cost date dropped), keep per-posting currencies and `ORDER BY lineno` order, copy payee/note/flag with today's date, elide only the last plain (un-annotated) posting's amount (none when all are annotated), and warn + fall back to search-result postings when the fetch fails. Verify: unit test cloning a past Buy trade yields a draft whose shares leg keeps `@ price CCY`, whose postings are in original order, and whose plain cash leg's amount is blank.
- [ ] 2.2 Add unit tests for clone fidelity: `@` price preserved; `@@` clones as per-unit `@`; cost amount/currency preserved without date; per-posting currencies preserved on a mixed-currency transaction; posting order preserved; elision skips annotated postings (annotated-last and all-annotated cases); fallback warning path. Verify: `npm run test:unit` passes for the new tests.

## 3. Account-selection currency fallback

- [ ] 3.1 In `src/lib/components/XactEditor.svelte` (`handleEntitySelection`) and `src/routes/postings/editor/+page.svelte` (`onMount`), set the posting currency from the account's balance currency only when the account exists in the ledger (handle `loadAccount`'s `exists=false`, which does not throw); otherwise keep an existing non-empty currency and fall back to the default currency when empty (`||`, not `??`). Extract the decision into a pure helper if needed for testing. Verify: unit tests — existing account yields its balance currency; missing account with blank currency yields the default; missing account with an existing currency keeps it; lookup error keeps an existing currency.

## 4. Buy trade draft builder

- [ ] 4.1 Create a pure builder module (e.g. `src/lib/tradeEntry/buildBuyTrade.ts`) that turns form inputs (date, payee/note, security account, commodity symbol, cash account, quantity, price + currency, annotation style `@`|`{`, optional fee + fee account) into an `Xact` draft: shares leg `+qty SECURITY` with `priceAmount/priceCurrency` or `costAmount/costCurrency` per the annotation style, optional fee leg `+fee CCY` (positive), cash leg with blank amount and the annotation currency. Verify: unit tests for the no-fee and with-fee shapes in both annotation styles.
- [ ] 4.2 Add a unit test that each generated draft (a) produces no balance error via `xactToBeancountText` + `validateSource` (not `bookXacts`, which does not validate) and (b) auto-balances the cash leg to `-(qty × price + fee)` in the annotation currency. Verify: `npm run test:unit` passes.

## 5. Buy form route and quick-entry wiring

- [ ] 5.1 Create `src/routes/tx/buy/+page.svelte` with the standard Toolbar/Fab layout: date field, security account picker (all accounts under the root investment account via `getAllAccounts` + prefix filter, including zero-position accounts), commodity determination (derived from the account's single holding, else an explicit picker from the book's commodity directives), cash account picker (asset accounts), quantity/price/price-currency fields (price currency defaulting to `fullLedgerService.getOperatingCurrencies()` with `appService.getDefaultCurrency()` fallback), annotation-style toggle (`@` / `{`, default `{`), optional fee amount + fee account picker (expense accounts), input validation gating the confirm control (qty > 0, price > 0, fee ≥ 0, required fields set), a ledger-not-loaded notice with disabled confirm (`fullLedgerService.isLoaded`), and a read-only total preview using `Dec`. Quantity/price/fee use the read-only field + `AmountKeypad` pattern. Verify: the form renders and pickers list the expected accounts against the demo data (manual check in the dev server).
- [ ] 5.2 Wire confirmation: build the draft via 4.1, `xactStore.set(draft)`, `xactId.set(undefined)`, `goto('/tx', { replace: true })`. Verify: manual run-through — quick-entry → Buy → fill → confirm lands in `/tx` with the generated postings and no balance error in the live validation.
- [ ] 5.3 Add the "Buy" button on `src/routes/tx/quick-entry/+page.svelte` next to "Blank transaction" / "Note", navigating with `goto('/tx/buy', { replace: true })` so Back after save does not return to the form. Verify: manual check that the button appears, opens the form, and that Back after save skips both quick-entry and the form.

## 6. Docs and overall verification

- [ ] 6.1 Document the Buy template and the clone fidelity behavior (including the `@@` and cost-date limitations) in the help docs (`doc/help/`, quick-entry / transaction-editor topics — note `doc/help/quick-entry.md` is already stale and may need refreshing), and add a `HelpButton` topic for `/tx/buy` in `helpContent.ts`. Verify: help pages render the new content.
- [ ] 6.2 Run `npm run format` and `npm run lint` on the touched files and the full unit suite (`npm run test:unit`). Verify: no new lint/format errors, all unit tests pass. (E2E and `npm run verify` are run by the user.)
