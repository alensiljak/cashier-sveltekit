# Proposal

## Why

The Device Journal's compact row templates refuse any transaction whose postings carry a cost/price annotation or span more than one currency, falling back to the full posting-by-posting rendering. But these transactions are often structurally identical to the compact ones — a distribution booked as `+1.83 EUR` / `+0.69 EUR` / `-2.69 USD @@ 2.52 EUR` is the same one-source-two-destinations shape as its single-currency sibling, and a foreign-currency card payment is the same one-to-one shape as a domestic one. The fallback makes the list harder to scan and hides the fact that the compact templates could show these rows just as well, with both amounts visible.

## What Changes

- **Shape classification becomes purely structural.** `classifyXact` no longer forces the full-detail fallback because of cost/price annotations or multiple currencies. A transaction renders compactly whenever its posting amounts are present and its source/destination structure is clear (one-to-one, one-to-many, many-to-one). The full fallback remains for elided/missing amounts, zero amounts, balance assertions, multiple sources _and_ multiple destinations, and empty postings.
- **Annotations stay visible in compact rows.** A posting's cost (`{…}`) or price (`@`/`@@`) annotation is rendered inline in gray next to its amount, as the full rendering does — no information is hidden by the compact templates.
- **Multi-currency and annotated one-to-one rows render split-style.** A two-posting transaction whose postings differ in currency or carry an annotation shows no header flow amount; instead both lines show their amounts as stored (destination first, source last), so the user sees both values and can tell the transaction is multi-currency. Clean single-currency one-to-one rows keep the existing header flow amount.
- **Split and mirror-split rows** show each posting's amount in its own currency, with any annotation inline in gray — previously these shapes fell back to full whenever currencies mixed or annotations were present.
- **Demo data is extended** so every newly compact shape appears in the Device Journal demo (a priced multi-currency split and an FX payment), and stale "full detail" comments in `demoLocalXacts` are updated.

Out of scope: adopting the compact templates in any view other than the Device Journal list, currency conversion of displayed amounts, and changes to how the home card or scheduled-transaction cards compute their amounts.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `journal-row-display`: row shape classification no longer falls back to full for annotations or multiple currencies; compact rows render cost/price annotations inline; multi-currency/annotated one-to-one rows render split-style without a header amount.

## Impact

- `src/lib/utils/xactShape.ts` — classification rules relaxed; annotation/multi-currency checks removed; `hasAnnotation` kept and exported for reuse.
- `src/lib/components/JournalXactRowAdaptive.svelte` — inline annotation rendering; split-style display for multi-currency/annotated one-to-one rows; header flow only for clean one-to-one rows.
- `src/lib/services/demoDataService.ts` and `tests/unit/demoDataService.test.ts` — demo records and comments updated for the newly compact shapes.
- `tests/unit/xactShape.test.ts` — updated classification expectations; new cases for annotated/multi-currency shapes.
- No API, dependency, storage, or sync changes. `JournalXactRow.svelte` (the full rendering and all other views) is untouched.
