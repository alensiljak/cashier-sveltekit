# Tasks

## 1. Relax shape classification

- [x] 1.1 In `src/lib/utils/xactShape.ts`, remove the `hasAnnotation` check and the multi-currency check from `classifyXact`, and add a check sending postings with an amount but no currency to `full`; keep `full` for balance assertions, empty postings, missing amounts, zero/NaN amounts, and n:n shapes. Keep and export the `hasAnnotation` helper (unchanged semantics: any cost/price field set, including cost date) for reuse by the journal row component. Verification is the updated test file in 1.2.
- [x] 1.2 Update `tests/unit/xactShape.test.ts`: the cost-annotation, price-annotation, and two-currencies cases now expect their structural shape (`from-to`/`split`) instead of `full`; add cases for a multi-currency one-to-one, an annotated one-to-many, an annotated many-to-one, an amount-without-currency posting (`full`), and unit tests for the exported `hasAnnotation` (including a cost-date-only posting counting as annotated). Verify with `npm run test:unit -- tests/unit/xactShape.test.ts`.

## 2. Compact rendering of annotations and multi-currency rows

- [x] 2.1 In `src/lib/components/JournalXactRowAdaptive.svelte`, add a derived `isClean` (all postings share one currency and none is annotated per the exported `hasAnnotation`); render the header flow amount only when `shape === 'from-to' && isClean`, and render line amounts when `shape !== 'from-to' || !isClean`. Verify with the component tests in 2.3 (narrowly targeted, per AGENTS.md).
- [x] 2.2 In the same component's amount snippet, render `formatPostingCost` / `formatPostingPrice` output (imported from `#lib/utils/formatter`) in gray monospace before the amount, matching `JournalXactRow.svelte` styling, so annotations stay visible in compact rows. Verify with the component tests in 2.3.
- [x] 2.3 Add component tests for `JournalXactRowAdaptive` (none exist yet) covering: a clean single-currency one-to-one (header flow amount, account-only lines — the main regression risk), a multi-currency one-to-one (no header, both lines with amounts), a single-currency annotated one-to-one (e.g. `-10 VTI {170 EUR}` / `+10 VTI {170 EUR}` between two brokers — no header, both lines with the gray cost), a costed buy (`4 BND {71.45 EUR}` + `-285.80 EUR` — expect `4.00 BND` and `{71.45 EUR}` exactly as the formatters render them), a multi-currency split with a `@@`-priced source (annotation inline), and a mirrored many-to-one with mixed currencies. Verify with `npm run test:unit` on the new test file.

## 3. Demo fixtures

- [x] 3.1 In `src/lib/services/demoDataService.ts` (`demoLocalXacts`), update the stale comments ("Buy VTI" is now a compact multi-currency one-to-one row, not a full-detail fallback; the "several currencies" record stays `full` only because it is n:n) and add two records so every newly compact shape appears in the demo journal: a priced multi-currency split (e.g. a distribution with a `@@`-priced source) and an FX payment (multi-currency one-to-one). Per AGENTS.md, extend the fixtures rather than hand-editing OPFS. Verify with `npm run test:unit -- tests/unit/demoDataService.test.ts` after updating it in 3.2.
- [x] 3.2 Update `tests/unit/demoDataService.test.ts` for the added records (the `toHaveLength(9)` count and any shape-set assertion — the set of shapes should be unchanged) and verify it passes.

## 4. Verification

- [x] 4.1 Run the unit tests for the touched files only (`tests/unit/xactShape.test.ts`, the new `JournalXactRowAdaptive` test file, `tests/unit/demoDataService.test.ts`) and confirm they pass; run a narrowly-targeted lint/diagnostics check on the changed files. Per AGENTS.md, do not run the full suite, lint, or type-check — `npm run verify` (incl. e2e) and a manual dev-server check of the Device Journal with the demo data remain with the user.

## Workflow follow-up

- Archive the change after implementation is reviewed and verified.
