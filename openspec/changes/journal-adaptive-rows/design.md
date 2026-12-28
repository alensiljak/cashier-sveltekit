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
Simple (1 From, 1 To)               Split (1 From, n To)
---------------------               ---------------------
2026-12-28  Payee · note  -4.50 USD  2026-12-28  Payee · note
  Groceries:Milk                      Groceries      27.80 EUR  (green)
  Bank:Checking                       Transport      14.50 EUR  (green)
                                      Bank:Checking  -42.30 EUR  (red)

Mirror (n From, 1 To)
---------------------
2026-12-28  Payee · note
  Savings      70.00 EUR  (green)
  Wallet      -50.00 EUR  (red)
  Checking    -20.00 EUR  (red)
```

- One rule for all compact rows: destination (To) accounts on top, source (From) accounts at the bottom, no labels or arrows.
- Split and mirror rows: every line shows its amount, signed as stored and coloured by sign (`getAmountColour`: red negative, green positive), exactly as the full rendering shows each posting. No blank amount rows — blank rows were found confusing in review.
- Simple rows (1x1): the lines stay account-only; the header carries the flow amount once, home-card style — `XactAugmenter.calculateXactAmount` + `getXactAmountColour` (signed; red money out, green money in, yellow transfers between own accounts). Keeping the amount out of the lines avoids the mirrored -X/+X redundancy. A one-line `Source --> Destination` form was tried and rejected: account names do not fit on one line on phone screens (verified at 390px viewport).
- Amounts use `formatAmount` (line amounts up to 8 decimals, header 2 as on the home card).
- Account names in the compact templates are coloured by account type via the existing `getAccountColour` scheme (the Accounts-list colours, also used in XactDetailHero).
- The journal list's bottom padding (`pb-28`) clears the floating action button so the last row is never covered on phone screens.
- Follow-up from review: the shared full row (`JournalXactRow`) renders elided (missing) posting amounts as account-name-only — no amount, no currency, as in the beancount source; the adaptive wrapper still delegates all fallback shapes to it.
- Metadata block renders below, same markup as today.

## Risks / Trade-offs

- [Classifier misfires on real-world shapes] → Fallback is always the full rendering and tap opens full detail, so a misfire costs clarity, never information. Polished case-by-case after real-world use, per plan.
- [Header/metadata markup duplicated in the new component] → Accepted for revertibility; if drift becomes annoying, extract a shared header snippet in a later change that also touches `JournalXactRow` deliberately.
- [Zero-amount postings fall back to full detail] → Deliberate: direction is ambiguous; rare in practice.

## Migration Plan

No data or storage changes. Rollback = revert the one-line component swap in `src/routes/journal/+page.svelte` and delete the new files. Nothing else references the new code.

## Open Questions

None — the header-amount colour question was resolved in review: home-card style (signed, flow-coloured).
