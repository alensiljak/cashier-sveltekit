# Proposal

## Why

Distribution mapping logic is duplicated across three importers (N26, Scalable Capital, IBKR) with inconsistent behavior: N26 silently falls back to raw ISINs with no warnings or holdings heuristic, while Scalable has the full logic (unknown/ambiguous distinction, holdings heuristic, warnings). Each provider wires up the shared `distribution.ts` helpers differently, so fixes and improvements must be made per-provider. This change consolidates all distribution mapping into one shared, configurable module.

The same account-determination problem exists beyond distributions: the Buy form (buy-trade-entry) deferred an automated trade flow — pick the broker and commodity, derive the shares and cash accounts from holdings, infer the fee from previous transactions — as future work. The account-resolution base introduced here is therefore a separate module, reusable across investment features (distributions now, trade entry next).

## What Changes

- New shared `resolveDistribution` function in `src/lib/importers/distribution.ts` that handles the full mapping pipeline: symbol resolution (with holdings heuristic for dual-listed ISINs), unknown/ambiguous distinction, warning generation, flag setting, payee computation, and income/cash account derivation.
- Shared account resolution (new capability `account-resolution`): a separate module outside the importers, reusable across investment features. Given a broker and an account role (cash, security, fees, distribution income, interest, withholding tax, capital gains, broker interest, transfers), the account is resolved through four layers, most specific wins: (1) provider-specific overrides — per-importer config with its own config screen, (2) common config defaults — general account templates with their own config screen, (3) built-in provider defaults — the templates an importer ships, never written into a saved config, (4) book heuristics (holdings under the broker root, account named after the symbol, fee inferred from past transactions). The user picks the broker by name, offered from names extracted from the book's account names (free-text fallback when none exist).
- Resolution provenance and existence: every resolved account carries which layer produced it and whether it is open in the book. A resolved account that does not exist flags red in the config screens; the user picks the correct account and saves it as an explicit override (e.g. N26's cash account is the bank account, manually selected because the derived value does not exist). Only explicit values are saved; guessed values (including built-in defaults) are shown with their provenance.
- Account naming convention (the common-defaults and built-in-defaults layers): broker investment accounts follow `Assets:Investments:{broker}:...` / `Income:Investments:{Type}:{broker}:{symbol}`. The broker root is `Assets:Investments:{broker}` when the broker name is set, otherwise derived from the resolved cash account by dropping its last leg (bank accounts yield no root).
- Withholding tax account support: a `withholdingTaxAccount` template in the shared config for brokers that charge withholding tax automatically on distributions (currently only IBKR uses this; N26 and Scalable do not).
- `ImportContext` gains `openPositions` so all file-based importers (N26, IBKR) receive the holdings heuristic for dual-listed ISIN resolution.
- N26 importer migrated to the shared resolution: adopts `SymbolEntry[]` config (replacing `isinToSymbol: Record<>`), gains warnings, unknown/ambiguous distinction, holdings heuristic, and interest routing.
- IBKR importer migrated to the shared resolution: gains `openPositions`/`accountRoot` for the holdings heuristic, unified warning format.
- Scalable importer refactored to delegate to the shared `resolveDistribution` instead of its own inline mapping logic.

## Capabilities

### New Capabilities

- `account-resolution`: Shared account resolution for investment features — broker-name picking from names extracted from book account names, four resolution layers (provider overrides, common config defaults, built-in provider defaults, book heuristics; most specific wins) with config screens for the former two, and provenance plus red-flag existence checking on resolved accounts.
- `distribution-resolution`: Shared distribution mapping for all importers — symbol resolution with holdings heuristic, account derivation delegating to `account-resolution`, unknown/ambiguous handling with warnings, withholding tax account support.

### Modified Capabilities

- `scalable-importer`: The "Distribution mapping" and "Account templates from configuration" requirements are now delegated to the shared `distribution-resolution` capability. Scalable-specific behavior (importability predicate, duplicate matching, MCP integration) is unchanged.

## Impact

- New shared account-resolution module under `src/lib/` (outside `src/lib/importers/`), consumed by the importers and, later, trade entry: layered resolution (provider overrides / common defaults / built-in defaults / heuristics), broker-name extraction, provenance and existence in results.
- `src/lib/importers/distribution.ts`: new `resolveDistribution` function, `DistributionRow`/`DistributionConfig`/`DistributionResult` types, `brokerAccountRoot` helper (moved from `scalable/records.ts`); account derivation delegates to the shared account-resolution module.
- `src/lib/importers/existing.ts`: broker-name extraction lives in the shared module (new helper, not moved from here); `loadOpenPositions` unchanged.
- `src/lib/importers/types.ts`: `ImportContext` gains `openPositions?: Map<string, string[]>` plus the common defaults and open account names so import-time resolution uses the same layers as the config screens.
- `src/lib/importers/ImportReview.svelte`: loads `openPositions`, the common defaults, and the open account names, and passes them in the context.
- `src/lib/importers/DistributionConfigForm.svelte`: new shared provider-override config form with broker select; per-role rows show the resolved value with its provenance (guessed vs explicit) and flag red any resolved account not open in the book; only explicit user-entered values are saved.
- New common-defaults config screen for the general account templates (e.g. cash account template), same provenance and red-flag display.
- `src/lib/importers/n26.ts`: migrated to shared resolution; config changes from `isinToSymbol` to `symbols: SymbolEntry[]`.
- `src/lib/importers/ibkr/cashTransactions.ts`: migrated to shared resolution; `CashEnv` gains `openPositions`/`accountRoot`.
- `src/lib/importers/ibkr/ibkr.ts`: passes `openPositions`/`accountRoot` to `cashTransactions`.
- `src/lib/importers/ibkr/IbkrConfigForm.svelte`: uses shared `DistributionConfigForm.svelte`.
- `src/lib/importers/scalable/records.ts`: `mapDistribution` delegates to shared `resolveDistribution`; `brokerAccountRoot` moved to `distribution.ts`.
- `src/lib/importers/scalable/config.ts`: `ScalableConfig` extends shared `DistributionConfig` base.
- `src/lib/importers/scalable/ScalableConfigForm.svelte`: uses shared `DistributionConfigForm.svelte`.
- `src/lib/importers/ibkr/config.ts`: `IbkrConfig` extends shared `DistributionConfig` base.
- `src/routes/importers/scalable/+page.svelte`: uses shared `brokerAccountRoot` from `distribution.ts`.
- No new dependencies. No breaking changes to saved configs (N26's `isinToSymbol` is migrated transparently).
