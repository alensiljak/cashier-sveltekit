# Design

## Context

Three importers (N26, Scalable Capital, IBKR) each implement distribution mapping with varying completeness. The shared `distribution.ts` module already provides building blocks (`resolveBookSymbol`, `resolveHeldSymbol`, `distributionPayee`, `SymbolMap`), but each provider wires them differently. N26 builds a minimal `DistributionEnv` with only `symbols`; Scalable builds a full env with `openPositions`, `accountRoot`, `distributionKinds`; IBKR has its own `CashEnv`. The `ImportContext` type lacks `openPositions`, so file-based importers can't use the holdings heuristic. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Single `resolveDistribution` function that all providers call with their parsed rows
- Layered account resolution: provider overrides, common config defaults, built-in provider defaults, book heuristics (most specific wins)
- Account resolution as a separate module reusable across investment features (distributions now, trade entry next)
- Broker root derivation from the broker name, falling back to the resolved cash account
- Withholding tax account support in the shared config
- `openPositions`, the common defaults, and the open account names available to all import paths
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

**Decision:** Define `DistributionConfig` in `distribution.ts` with `brokerName`, `cashAccount`, `distributionAccount`, `interestAccount`, `distributionPayee`, `withholdingTaxAccount`, `symbols`. Provider configs (`ScalableConfig`, `IbkrConfig`, `N26Config`) extend it. All account template fields are optional — when undefined, the lower resolution layers apply (common defaults, built-in defaults, heuristics; decision 9).

**Rationale:** All three providers need the same fields for distribution mapping. A shared base ensures consistency and makes the layered resolution work uniformly. The `brokerName` field drives `{broker}` filling and the broker root; account templates are optional overrides.

**Alternatives considered:**

- Keep separate config interfaces and map between them → rejected: adds boilerplate, allows drift

### 3. Naming convention as default templates, not a hardcoded derivation

**Decision:** The naming convention survives as _templates_ in the default layers, not as a hardcoded derivation. Example templates (filled with `{broker}`, `{currency}`, `{symbol}`):

- Cash: `Assets:Investments:{broker}:Cash-{currency}`
- Distribution: `Income:Investments:Dividend:{broker}:{symbol}`
- Interest: `Income:Investments:Interest:{broker}:{symbol}`
- Withholding tax: `Expenses:Investments:WithholdingTax:{broker}:{symbol}`

They live in two places: the user-configurable **common defaults** (decision 9) and each provider's **built-in defaults** (the templates an importer ships, e.g. Scalable's `Assets:Investments:Scalable:Cash-{currency}`). Built-in defaults are never written into a saved config. The `{broker}` segment comes from the config's `brokerName` field, which the user picks from names **discovered from the book's existing `Assets:Investments:*` accounts** (the leg after `Assets:Investments:`), with a free-text fallback. Explicit config values always win over every default layer. **Already-saved configs** that contain values seeded from older built-in defaults are left as-is (no migration): they keep working exactly as before. Config forms may show a small indicator when a saved explicit value equals the current built-in default, so the user can see it behaves as if it weren't there.

**Rationale:** Most users already have broker accounts in their book (e.g. `Assets:Investments:IB:...`). Discovering the broker name from existing accounts means zero configuration for the common case — the user just confirms the match. No hardcoded lookup table needed; the book itself is the source of truth. Users with non-standard structures can still override any template explicitly. Keeping the convention as templates (rather than code) lets users reshape it via the common-defaults screen without a release.

### 4. Config form: resolved values as placeholders, explicit values saved

