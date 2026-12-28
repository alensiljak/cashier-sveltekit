# Design

## Context

`/journal` renders each working-set transaction with `JournalXactRow.svelte`, which prints every posting on its own line (full account path + signed amount + optional cost/price) plus a metadata block. The same component is shared by ~10 other views (search, tx detail, payee history, import review, scheduled xacts), so it must not change. `Posting.amount` is optional — quick-entry deliberately leaves the last posting elided — and cost/price live in plain fields (`costAmount`, `priceAmount`, `totalPrice`) on `Posting`. See proposal.md for motivation and the spec delta for required behavior.

## Goals / Non-Goals

**Goals:**
- A single, revertible integration point on the `/journal` page.
- A pure, synchronously testable shape classifier and shortening helper.
- Compact templates that reuse existing formatting utilities (`formatAmount`, flag icon, badge markup patterns).

**Non-Goals:**
- Modifying `JournalXactRow.svelte` or any of its other consumers.
- Resolving elided amounts through the ledger engine (WASM) — null amounts simply fall back.
- Amount colouring semantics for compact rows, account aliases, currency-aware leaf shortening.

## Decisions

### 1. One adaptive wrapper component, not per-view edits

Add `JournalXactRowAdaptive.svelte` in `src/lib/components/`. It classifies the xact and renders one of: the From → To template, the split template (both inline in the new component), or the existing `JournalXactRow` as fallback. The `/journal` page swaps `JournalXactRow` for `JournalXactRowAdaptive` — a one-line change, fully revertible, and no other view is touched.

Alternative considered: editing `JournalXactRow` to take a `variant` prop. Rejected — it modifies a shared component used by ~10 views and makes reverting harder.

### 2. Pure classifier function

`classifyXact(xact)` in a new `src/lib/utils/xactShape.ts`, synchronous and side-effect free:

- balance assertion or no postings → `full`
- any posting with `amount == null` → `full` (elided amounts are not resolved in v1)
- any posting with `costAmount`/`priceAmount` set → `full`
- more than one distinct posting currency → `full`
- any posting with `amount === 0` → `full` (ambiguous direction; uncommon)
- 1 negative + 1 positive → `from-to`
- 1 negative + n positive → `split`
- n negative + 1 positive → `split-mirror`
- anything else → `full`

Direction comes from signs only — no account-type knowledge, so payments, transfers, and salary all classify uniformly.

Alternative considered: resolving amounts via `XactAugmenter.calculateXactAmounts` (the `JournalCard` pattern) so elided postings could classify. Rejected for v1 — async WASM dependency in the list render path; the fallback already preserves all information.

### 3. Shortening helper

`shortenAccountName(account)` in the same util module: split on `:`, drop the first segment if it is one of `Assets`, `Liabilities`, `Equity`, `Income`, `Expenses` and segments remain, rejoin. Otherwise return unchanged. Pure and unit-testable.

### 4. Header markup duplicated, not extracted

The compact templates reproduce the small header block (date, `!` flag icon, payee · note, device badge) and the metadata block inside the new component rather than extracting shared snippets from `JournalXactRow`. Accepted duplication keeps the existing component byte-for-byte untouched; drift risk is noted below.

### 5. Layout of the compact templates

```
From → To (1:1)                    Split (1:n)
-------------------                -------------------
2026-12-28  Payee · note           2026-12-28  Payee · note
  From Bank:Checking                 From Salary
  To Groceries:Milk    4.50 USD     To Bank:Checking   3100.00 USD
                                    To Tax              400.00 USD
```

- From → To: two indented lines (or one line if it fits); the amount appears once, right-aligned, absolute value, on the destination line. Mirror split lists sources with amounts and names the single destination without one.
- Amounts use `formatAmount` and existing colour utilities where they apply unchanged; compact-row colour semantics are deferred (see Open Questions).
- Metadata block renders below, same markup as today.

## Risks / Trade-offs

- [Classifier misfires on real-world shapes] → Fallback is always the full rendering and tap opens full detail, so a misfire costs clarity, never information. Polished case-by-case after real-world use, per plan.
- [Header/metadata markup duplicated in the new component] → Accepted for revertibility; if drift becomes annoying, extract a shared header snippet in a later change that also touches `JournalXactRow` deliberately.
- [Zero-amount postings fall back to full detail] → Deliberate: direction is ambiguous; rare in practice.

## Migration Plan

No data or storage changes. Rollback = revert the one-line component swap in `src/routes/journal/+page.svelte` and delete the new files. Nothing else references the new code.

## Open Questions

- Should the From → To amount carry a colour (e.g. red for money out, green for money in, as the home card does), or stay neutral in v1?
- Exact spacing/alignment of the From/To lines vs. putting them on one line — settle during implementation with a visual check.
