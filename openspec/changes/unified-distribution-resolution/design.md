# Design

## Context

Three importers (N26, Scalable Capital, IBKR) each implement distribution mapping with varying completeness. The shared `distribution.ts` module already provides building blocks (`resolveBookSymbol`, `resolveHeldSymbol`, `incomeAccountTemplate`, `distributionPayee`, `SymbolMap`), but each provider wires them differently. N26 builds a minimal `DistributionEnv` with only `symbols`; Scalable builds a full env with `openPositions`, `accountRoot`, `distributionKinds`; IBKR has its own `CashEnv`. The `ImportContext` type lacks `openPositions`, so file-based importers can't use the holdings heuristic. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Single `resolveDistribution` function that all providers call with their parsed rows
- Layered account resolution: book heuristics, common config defaults, provider-specific overrides (most specific wins)
- Account resolution as a separate module reusable across investment features (distributions now, trade entry next)
- Automatic broker root derivation from cash account template
- Withholding tax account support in the shared config
- `openPositions` available to all importers via `ImportContext`
- Backward-compatible config migration (N26's `isinToSymbol` → `symbols`)

**Non-Goals:**

- Changing what each provider parses (CSV/XML/MCP fetching stays provider-specific)
- Changing duplicate detection logic (stays provider-specific)
- Changing the rules engine (N26-specific, stays)
- Changing IBKR's tax merging logic (stays in `cashTransactions.ts`)
- Adding new importers
- Implementing the automated trade flow itself (owned by a separate change/agent; this change provides only the shared base it will consume)

## Decisions

### 1. Single `resolveDistribution` function in `distribution.ts`

**Decision:** Create one exported function that takes a `DistributionRow`, `DistributionConfig`, `DistributionEnv`, and `warnings` array, and returns a `DistributionResult` with everything the provider needs.

**Rationale:** The mapping pipeline (symbol resolution → unknown/ambiguous distinction → warning generation → flag setting → payee computation → account derivation) is identical across providers. The only differences are what providers do with the result (N26 applies rules on top, IBKR merges tax postings, Scalable stages into editor). A single function eliminates drift.

**Alternatives considered:**

- Keep per-provider wiring but share more helpers → rejected: still allows drift, as demonstrated by current state
- Make providers extend a base class → rejected: TypeScript interfaces + composition is more idiomatic for this codebase

### 2. `DistributionConfig` as a shared base interface

**Decision:** Define `DistributionConfig` in `distribution.ts` with `brokerName`, `cashAccount`, `distributionAccount`, `interestAccount`, `distributionPayee`, `withholdingTaxAccount`, `symbols`. Provider configs (`ScalableConfig`, `IbkrConfig`, `N26Config`) extend it. All account template fields are optional — when undefined, the convention is used.

**Rationale:** All three providers need the same fields for distribution mapping. A shared base ensures consistency and makes the convention-over-configuration approach work uniformly. The `brokerName` field drives convention derivation; account templates are optional overrides.

**Alternatives considered:**

- Keep separate config interfaces and map between them → rejected: adds boilerplate, allows drift

### 3. Account naming convention with config overrides

**Decision:** When a config field is empty/undefined, derive the account from the naming convention:

- Cash: `Assets:Investments:{Broker}:Cash-{currency}`
- Distribution: `Income:Investments:Dividend:{Broker}:{symbol}`
- Interest: `Income:Investments:Interest:{Broker}:{symbol}`
- Withholding tax: `Expenses:Investments:WithholdingTax:{Broker}:{symbol}`

The `{Broker}` segment comes from a `brokerName` field in the config. The broker name is **discovered from the book's existing `Assets:Investments:*` accounts** — the config form scans account names, extracts the broker segment (the leg after `Assets:Investments:`), and offers them as a select dropdown. The user picks which broker this importer maps to. Explicit config values always win over convention-derived ones.

The convention templates now live in the common-defaults layer (decision 9); provider configs override them per importer.

**Rationale:** Most users already have broker accounts in their book (e.g. `Assets:Investments:IB:...`). Discovering the broker name from existing accounts means zero configuration for the common case — the user just confirms the match. No hardcoded lookup table needed; the book itself is the source of truth. Users with non-standard structures can still override any template explicitly.

**Alternatives considered:**

- Hardcoded broker name lookup (`ibkr` → `IB`) → rejected: doesn't work for custom broker names, requires maintenance
- Always require explicit config → rejected: too much boilerplate for the common case
- Fully automatic with no override → rejected: users need escape hatches for non-standard setups

### 4. Config form: auto values as placeholders, explicit values saved

**Decision:** The importer config form shows convention-derived account templates as **placeholder text** in input fields. When the user leaves a field empty, the convention value is used at resolution time but nothing is saved. When the user types an explicit value, that value is saved to the config. The broker name is a select dropdown populated from the book's `Assets:Investments:*` accounts.

**Rationale:** This gives users visibility into what the convention produces (via placeholders) without forcing them to accept or reject it explicitly. The saved config stays minimal — only true overrides are persisted. Users can see the auto-calculated value, decide it's fine, and move on without typing anything.

With layered resolution (decisions 9–10) there are two config screens — common defaults and provider overrides — each showing per-role resolved values with their provenance and a red flag when the resolved account is not open in the book.

**Alternatives considered:**

- Pre-fill inputs with auto values → rejected: user can't tell what's auto vs. explicit; deleting a pre-filled value to "reset" is confusing
- Save auto values to config on form load → rejected: config bloat, stale values when conventions change

### 5. `brokerAccountRoot` moved to `distribution.ts`

**Decision:** Move `brokerAccountRoot` from `scalable/records.ts` to `distribution.ts` as a shared helper. It derives the broker root from any cash account template by dropping the last leg.

**Rationale:** The holdings heuristic needs `accountRoot` regardless of provider. It's currently Scalable-specific but should be universal. N26's bank account (`Assets:Bank-Accounts:N26`) naturally yields no root (only one `:`), which is correct — the heuristic falls back to lower tiers.

### 6. `ImportContext.openPositions` added

**Decision:** Add `openPositions?: Map<string, string[]>` to `ImportContext` in `types.ts`. `ImportReview.svelte` loads it via the existing `loadOpenPositions()` and passes it through.

**Rationale:** The holdings heuristic requires open positions. Currently only Scalable (API importer with its own page) loads them. File-based importers (N26, IBKR) go through `ImportReview.svelte` which doesn't load positions. Adding it to the shared context makes the heuristic available everywhere.

### 7. N26 config migration: `isinToSymbol` → `symbols`

**Decision:** N26's `isinToSymbol: Record<string, string>` is replaced by `symbols: SymbolEntry[]` (same as Scalable and IBKR). A migration function converts old configs on load.

**Rationale:** `SymbolEntry[]` supports ticker→symbol mapping (`[ticker, bookSymbol, isin]`) which `Record<isin, symbol>` cannot. This is needed for the holdings heuristic and dual-listing resolution. The migration is transparent: old `{"IE00...": "VEMT"}` becomes `[["VEMT", "IE00..."]]`.

**Alternatives considered:**

- Keep `isinToSymbol` and convert internally → rejected: two config formats for the same thing is confusing

### 8. Withholding tax in shared config

**Decision:** Add `withholdingTaxAccount?: string` to `DistributionConfig`. When set, tax amounts are booked as a separate posting. When unset and tax details are present, a warning is shown.

**Rationale:** IBKR already has this; N26 and Scalable don't charge withholding tax automatically (the user handles it separately). Having it in the shared config means any future broker that does charge it automatically can use it without new code.

### 9. Three-layer account resolution in a separate module

**Decision:** Account resolution lives in a new module under `src/lib/` (outside `src/lib/importers/`), reusable across investment features. Given a broker and an account role (cash, security, fees, distribution income, interest, withholding tax, …), resolution walks three layers, most specific wins: (1) book heuristics (holdings under the broker root, account named after the symbol, fee inferred from past transactions), (2) common config defaults (general account templates, own config screen), (3) provider-specific overrides (per-importer config, own config screen). Distribution importers delegate their account derivation to this module; trade entry will consume the same module.

**Rationale:** The Buy form's deferred automated flow needs the same account determination as the distribution importers. Importer-scoped helpers would force `routes/tx` to import importer code and invite drift — the drift this change exists to eliminate. Common defaults capture house-wide conventions (e.g. one cash account template) without repeating them per provider. Role bindings are independent: a role's account may live outside the broker root (N26's cash account is the bank account, an explicit override).

**Alternatives considered:**

- Keep resolution in `distribution.ts` → rejected: importer-scoped, not reusable by trade entry
- Two layers (config + convention) as originally designed → superseded: heuristics and common defaults are both needed (N26's cash account matches neither)
- Entity = root account anywhere in the tree → rejected: broker accounts live under `Assets:Investments:`; the user picks a broker *name* extracted from account names, which is more convenient

### 10. Provenance and existence in resolution results

**Decision:** Resolution returns `{ account, source, exists }` per role — `source` is heuristic | common default | provider override; `exists` says whether the account is open in the book. Config screens show the source per role and flag red any resolved account that is not open; the user replaces it by picking an existing account and saving it explicitly (N26 cash → the bank account).

**Rationale:** A guessed account that does not exist would fail at booking time (E1001 / `missingAccounts`); surfacing it at config time with a visual flag lets the user fix it once, explicitly. Provenance keeps "guessed" vs "explicit" visible so users know what they are accepting.

**Alternatives considered:**

- Silent fallback to convention when heuristics fail → rejected: hides non-existent accounts until import time
- Auto-save guessed values → rejected: config bloat; user can't tell guessed from explicit

## Risks / Trade-offs

- **[Risk] N26 config migration breaks existing saved configs** → Mitigation: migration function runs on config load; old `isinToSymbol` is read and converted to `symbols` transparently. The old field is kept in the interface as deprecated for one release cycle.
- **[Risk] Convention-derived accounts don't match user's existing account structure** → Mitigation: explicit config overrides always win. Users with non-standard structures set their templates explicitly, as they do today.
- **[Risk] `openPositions` loading adds latency to file import review** → Mitigation: `loadOpenPositions()` is already used by Scalable's page and is fast (single BQL query). It's loaded in parallel with other context.
- **[Risk] No `Assets:Investments:*` accounts exist yet (fresh book)** → Mitigation: the broker name select shows a free-text fallback when no accounts are found. The user can type a broker name; convention derivation still works. The importer's default config can suggest a broker name based on the importer ID as a starting point.
- **[Risk] Multiple broker names in the book, user picks wrong one** → Mitigation: the config form shows a preview of the derived account templates as placeholders when a broker is selected, so the user can verify before saving. The importer ID suggests a default selection (e.g. `ibkr` importer pre-selects a broker name containing "IB").
- **[Risk] Users confused by three resolution layers** → Mitigation: config screens show provenance per role (guessed vs explicit) and red-flag non-existent accounts, so the active layer is always visible.
- **[Risk] Common defaults screen becomes a second settings surface** → Mitigation: templates are stored in the same settings table as importer configs (backup/sync rules apply); templates only, no secrets.

## Migration Plan

1. Create the shared account-resolution module under `src/lib/` (outside `src/lib/importers/`): layered resolution (provider overrides → common defaults → heuristics), broker-name extraction, provenance and existence in results, with unit tests
2. Add `resolveDistribution`, shared types, and `brokerAccountRoot` to `distribution.ts`, delegating account derivation to the shared module (no existing code changes)
3. Add `openPositions` to `ImportContext` and load it in `ImportReview.svelte`
4. Migrate Scalable's `mapDistribution` to delegate to `resolveDistribution` (behavior-preserving refactor)
5. Migrate IBKR's `cashTransactions` to use `resolveDistribution` (behavior-preserving refactor + gains holdings heuristic)
6. Migrate N26 to use `resolveDistribution` (gains warnings, holdings heuristic, interest routing; config migration for `isinToSymbol` → `symbols`)
7. Update provider configs to extend `DistributionConfig` with `brokerName` field
8. Update config form UI: broker name select from book accounts, per-role resolved values with provenance and red flags, save-only-explicit pattern; add the common-defaults config screen

Each step is independently deployable. No rollback needed — steps are additive refactors.

## Open Questions

- Exact path/name of the shared module under `src/lib/` (decided at implementation; must stay outside `src/lib/importers/`).
- Where the common-defaults config screen lives (Settings page vs. a dedicated screen); both store templates in the same settings table.
