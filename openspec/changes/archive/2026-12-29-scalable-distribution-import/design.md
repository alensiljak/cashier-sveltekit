# Design: Scalable distribution import

## Context

The Scalable importer (`src/lib/importers/scalable/`) is an API-source importer: a read-only live view at `/importers/scalable` fed by `list_portfolio_transactions` (list shape, `ScTransaction` in `api.ts`) and `get_transaction_details` (details shape, currently untyped — the full distribution record with `security.isin`, `cash.transactionType`, `history[].state`, stable `id`). See proposal.md for motivation and the spec delta for required behavior.

Building blocks that already exist and are reused as-is:

- `src/lib/importers/existing.ts` — BQL access to recorded transactions via `fullLedgerService` (WASM ledger covering book files + working set), `loadFullXact` for showing a matched record, `loadSymbolIsins`/`loadIsinSymbols` for ISIN → book symbol resolution, `metaFromBqlEntry` for parsing entry metadata.
- IBKR's `distribution()` (`src/lib/importers/ibkr/cashTransactions.ts`) — the mapping template: payee/account templates with `{symbol}`/`{currency}`, `distribution: interest` routing, `!`-flag + warning on unknown ISIN.
- N26's `xact.meta.isin` — the ISIN metadata convention on recorded distribution transactions.
- `/tx` editor — runs off the staged `xact` store (`src/lib/data/mainStore.ts`); confirming appends to the working set via `getXactStore()`.

## Goals / Non-Goals

- Goals: per-row Match/Create for settled distributions; exact idempotency via a stored Scalable transaction id; mapping pure and unit-testable without the MCP client.
- Non-Goals: batch review flow (the file-text-based `ImportReview` path is untouched); trades, transfers, other cash types; PDF parsing (the corporate-actions document stays a future option); tax booking (German broker, `taxDetails` null — non-null values only warn).

## Decisions

**0. Shared building blocks live in `src/lib/importers/`, used by every provider.**
The distribution-importing providers (N26, IBKR, Scalable) duplicate the same decisions, so this change extracts them and migrates all three (user decision: shared + migrate all):

- `templates.ts` — `fillTemplate` (moved from `ibkr/config.ts`) and `accountSymbol` (moved from `ibkr/symbols.ts`). N26's inline `{symbol}` replacement migrates to `fillTemplate`.
- `symbols.ts` — `SymbolMap` / `SymbolEntry` moved from `ibkr/symbols.ts`. N26 migrates its ISIN resolution to a `SymbolMap` built from the book's `symbolIsins` plus its `isinToSymbol` config (config entries win over book entries for the same ISIN), keeping its config format and its ISIN-as-symbol fallback. Deliberate behavior note: an ambiguous dual listing now resolves to unknown and N26 falls back to the ISIN, where the old last-wins map picked one silently.
- `distribution.ts` — the shared distribution _decisions_: resolve the book symbol (with the unknown-ISIN warning), select the income account (distribution account, or interest account when the commodity carries `distribution: interest`), fill the payee template, and write `meta.isin` (exported as the `META_ISIN` constant so importers and reports cannot drift). N26's distribution branch, IBKR's `distribution()` and Scalable's mapper all call these.
- `existing.ts` gains meta-keyed recorded-transaction lookups — exact match by a metadata key, and the fallback shape (same `isin` metadata, same amount+currency on an account, date within a window) — the ledger-query half of matching, shared by API importers. Scalable's match module uses it.

What deliberately stays provider-local: IBKR's draft/merge/tax-reversal pipeline and its `matchIbkr` strategy (exact-date posting-set equality behind the shared `ImporterDedup` interface — a different strategy shape, not a duplicate of the meta-keyed match), and N26's rules engine. Forcing those through the shared core would be over-abstraction.

