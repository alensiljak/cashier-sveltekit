# Tasks

## 1. Asset slice building (pure module)

- [x] 1.1 Create a pure module (e.g. `src/lib/utils/assetSlices.ts`) that turns per-account value rows (`{ account, value }[]`) into chart-ready pie slices plus a total: truncate each account to its first two `:`-separated segments (an account with fewer than two segments groups under itself), sum values per truncated name, sort by value descending, and emit slices with `key` = full top-level account name, `label` = second segment only (e.g. `Cash`), `value`, `percent` of total, `hasChildren: false`, `isOther: false`. Verify: unit tests — `Assets:Cash:Bank` + `Assets:Cash:Wallet` merge into one slice labeled `Cash`; ordering is descending by value; a bare `Assets` account groups under itself; percents sum to 100; empty input yields no slices and total 0 without division errors.

## 2. AssetsCard component

- [x] 2.1 Create `src/lib/components/AssetsCard.svelte` on the `NetWorthCard` pattern: `CashierCardTemplate` with an icon and "Assets" title, card tap navigating to `/reports/balance-sheet`; `onMount` loads the base currency from settings (`SettingKeys.currency`, default `'EUR'`); a `$effect` subscribes to `fullLedgerService.loaded` and loads data; BQL per design Decision 1 (`SELECT account, value(sum(position), '<base>') AS value WHERE account ~ "^Assets" AND date <= <today> GROUP BY account`); local `parseValue` helper copied from `NetWorthCard`; loading spinner and query-error line mirror `NetWorthCard`. Verify: component test with mocked `fullLedgerService.query` and settings renders slices built from sample rows.
- [x] 2.2 Render `DrilldownDonutChart` in legend mode with the slices, total and currency from task 1.1, passing `onslice` that performs the same navigation as the card tap (design Decision 2). Verify: component test — legend rows show the second-segment label, amount and percent; the center shows the total with currency; tapping the card body and tapping a slice both navigate to `/reports/balance-sheet`.
- [x] 2.3 Empty and zero states: no rows, or all values zero, render a zero total with no slices and no error text (design Decision 5). Verify: component tests for empty rows, all-zero rows, and a rejected query (error line shown).

## 3. Home screen registration

- [x] 3.1 Add `ASSETS: 'AssetsCard'` to `HomeCardNames` in `src/lib/enums.ts`. Verify: typecheck on the touched files passes.
- [x] 3.2 Import `AssetsCard` in `src/routes/+page.svelte` and add the `HomeCardNames.ASSETS` case to the card switch. Do NOT add the card to `appService.getVisibleCards`' default list — `NetWorthCard` is absent from it too; the precedent is that new cards start hidden and users enable them in Home Settings. Verify: manual check in the dev server with demo data (Settings → Demo Data → Load demo data) — the card is hidden by default and appears on the home screen after enabling it in Home Settings.
- [x] 3.3 Add the `Assets` label to `cardLabels` in `src/routes/home-settings/+page.svelte`. Verify: manual check — the card is listed with a visibility checkbox, can be reordered, and the order/visibility persists after saving.

## 4. Docs and overall verification

- [x] 4.1 Add an "Assets card" section to `doc/help/home.md`: gross assets grouped by top-level account, slices labeled with the second account segment, valued in the base currency as of today, tap opens the balance sheet report. Verify: the help page renders the new section.
- [x] 4.2 Run `npm run format` and `npm run lint` on the touched files and the full unit suite (`npm test`). Verify: no new lint/format errors, all unit tests pass. (E2E and `npm run verify` are run by the user.)

## 5. Review findings (Sonnet 5.6 review of plan and implementation)

Supersedes parts of the checked tasks 1.1 and 2.1-2.3 where the review changed specified behavior; the spec and design.md are the authority.