**Decision:** The importer config form shows the resolved account (sample-filled with the book's default currency and a held symbol) as **placeholder text** in input fields, with its provenance. When the user leaves a field empty, the resolved value is used at resolution time but nothing is saved — including built-in defaults, which are never persisted. When the user types an explicit value, that value is saved to the config. The broker name is an input with a datalist populated from the book's `Assets:Investments:*` accounts (free text allowed).

**Rationale:** This gives users visibility into what resolution produces (via placeholders) without forcing them to accept or reject it explicitly. The saved config stays minimal — only true overrides are persisted. Users can see the auto-calculated value, decide it's fine, and move on without typing anything. Built-in defaults must not be saved: persisting them would freeze them as "explicit" and mask the common-default layer.

With layered resolution (decisions 9–10) there are two config screens — common defaults and provider overrides — each showing per-role resolved values with their provenance and a red flag when the resolved account is not open in the book. Existence is checked with the book's default currency and, for `{symbol}` templates, against each symbol held under the broker root (flagged only when no held symbol produces an open account; not flagged when no position information exists).

**Alternatives considered:**

- Pre-fill inputs with auto values → rejected: user can't tell what's auto vs. explicit; deleting a pre-filled value to "reset" is confusing
- Save auto values to config on form load → rejected: config bloat, stale values when conventions change

### 5. Broker root derivation

**Decision:** The broker root is `Assets:Investments:{brokerName}` when the config sets a broker name; otherwise it is derived from the resolved cash account by dropping its last leg, requiring at least three legs. `brokerAccountRoot` moved from `scalable/records.ts` to `distribution.ts` as the shared helper for the fallback path.

**Rationale:** The holdings heuristic needs `accountRoot` regardless of provider, and deriving it from the cash account alone is circular (the cash heuristic itself needs the root). Deriving from `brokerName` first breaks the cycle; the cash-account fallback covers configs without a broker name. The three-leg requirement makes bank accounts yield no root: `Assets:Bank-Accounts:N26` has two colons, so dropping the last leg leaves `Assets:Bank-Accounts` (two legs) — no root, and the heuristic falls back to lower tiers.

### 6. Resolution inputs added to every import path

**Decision:** Add `openPositions?: Map<string, string[]>`, `commonDefaults?: CommonDefaults`, and `accountNames?: string[]` to `ImportContext` in `types.ts` (and the equivalent envs of the API importers). `ImportReview.svelte` loads them via `loadOpenPositions()`, `loadCommonDefaults()`, and `loadOpenAccountNames()` and passes them through; `ibkr.ts`, `n26.ts`, and the Scalable page do the same for their envs.

**Rationale:** The holdings heuristic requires open positions, and the layered resolution requires the common defaults and account names — without them, the lower layers are dead at import time and a guessed account shown in a config screen would be replaced by a placeholder account at import. Supplying the same inputs everywhere makes import-time resolution identical to what the config screens show.

### 7. N26 config migration: `isinToSymbol` → `symbols`

**Decision:** N26's `isinToSymbol: Record<string, string>` is replaced by `symbols: SymbolEntry[]` (same as Scalable and IBKR). A migration function converts old configs on load.

**Rationale:** `SymbolEntry[]` supports ticker→symbol mapping (`[ticker, bookSymbol, isin]`) which `Record<isin, symbol>` cannot. This is needed for the holdings heuristic and dual-listing resolution. The migration is transparent: old `{"IE00...": "VEMT"}` becomes `[["VEMT", "IE00..."]]`.

**Alternatives considered:**

- Keep `isinToSymbol` and convert internally → rejected: two config formats for the same thing is confusing

### 8. Withholding tax in shared config

**Decision:** Add `withholdingTaxAccount?: string` to `DistributionConfig`. When set, tax amounts are booked as a separate posting. When unset and tax details are present, a warning is shown and the transaction is flagged `!` so unbooked tax stays visible in review.

**Rationale:** IBKR already has this; N26 and Scalable don't charge withholding tax automatically (the user handles it separately). Having it in the shared config means any future broker that does charge it automatically can use it without new code.

### 9. Four-layer account resolution in a separate module

**Decision:** Account resolution lives in a new module under `src/lib/` (outside `src/lib/importers/`), reusable across investment features. Given a broker and an account role — cash, security, fees, distribution, interest, withholdingTax, capitalGains, brokerInterest, transfer — resolution walks four layers, most specific wins: (1) provider-specific overrides (per-importer config, own config screen), (2) common config defaults (general account templates, own config screen), (3) built-in provider defaults (the templates an importer ships; never written into a saved config), (4) book heuristics (holdings under the broker root, account named after the symbol, fee inferred from past transactions). Distribution importers delegate their account derivation to this module; trade entry will consume the same module. `{broker}` is filled wherever a template is used, including outside the resolver (deposits, fees, trades, duplicate matching).

**Rationale:** The Buy form's deferred automated flow needs the same account determination as the distribution importers. Importer-scoped helpers would force `routes/tx` to import importer code and invite drift — the drift this change exists to eliminate. Common defaults capture house-wide conventions (e.g. one cash account template) without repeating them per provider; built-in defaults preserve each provider's out-of-the-box behavior below them, so common defaults are never masked. Role bindings are independent: a role's account may live outside the broker root (N26's cash account is the bank account, an explicit override).