**1. Mapping lives in a new pure module `src/lib/importers/scalable/records.ts`.**
`ScTransactionDetails → { xact, warnings }`, mirroring IBKR's `distribution()`. The `Importer.extract` path is not extended: API-source importers never call it, and the review flow is file-text-based. Alternatives considered: funneling through `ImportReview` (rejected — pendingImport stores file text in sessionStorage; per-row UX was chosen); mapping inline in the page (rejected — untestable, page already large).

**2. Details shape gets typed in `api.ts`.**
New `ScTransactionDetails` interface mirroring the observed payload (`transaction.security.isin/name`, `cash.transactionType/amount/taxDetails`, `history[].state`, `id`, `isPending`, `isCancellation`), with optional fields so endpoint changes degrade gracefully — the existing pattern in `api.ts`. The page already fetches and caches details per row on expand; Match/Create reuse that cache, fetching on demand if collapsed.

**3. Two-key match, exact first.**

- Exact: the created transaction stamps `meta['scalable-id'] = <record id>`. Match queries BQL for entries in a date window around the record's date, parses metadata client-side (`metaFromBqlEntry`), and compares ids. BQL meta filtering is not relied on.
- Fallback: recorded transactions with the same `meta.isin`, same amount+currency on the configured cash account, date within 3 days (the bank-dedup window convention).
  Match logic lives in `src/lib/importers/scalable/match.ts` on the meta-keyed lookups added to `existing.ts` (Decision 0) — `findRecordedByMeta` for the exact id match, `findRecordedDistribution` for the fallback, with provider-id and claimed-id exclusions keeping matching one-to-one. `loadFullXact` and the ISIN loaders are reused as they are.

**4. Create stages into `/tx`, nothing writes before confirmation.**
Map → `xact.set(mapped); xactId.set(undefined)` → `goto('/tx')`. The editor's save path appends to the working set. One behavior to verify during implementation: `/tx` elides mirrored amounts on mount (`elideMirroredAmount`) — the mapped transaction's two postings are mirrored, so the implementation must confirm the editor still saves both postings correctly (test with a real save).

**5. Config mirrors IBKR's shape.**
`ScalableConfig` gains `cashAccount`, `distributionAccount`, `interestAccount`, `distributionPayee`, and `symbols` overrides, with Scalable-flavored defaults (e.g. `Assets:Investments:Scalable:Cash-{currency}`, `Income:Investments:Dividend:Scalable:{symbol}`, `{symbol} distribution`). Existing configs holding only `portfolioId` keep working — defaults apply. Edited in `ScalableConfigForm.svelte`; stored in settings `importer.scalable` (synced, no secrets).

**6. Inclusion rule is a pure predicate.**
`isImportableDistribution(details)`: `kind === 'cash'`, `cash.transactionType === 'DISTRIBUTION'`, `!isPending`, `!isCancellation`, and a `SETTLED` entry in `history`. Used by the page to decide which rows get actions; unit-tested against the observed payload shapes.

## Risks / Trade-offs

- [Details payload varies by transaction type or over time] → optional fields everywhere; unknown shapes fail the inclusion predicate and stay view-only rather than erroring.
- [Fallback match false-positives on identical recurring distributions] → exact id match is primary and created transactions always carry it; fallback only catches hand-entered records; the user reviews in the editor before anything is written.
- [Editor elision drops a posting on save] → verified with a real save during implementation; if broken, stage with a flag or post-process on save.
- [Token/session expiry mid-action] → covered by the existing `McpClient` 401 refresh-retry.

## Migration Plan

Additive only. No data migration; existing `importer.scalable` configs gain defaults on load. Rollback = revert the change; transactions already created carry `scalable-id`/`isin` metadata that is harmless if the feature is removed.

## Open Questions

- Whether to also stamp the corporate-actions document id (`documents[0].id`) as metadata so the PDF stays reachable from the journal — deferred, cheap to add later.
- Whether BQL supports meta filtering directly (would simplify the exact match) — implementation verifies; client-side filtering is the fallback either way.