- [x] 5.1 Currency-check values and warn on unconvertible holdings (spec: "Unconvertible holdings are excluded with a warning"; design Decision 4): the value parser extracts the currency token and compares it to the base currency; rows not denominated in the base currency (or unparseable, e.g. mixed inventory) are excluded from slices and total, and the affected accounts are named in a warning line under the chart. Verify: tests — a `10 AAPL` row with EUR base is excluded and the warning names its account; an all-unconvertible ledger shows zero total plus warning, no error. REOPENED by code review: the implementation reads a `commodity` field that engine amount objects do not have; see task 6.1. RE-CLOSED by task 6.7: the warning verifiably fires against real engine output (demo-data manual check shows the RING and Cash-AUD warnings).
- [x] 5.2 Positive-only slices and total (spec: "Only positive values get slices"; design Decision 5): `buildAssetSlices` filters summed values <= 0 out of the slices; the total is the sum of shown slices and percents are computed against it. Verify: unit tests — zero and negative accounts get no slice and do not affect the total; percents sum to 100 over shown slices.
- [x] 5.3 Single navigation per tap (spec: "Any tap on the card opens the balance sheet report"; design Decision 2): replace the navigating `onslice` with a no-op so taps bubble to the card's onclick exactly once. Verify: component test asserts `goto` is called exactly once when tapping a legend row, and exactly once when tapping the card body.
- [x] 5.4 Loading state before first load (spec: "Loading, empty and error states are distinct"; design Decision 6): show the spinner until the first data load completes instead of rendering a 0.00 total. Verify: component test — before the ledger-loaded event fires, the spinner is shown and no total is rendered.
- [x] 5.5 Local as-of date (design Decision 1): build the BQL date from the local date (`getFullYear`/`getMonth`/`getDate`) instead of `toISOString()` (UTC). Verify: test with faked system time near a UTC midnight boundary confirms the local date is queried.
- [x] 5.6 Help doc accuracy (follow-up to 4.1): update the Assets card section in `doc/help/home.md` to mention the warning for unconvertible holdings and that only positive balances get slices. Verify: the help page renders the updated text.
- [x] 5.7 Re-run targeted verification: unit/component tests for the touched files, `npm run format` and `npm run lint` on touched files. Verify: all related tests pass, format/lint clean. (E2E and `npm run verify` are run by the user.)

## 6. Code review findings (Sonnet 5.6 review of the implementation)

Reopens task 5.1 (unchecked above): the currency check reads a `commodity` field that engine amount objects do not have, so every object-shaped cell was treated as unvalued. The spec and design.md are the authority.

- [x] 6.1 Fix value parsing for real engine cell shapes (blocker; design Decision 4): the parser must read `currency` (not `commodity`) and handle all `CellValue` shapes from `rustledger_wasm.d.ts` — `{number, currency}`, `{units: {number, currency}}`, `{positions: [...]}` — plus strings, as `queryValueFormatter.ts` and `rustledger.ts` already do. Verify: tests use object-shaped cells as the default fixture (single amount, position, inventory), not only strings; a `{number, currency: 'EUR'}` cell with EUR base contributes its value.
- [x] 6.2 Mixed and empty inventories (spec scenario "Mixed inventory"; design Decision 4): sum the base-currency positions of an inventory toward the slice and warn on each non-base position; an empty positions list is zero with no warning. Verify: tests for a mixed EUR+AAPL inventory (EUR part counted, AAPL named in the warning) and an empty inventory (no slice, no warning).
- [x] 6.3 Query result handling (design Decision 6): treat a result with columns as valid even when it carries errors (fail only on errors with no columns); missing `account`/`value` columns show an "Unexpected query result columns" error instead of a silent 0.00. Verify: tests for errors-with-columns (data renders) and missing columns (error shown).
- [x] 6.4 Test hardening (review minors): pin TZ or stub Date getters so the local-date test catches a UTC regression in any timezone; assert legend percentages; assert the BQL contains the `^Assets` filter and the base-currency conversion; cover Home Settings listing / hidden-by-default where feasible. Verify: new assertions pass, and the local-date test fails when the code reverts to `toISOString` (mutation check).
- [x] 6.5 Help doc: add "hidden by default — enable it in Home Settings" to the Assets card section in `doc/help/home.md`. Verify: the help page renders the note.
- [x] 6.6 Verification pass: targeted tests, `npm run format` and `npm run lint` on touched files; then a manual check of the card against demo data in the dev server (agent-browser against http://localhost:5173/, "Try demo data" or Settings → Demo Data) — real engine output, warning display, tap navigation. Verify: tests pass, format/lint clean, manual check notes recorded. (E2E and `npm run verify` are run by the user.)

- [x] 6.7 Adopt the convert-based query shape so unconvertible holdings are detectable (user decision after the implementer's question; design Decisions 1+4): change the BQL value column to `str(convert(value(sum(position)), '<base>')) AS value` (cashFlows.ts precedent) — the bare `value(sum(position), '<base>')` cell zeroes unconvertible holdings in this engine version, making the spec's warning undeliverable. Extend the string parser to strip parens (`"(1261.50 AUD)"`) per `BeancountParser.getMoneyFromTupleString`; probe what the new shape returns for a mixed-commodity account before finalizing. Verify: tests with parens-wrapped unconvertible strings and plain converted strings; manual demo-data check shows the RING and Cash-AUD warnings while the pie total excludes them. Re-closes task 5.1 once the warning verifiably fires.

## Workflow follow-up

- Archive the change after implementation and review are complete.
