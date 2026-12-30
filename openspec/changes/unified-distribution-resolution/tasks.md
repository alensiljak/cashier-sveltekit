# Tasks

## 1. Shared account-resolution module (new capability)

- [ ] 1.1 Create the shared module under `src/lib/` (outside `src/lib/importers/`) with role-based resolution: given a broker and an account role, walk the layers provider overrides → common defaults → heuristics, most specific wins; results carry `{ account, source, exists }`. Verify with unit tests in `tests/unit/`
- [ ] 1.2 Broker-name extraction and picking: extract broker names from the book's account names (the leg after `Assets:Investments:`), offer them as choices with a free-text fallback; optionally suggest a default from the importer ID. Verify with unit tests (absorbs the old broker-discovery helper tasks)
- [ ] 1.3 Heuristics: account under the broker root holding the symbol, account named after the symbol, fee account inferred from past transactions. Verify with unit tests
- [ ] 1.4 Common config defaults: general account templates (e.g. cash account template) stored in settings; resolution falls back to them when no provider override exists. Verify with unit tests
- [ ] 1.5 Existence checking: a resolved account not open in the book flags red in the config screens; the user replaces it by picking an existing account and saving it explicitly. Verify with unit tests

## 2. Shared types and `resolveDistribution` in `distribution.ts`

- [ ] 2.1 Add `DistributionRow`, `DistributionConfig` (with `brokerName` field), `DistributionResult` interfaces to `src/lib/importers/distribution.ts` and verify types compile with `npm run typecheck`
- [ ] 2.2 Move `brokerAccountRoot` from `src/lib/importers/scalable/records.ts` to `src/lib/importers/distribution.ts` as a shared export, update the import in `scalable/records.ts` and `routes/importers/scalable/+page.svelte`, verify with `npm run typecheck`
- [ ] 2.3 Implement `resolveDistribution(row, config, env, warnings): DistributionResult` in `distribution.ts` covering: symbol resolution via `resolveBookSymbol`, unknown/ambiguous distinction, warning generation, flag setting, payee via `distributionPayee`, income account via `incomeAccountTemplate`, cash account derivation (delegating to the shared module, section 1), ISIN metadata. Verify with unit tests in `tests/unit/importers/distribution.test.ts`
- [ ] 2.4 Convention-based account templates now live in the shared module's common-defaults layer (task 1.4); `distribution.ts` delegates account derivation to it instead of deriving locally. Verify with unit tests
- [ ] 2.5 Add `withholdingTaxAccount` support to `resolveDistribution`: when set, tax amounts produce a separate posting; when unset and tax details present, push a warning. Verify with unit tests

## 3. `ImportContext.openPositions` plumbing

- [ ] 3.1 Add `openPositions?: Map<string, string[]>` to `ImportContext` in `src/lib/importers/types.ts`. Verify with `npm run typecheck`
- [ ] 3.2 In `src/lib/importers/ImportReview.svelte`, import `loadOpenPositions` from `./existing`, load it in `load()` alongside `loadSymbolIsins()`, and pass it in the `extract` context. Also pass it in `reextract()`. Verify the import review page loads without errors

## 4. Migrate Scalable to shared resolution

- [ ] 4.1 Refactor `mapDistribution` in `src/lib/importers/scalable/records.ts` to delegate symbol resolution, warning generation, flag setting, payee, and account derivation to `resolveDistribution` from `distribution.ts`. Keep Scalable-specific logic (importability predicate, settlement date, MCP id stamping, tax details warning). Verify existing Scalable tests pass
- [ ] 4.2 Update `ScalableConfig` in `src/lib/importers/scalable/config.ts` to extend the shared `DistributionConfig` base (adding `brokerName` field). Verify with `npm run typecheck`
- [ ] 4.3 Update `src/routes/importers/scalable/+page.svelte` to import `brokerAccountRoot` from `distribution.ts` instead of `scalable/records.ts`. Verify with `npm run typecheck`

## 5. Migrate IBKR to shared resolution

- [ ] 5.1 Update `IbkrConfig` in `src/lib/importers/ibkr/config.ts` to extend the shared `DistributionConfig` base (adding `brokerName` field). Verify with `npm run typecheck`
- [ ] 5.2 Refactor the `distribution()` function in `src/lib/importers/ibkr/cashTransactions.ts` to delegate to `resolveDistribution`. Keep IBKR-specific logic (tax merging, `groomDividendDescription`, deposit/fee/interest handlers). Pass `openPositions` and `accountRoot` through `CashEnv`. Verify existing IBKR tests pass
- [ ] 5.3 Update `src/lib/importers/ibkr/ibkr.ts` to load and pass `openPositions` and derive `accountRoot` from config, passing them to `cashTransactions`. Verify with `npm run typecheck`

## 6. Migrate N26 to shared resolution

- [ ] 6.1 Add `symbols?: SymbolEntry[]` to `N26Config` in `src/lib/importers/n26.ts`, keeping `isinToSymbol` as deprecated. Add a migration function that converts `isinToSymbol` entries to `SymbolEntry[]` format on config load. Verify with unit tests
- [ ] 6.2 Refactor the distribution branch in `n26.ts` `extract()` to delegate to `resolveDistribution`. Keep N26-specific logic (CSV parsing, rules engine, `matchText` building, placeholder account flagging). Pass `openPositions`, `accountRoot`, `distributionKinds` through the env. Verify existing N26 tests pass
- [ ] 6.3 Update `N26Config` to extend the shared `DistributionConfig` base (add `brokerName`, `cashAccount`, `interestAccount`, `withholdingTaxAccount` fields). Verify with `npm run typecheck`

## 7. Config screens

- [ ] 7.1 Create the shared provider-override config form (`src/lib/importers/DistributionConfigForm.svelte`): broker name select (from the shared module's extraction, free-text fallback), per-role rows showing the resolved value with its provenance (guessed vs explicit) and a red flag when the resolved account is not open in the book; only explicit user-entered values are saved. Verify the component renders and saves correctly
- [ ] 7.2 Integrate `DistributionConfigForm.svelte` into the Scalable config form (`ScalableConfigForm.svelte`), replacing hardcoded account template inputs. Verify the Scalable config page works
- [ ] 7.3 Integrate `DistributionConfigForm.svelte` into the IBKR config form (`IbkrConfigForm.svelte`). Verify the IBKR config page works
- [ ] 7.4 Create or update the N26 config form to use `DistributionConfigForm.svelte`. Verify the N26 config page works
- [ ] 7.5 Create the common-defaults config screen for the general account templates (e.g. cash account template), with the same provenance and red-flag display. Verify it renders and saves correctly

## 8. Integration verification

- [ ] 8.1 Run `npm run typecheck` and fix any type errors across all migrated files
- [ ] 8.2 Run `npm test` (unit tests) and fix any failures
- [ ] 8.3 Run `npm run lint` and fix any issues
