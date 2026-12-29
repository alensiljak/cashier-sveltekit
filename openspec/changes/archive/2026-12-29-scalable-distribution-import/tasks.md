# Tasks

## 1. Shared building blocks (all providers)

- [x] 1.1 Move `fillTemplate` and `accountSymbol` to `src/lib/importers/templates.ts`; update IBKR and N26 to import them from there; verify `tests/unit/ibkrCashTransactions.test.ts`, `tests/unit/ibkrTrades.test.ts` and `tests/unit/importers.test.ts` pass
- [x] 1.2 Move `SymbolMap`/`SymbolEntry` to `src/lib/importers/symbols.ts`; update IBKR imports; verify the ibkr test files pass
- [x] 1.3 Migrate N26's ISIN → symbol resolution to the shared `SymbolMap` (book `symbolIsins` plus `isinToSymbol` config, config wins per ISIN; ISIN-as-symbol fallback kept); verify `tests/unit/importers.test.ts` passes
- [x] 1.4 Create `src/lib/importers/distribution.ts` with the shared distribution decisions (symbol resolution + unknown-ISIN warning, income account selection with interest routing, payee template, `META_ISIN` constant) and migrate N26's distribution branch and IBKR's `distribution()` to use them; verify `tests/unit/importers.test.ts` and `tests/unit/ibkrCashTransactions.test.ts` pass

## 2. Scalable details typing

- [x] 2.1 Add a `ScTransactionDetails` interface to `src/lib/importers/scalable/api.ts` mirroring the observed payload, type `getTransactionDetails` with it, and verify `npm run check` passes
- [x] 2.2 Update `src/routes/importers/scalable/+page.svelte` to read details through the typed shape (readable summary instead of the raw JSON dump) and verify the page still renders the expanded row

## 3. Shared recorded-match helper

- [x] 3.1 Add meta-keyed recorded-transaction lookups to `src/lib/importers/existing.ts` (exact match by metadata key; fallback: same `isin` metadata, same amount+currency on an account, date within a window), BQL via `fullLedgerService`; verify unit tests in `tests/unit/existingMatch.test.ts` (mocking the ledger service)

## 4. Scalable configuration

- [x] 4.1 Add `cashAccount`, `distributionAccount`, `interestAccount`, `distributionPayee` and `symbols` overrides to `ScalableConfig` (`src/lib/importers/scalable/config.ts`) with Scalable-flavored defaults, keeping `portfolioId` optional so existing configs keep working; verify `npm run check` passes
- [x] 4.2 Extend `ScalableConfigForm.svelte` to edit the new account templates and verify the form saves and reloads them via the settings round-trip

## 5. Scalable mapping and match

- [x] 5.1 Create `src/lib/importers/scalable/records.ts` on the shared distribution core: the pure inclusion predicate (`isImportableDistribution`) and the mapping function (details → `Xact` + warnings, `meta['scalable-id']`, warning when `taxDetails` is non-null); verify unit tests in `tests/unit/scalableRecords.test.ts` cover the observed distribution payload, unknown ISIN, interest routing, non-null tax details, and each exclusion case
- [x] 5.2 Create `src/lib/importers/scalable/match.ts` on the shared recorded-match helper (exact `scalable-id` first, isin/amount/date fallback); verify unit tests in `tests/unit/scalableMatch.test.ts` cover exact hit, fallback hit, same-ISIN-different-amount miss, and no-candidate miss

## 6. Per-row actions in the data view

- [ ] 6.1 Add Match and Create actions to importable rows in `src/routes/importers/scalable/+page.svelte`: Match runs the match module and marks the row (with tap-through to the full recorded transaction via `loadFullXact`), matched rows hide Create; verify against the live view with the December distributions
- [ ] 6.2 Wire Create to map the row's details, stage the result (`xact.set(...)`, `xactId.set(undefined)`) and `goto('/tx')`; verify with a real distribution that the editor opens pre-filled and that confirming saves BOTH postings (the editor elides mirrored amounts on mount — confirm the save round-trip keeps cash and income postings), and that leaving without confirming writes nothing

## 7. Documentation

- [x] 7.1 Update `doc/help/importers.md` with the Scalable distribution import flow (Match/Create, account templates, metadata written) and the project doc `doc/projects/2026-11-25_scalable-capital-importer.md` status; verify the docs match the shipped behavior

## 8. Review fixes (Sonnet review: 0 blockers, 1 major, 7 minors)

- [x] 8.1 One-to-one matching: fallback skips candidates stamped with a different provider id and ids other rows claimed (`existing.ts`, `match.ts`, page claims); Create re-runs the match as a guard (exact blocks, loose warns); verify new tests in `tests/unit/existingMatch.test.ts` and `tests/unit/scalableMatch.test.ts` pass
- [x] 8.2 Ambiguous dual-listed ISIN booked under the first candidate, flagged `!` with a distinct warning (`records.ts` on `SymbolMap.candidates`); verify `tests/unit/scalableRecords.test.ts` passes
- [x] 8.3 Book-context failure: view no longer blocks on it, actions show a disabled note, Refresh retries; verify `npm run check` passes
- [x] 8.4 Record validation: no ISIN/currency or unreadable amount skips with a warning; `Dec.parse` guarded; verify `tests/unit/scalableRecords.test.ts` passes
- [x] 8.5 Config form: local drafts so clearing and retyping does not snap back; verify `npm run check` passes
- [x] 8.6 Docs and stale comments corrected (help doc dual-listing note and wording, project doc status, design/proposal impact, distribution.ts comment); verify the docs match the shipped behavior
- [x] 8.7 Spec delta updated for the guard, one-to-one exclusions, and record validation; verify `openspec validate scalable-distribution-import` passes
