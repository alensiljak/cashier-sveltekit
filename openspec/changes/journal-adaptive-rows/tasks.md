# Tasks

## 1. Classifier and shortening utilities

- [x] 1.1 Create `src/lib/utils/xactShape.ts` with `classifyXact(xact)` implementing the design rules (signs only; null amount, cost/price, multi-currency, zero amount, no postings, or n×n all → `full`). Verify with Vitest unit tests covering: 1:1 payment, 1:1 transfer, 1:n split, n:1 mirror, elided amount, cost annotation, price annotation, two currencies, zero amount, balance assertion, and n×n — each asserting the expected shape.
- [x] 1.2 Add `shortenAccountName(account)` to the same module (strip leftmost segment when it is `Assets`/`Liabilities`/`Equity`/`Income`/`Expenses`). Verify with unit tests: `Expenses:Groceries:Milk` → `Groceries:Milk`; `Assets:Bank:Bank-Name:Cash:EUR` → `Bank:Bank-Name:Cash:EUR`; non-type first segment unchanged; single-segment account unchanged.

## 2. Adaptive row component

- [x] 2.1 Create `src/lib/components/JournalXactRowAdaptive.svelte` that classifies the xact and delegates `full` shapes to the existing `JournalXactRow` with all props passed through. Verify in the dev server (`/journal` with demo data): a fallback xact (e.g. one with a cost annotation) renders identically to before the change.
- [x] 2.2 Implement the From → To template inside the adaptive component: existing header block (date, `!` flag icon, payee · note, device badge), From/To lines with shortened account names, the amount shown once as an absolute value with currency, right-aligned, neutral colour in v1 (colouring deferred), metadata block below when present. Verify in the dev server: a 2-posting payment shows one amount and "From …"/"To …" labels; a transfer between two asset accounts renders the same way.
- [x] 2.3 Implement the split and split-mirror templates: the single side named without an amount, each posting on the multi side listed with its own amount. Verify in the dev server: a 1-source/n-destination xact (e.g. salary-style, via demo data or quick-entry) shows the source line plus destination lines with amounts; the mirror case lists sources with amounts and names the destination.

## 3. Wire into the Device Journal page

- [x] 3.1 In `src/routes/journal/+page.svelte`, swap `JournalXactRow` for `JournalXactRowAdaptive`, passing through `xact`, `badge`, `badgeTitle`, and `onclick` unchanged. Verify in the dev server: `/journal` renders, tapping a compact row still opens `/xact-actions`, and the device-origin badge still appears on foreign records.
- [x] 3.2 Spot-check one other consumer of `JournalXactRow` (e.g. `/search` or `/tx/detail`) and confirm rows render exactly as before.

## 4. Integration verification

- [x] 4.1 Run the new unit tests plus a targeted run of related existing tests (`npx vitest run` on the util and component test files) and confirm they pass.
- [x] 4.2 Visual pass over `/journal` with demo data covering each shape — simple payment, transfer, split, investment (cost annotation), multi-currency, and an elided-amount xact — confirming each renders the expected template and the fallback cases are unchanged.

## 5. Layout revision

- [x] 5.1 Revise `src/lib/components/JournalXactRowAdaptive.svelte` to the final layout in design.md §5 — simple row: amount in the header plus a single `Source --> Destination` line without labels; splits and mirrors: To accounts on top, From accounts at the bottom, no markers, the lone side without an amount, no header total; multi-from multi-to stays on the full-detail fallback — and verify each shape visually in a separate agent-browser session with the demo data (which now seeds all shapes on an empty working set).
- [x] 5.2 Re-run the targeted unit tests (`tests/unit/xactShape.test.ts`, `tests/unit/demoDataService.test.ts`), confirm they pass, tick both tasks and report evidence.
- [x] 5.3 Colour the account names in the compact templates by account type using the existing `getAccountColour` (Accounts-list scheme; header amount stays neutral) and verify visually in the same session.
- [x] 5.4 Replace the one-line `Source --> Destination` simple row with the two-line layout (destination first, source last, no amounts on the lines, amount in the header) after phone-width testing showed account names do not fit on one line; verify visually at phone and desktop widths.
- [x] 5.5 Show signed, sign-coloured amounts on every split/mirror line (no blank amount rows) and restyle the simple-row header amount home-card style (signed, flow-coloured via `calculateXactAmount` + `getXactAmountColour`); verify visually.
- [x] 5.6 Give the journal list enough bottom padding (`pb-28`) to clear the floating action button so the last row is never covered on phone screens; verify visually at phone width.
- [x] 5.7 Render elided (missing) posting amounts as account-name-only in the shared full row (no amount, no currency — as in the beancount source); verify visually.
- [x] 5.8 Update the demo-book and transaction-entry test assertions for the new demo data and row rendering (query amounts are strings; shortened display names; signed header amount); full unit + component suites green.

## Workflow follow-up

- The user runs `npm run verify` (lint, check, unit, e2e) before archiving.
- Archive the change after implementation is reviewed (openspec-archive-change).
