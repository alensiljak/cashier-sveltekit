# Design

## Context

`classifyXact` (`src/lib/utils/xactShape.ts`) currently returns `full` when any posting carries a cost/price annotation (`hasAnnotation`) or when the postings span more than one currency. `JournalXactRowAdaptive.svelte` delegates `full` rows to `JournalXactRow.svelte`, which is why the multi-currency distribution in the Device Journal renders raw while its single-currency sibling renders compactly.

The compact templates today: the header flow amount for `from-to` rows comes from `XactAugmenter.calculateXactAmount` (an Assets/Liabilities heuristic); `from-to` lines are account-only; split lines show amount + currency only — the amount snippet has no annotation rendering. `JournalXactRow.svelte` already renders annotations via `formatPostingCost` / `formatPostingPrice` (`src/lib/utils/formatter.ts`) in gray monospace (`font-mono text-xs opacity-45`). `classifyXact` has exactly one call site: `JournalXactRowAdaptive.svelte`.

## Goals / Non-Goals

**Goals:**
- Classification depends only on posting amounts and their signs.
- Compact rows never hide a cost/price annotation or an amount.
- Multi-currency/annotated one-to-one rows show both amounts and no header total.

**Non-Goals:**
- Changing `XactAugmenter.calculateXactAmount` or any other view (home card, scheduled transactions, search) — they keep current behavior.
- Currency conversion or netting of displayed amounts.
- New templates beyond the existing simple/split/full set.

## Decisions

### 1. Relax `classifyXact` to structure only

Delete the `hasAnnotation` check and the multi-currency check. `full` remains for: balance assertions, no postings, missing (`null`) amounts, zero/NaN amounts, and multiple sources *and* multiple destinations. Rationale: the compact templates need only a clear source/destination structure; annotations are displayable inline (decision 2). Alternative considered: keep cost annotations forcing `full` — rejected (user chose to include costs).

### 2. Render annotations inline in the compact amount snippet

Reuse `formatPostingCost` / `formatPostingPrice` with the same gray monospace styling as `JournalXactRow`, placed before the amount exactly as the full rendering does. Rationale: no information is hidden and both renderings stay consistent. Alternative considered: hide annotations in compact rows (full detail is one tap away) — rejected; the user wants both amounts and annotations visible in the list.

### 3. Split one-to-one presentation by "cleanliness"

Define a one-to-one row as *clean* when all postings share one currency and none carries a cost/price annotation.
- Clean → unchanged: header flow amount (via `calculateXactAmount`, untouched), account-only lines.
- Not clean → no header flow amount; both lines show their amounts as stored (destination first, source last), reusing the split line rendering. The two visible amounts make the multi-currency nature apparent.

Rationale: per the user's decision, a header would duplicate one leg's value while hiding the other; showing both postings focuses on the values involved. Alternatives considered: header in the receiving account's currency with account-only lines (hides the source amount — rejected); header plus line amounts (duplication — rejected).

### 4. Leave `calculateXactAmount` and all other call sites untouched

For clean one-to-one rows all postings share a currency, so the heuristic's currency choice is moot and its output is unchanged. Other call sites (`JournalCard`, `scheduled-xacts`, `ScheduledXactsCard`) are out of scope. Alternative considered: reworking the heuristic to prefer the receiving leg — rejected as out of scope and unnecessary once non-clean rows carry no header.

### 5. Component changes confined to `JournalXactRowAdaptive.svelte`

Add a derived `isClean` (single currency, no annotations); header flow renders only when `shape === 'from-to' && isClean`; line amounts render when `shape !== 'from-to' || !isClean`; the amount snippet gains optional cost/price output. `JournalXactRow.svelte` and `xactShape.ts`'s `shortenAccountName` are untouched.

## Risks / Trade-offs

- [Side-by-side amounts in different currencies could be misread as a total] → Mitigation: every amount keeps its own currency label; non-clean one-to-one rows carry no header total; full detail remains one tap away.
- [More rows now render compactly, so more rows rely on the compact templates' fidelity] → Mitigation: annotations and amounts render exactly as in the full rendering (same formatters, same styling); unit tests pin the classification and annotation cases.
- [Zero-amount postings still fall back to `full`] → unchanged behavior, now explicit in the spec's fallback list.

## Migration Plan

None — pure rendering change, no storage or sync impact. Rollback is reverting the two deleted checks in `classifyXact` and the snippet changes in `JournalXactRowAdaptive.svelte`.
