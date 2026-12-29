# Tasks

## 1. Relax shape classification

- [ ] 1.1 In `src/lib/utils/xactShape.ts`, remove the `hasAnnotation` check and the multi-currency check from `classifyXact` (and the now-unused `hasAnnotation` helper); keep `full` for balance assertions, empty postings, missing amounts, zero/NaN amounts, and n:n shapes. Verify `tests/unit/xactShape.test.ts` runs.
- [ ] 1.2 Update `tests/unit/xactShape.test.ts`: the cost-annotation, price-annotation, and two-currencies cases now expect their structural shape (`from-to`/`split`) instead of `full`; add cases for a multi-currency one-to-one, an annotated one-to-many, and an annotated many-to-one. Verify the file passes with `npm run test:unit -- tests/unit/xactShape.test.ts`.

## 2. Compact rendering of annotations and multi-currency rows

- [ ] 2.1 In `src/lib/components/JournalXactRowAdaptive.svelte`, add a derived `isClean` (all postings share one currency and none carries a cost/price annotation); render the header flow amount only when `shape === 'from-to' && isClean`, and render line amounts when `shape !== 'from-to' || !isClean`. Verify with `npm run check` (svelte-check) on the touched file.
- [ ] 2.2 In the same component's amount snippet, render `formatPostingCost` / `formatPostingPrice` output (imported from `#lib/utils/formatter`) in gray monospace before the amount, matching `JournalXactRow.svelte` styling, so annotations stay visible in compact rows. Verify with `npm run check`.
- [ ] 2.3 Add or extend component/unit tests covering: a multi-currency one-to-one row (no header amount, both lines with amounts), a costed buy (`4 BND {71.45 EUR}` + `-285.80 EUR`), and a multi-currency split with a `@@`-priced source (annotation shown inline). Verify the new tests pass with `npm run test:unit` on the touched test files.

## 3. Verification

- [ ] 3.1 Run the full unit suite (`npm run test:unit`) and confirm no regressions; run `npm run lint` and `npm run check` on the changed files. Note: `npm run verify` (incl. e2e) and a manual dev-server check of the Device Journal with a multi-currency distribution remain with the user.

## Workflow follow-up

- Archive the change after implementation is reviewed and verified.
