# Tasks

## 1. Classifier and shortening utilities

- [ ] 1.1 Create `src/lib/utils/xactShape.ts` with `classifyXact(xact)` implementing the design rules (signs only; null amount, cost/price, multi-currency, zero amount, no postings, or n×n all → `full`). Verify with Vitest unit tests covering: 1:1 payment, 1:1 transfer, 1:n split, n:1 mirror, elided amount, cost annotation, price annotation, two currencies, zero amount, balance assertion, and n×n — each asserting the expected shape.
- [ ] 1.2 Add `shortenAccountName(account)` to the same module (strip leftmost segment when it is `Assets`/`Liabilities`/`Equity`/`Income`/`Expenses`). Verify with unit tests: `Expenses:Groceries:Milk` → `Groceries:Milk`; `Assets:Bank:Bank-Name:Cash:EUR` → `Bank:Bank-Name:Cash:EUR`; non-type first segment unchanged; single-segment account unchanged.

## 2. Adaptive row component

- [ ] 2.1 Create `src/lib/components/JournalXactRowAdaptive.svelte` that classifies the xact and delegates `full` shapes to the existing `JournalXactRow` with all props passed through. Verify in the dev server (`/journal` with demo data): a fallback xact (e.g. one with a cost annotation) renders identically to before the change.
- [ ] 2.2 Implement the From → To template inside the adaptive component: existing header block (date, `!` flag icon, payee · note, device badge), From/To lines with shortened account names, the amount shown once as an absolute value with currency, right-aligned, neutral colour in v1 (colouring deferred), metadata block below when present. Verify in the dev server: a 2-posting payment shows one amount and "From …"/"To …" labels; a transfer between two asset accounts renders the same way.
- [ ] 2.3 Implement the split and split-mirror templates: the single side named without an amount, each posting on the multi side listed with its own amount. Verify in the dev server: a 1-source/n-destination xact (e.g. salary-style, via demo data or quick-entry) shows the source line plus destination lines with amounts; the mirror case lists sources with amounts and names the destination.

## 3. Wire into the Device Journal page

- [ ] 3.1 In `src/routes/journal/+page.svelte`, swap `JournalXactRow` for `JournalXactRowAdaptive`, passing through `xact`, `badge`, `badgeTitle`, and `onclick` unchanged. Verify in the dev server: `/journal` renders, tapping a compact row still opens `/xact-actions`, and the device-origin badge still appears on foreign records.
- [ ] 3.2 Spot-check one other consumer of `JournalXactRow` (e.g. `/search` or `/tx/detail`) and confirm rows render exactly as before.

## 4. Integration verification

- [ ] 4.1 Run the new unit tests plus a targeted run of related existing tests (`npx vitest run` on the util and component test files) and confirm they pass.
- [ ] 4.2 Visual pass over `/journal` with demo data covering each shape — simple payment, transfer, split, investment (cost annotation), multi-currency, and an elided-amount xact — confirming each renders the expected template and the fallback cases are unchanged.

## Workflow follow-up

- The user runs `npm run verify` (lint, check, unit, e2e) before archiving.
- Archive the change after implementation is reviewed (openspec-archive-change).