**Alternatives considered:**

- Keep resolution in `distribution.ts` → rejected: importer-scoped, not reusable by trade entry
- Two layers (config + convention) as originally designed → superseded: heuristics and common defaults are both needed (N26's cash account matches neither)
- Entity = root account anywhere in the tree → rejected: broker accounts live under `Assets:Investments:`; the user picks a broker _name_ extracted from account names, which is more convenient

### 10. Provenance and existence in resolution results

**Decision:** Resolution returns `{ account, source, exists }` per role — `source` is heuristic | built-in default | common default | provider override; `exists` says whether the account is open in the book. Config screens show the source per role (built-in defaults count as guessed) and flag red any resolved account that is not open; the user replaces it by picking an existing account and saving it explicitly (N26 cash → the bank account). Existence is checked with the book's default currency and, for `{symbol}` templates, against each symbol held under the broker root — flagged only when no held symbol produces an open account, and not flagged when no position information exists.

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
- **[Risk] Users confused by four resolution layers** → Mitigation: config screens show provenance per role (guessed vs explicit, with the layer named) and red-flag non-existent accounts, so the active layer is always visible.
- **[Risk] Common defaults screen becomes a second settings surface** → Mitigation: templates are stored in the same settings table as importer configs (backup/sync rules apply); templates only, no secrets.

## Migration Plan

1. Create the shared account-resolution module under `src/lib/` (outside `src/lib/importers/`): four-layer resolution (provider overrides → common defaults → built-in defaults → heuristics), broker-name extraction, provenance and existence in results, with unit tests
2. Add `resolveDistribution`, shared types, and `brokerAccountRoot` to `distribution.ts`, delegating account derivation to the shared module (no existing code changes)
3. Add `openPositions`, the common defaults, and the open account names to `ImportContext` and every importer env, and load them in `ImportReview.svelte`, `ibkr.ts`, `n26.ts`, and the Scalable page
4. Migrate Scalable's `mapDistribution` to delegate to `resolveDistribution` (built-in defaults move to their own layer below common defaults)
5. Migrate IBKR's `cashTransactions` to use `resolveDistribution` — intentional behavior changes: unknown securities fall back to the ISIN (was the ticker), distributions gain `isin` metadata stamping, unified warning texts; gains the holdings heuristic
6. Migrate N26 to use `resolveDistribution` — intentional behavior changes: ambiguous dual-listed ISINs book the first candidate flagged `!` with a warning (was silent ISIN fallback); config migration for `isinToSymbol` → `symbols` and legacy `dividendAccount`/`dividendPayee` → `distributionAccount`/`distributionPayee` (dropped when equal to the built-in default)
7. Update provider configs to extend `DistributionConfig` with `brokerName` field
8. Update config form UI: broker name input with datalist from book accounts, per-role resolved values with provenance and red flags, save-only-explicit pattern; add the common-defaults config screen

Each step is independently deployable. No rollback needed — steps are additive refactors.

## Open Questions

- Where the common-defaults config screen lives (Settings page vs. a dedicated screen); both store templates in the same settings table. (Implementation is placing it in Settings.)
