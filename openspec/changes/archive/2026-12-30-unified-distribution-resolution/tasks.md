# Tasks

## 1. Shared account-resolution module (new capability)

- [x] 1.1 Create the shared module under `src/lib/` (outside `src/lib/importers/`) with role-based resolution: given a broker and an account role, walk the layers provider overrides → common defaults → heuristics, most specific wins; results carry `{ account, source, exists }`. Verify with unit tests in `tests/unit/`
- [x] 1.2 Broker-name extraction and picking: extract broker names from the book's account names (the leg after `Assets:Investments:`), offer them as choices with a free-text fallback; optionally suggest a default from the importer ID. Verify with unit tests (absorbs the old broker-discovery helper tasks)
- [x] 1.3 Heuristics: account under the broker root holding the symbol, account named after the symbol, fee account inferred from past transactions. Verify with unit tests
- [x] 1.4 Common config defaults: general account templates (e.g. cash account template) stored in settings; resolution falls back to them when no provider override exists. Verify with unit tests
- [x] 1.5 Existence checking: a resolved account not open in the book flags red in the config screens; the user replaces it by picking an existing account and saving it explicitly. Verify with unit tests

## 2. Shared types and `resolveDistribution` in `distribution.ts`

- [x] 2.1 Add `DistributionRow`, `DistributionConfig` (with `brokerName` field), `DistributionResult` interfaces to `src/lib/importers/distribution.ts` and verify types compile with `npm run typecheck`
- [x] 2.2 Move `brokerAccountRoot` from `src/lib/importers/scalable/records.ts` to `src/lib/importers/distribution.ts` as a shared export, update the import in `scalable/records.ts` and `routes/importers/scalable/+page.svelte`, verify with `npm run typecheck`
- [x] 2.3 Implement `resolveDistribution(row, config, env, warnings): DistributionResult` in `distribution.ts` covering: symbol resolution via `resolveBookSymbol`, unknown/ambiguous distinction, warning generation, flag setting, payee via `distributionPayee`, income account via `incomeAccountTemplate`, cash account derivation (delegating to the shared module, section 1), ISIN metadata. Verify with unit tests in `tests/unit/distribution.test.ts`
- [x] 2.4 Convention-based account templates now live in the shared module's common-defaults layer (task 1.4); `distribution.ts` delegates account derivation to it instead of deriving locally. Verify with unit tests
- [x] 2.5 Add `withholdingTaxAccount` support to `resolveDistribution`: when set, tax amounts produce a separate posting; when unset and tax details present, push a warning. Verify with unit tests

## 3. `ImportContext.openPositions` plumbing

- [x] 3.1 Add `openPositions?: Map<string, string[]>` to `ImportContext` in `src/lib/importers/types.ts`. Verify with `npm run typecheck`
- [x] 3.2 In `src/lib/importers/ImportReview.svelte`, import `loadOpenPositions` from `./existing`, load it in `load()` alongside `loadSymbolIsins()`, and pass it in the `extract` context. Also pass it in `reextract()`. Verify the import review page loads without errors

## 4. Migrate Scalable to shared resolution

- [x] 4.1 Refactor `mapDistribution` in `src/lib/importers/scalable/records.ts` to delegate symbol resolution, warning generation, flag setting, payee, and account derivation to `resolveDistribution` from `distribution.ts`. Keep Scalable-specific logic (importability predicate, settlement date, MCP id stamping, tax details warning). Verify existing Scalable tests pass
- [x] 4.2 Update `ScalableConfig` in `src/lib/importers/scalable/config.ts` to extend the shared `DistributionConfig` base (adding `brokerName` field). Verify with `npm run typecheck`
- [x] 4.3 Update `src/routes/importers/scalable/+page.svelte` to import `brokerAccountRoot` from `distribution.ts` instead of `scalable/records.ts`. Verify with `npm run typecheck`

## 5. Migrate IBKR to shared resolution

- [x] 5.1 Update `IbkrConfig` in `src/lib/importers/ibkr/config.ts` to extend the shared `DistributionConfig` base (adding `brokerName` field). Verify with `npm run typecheck`
- [x] 5.2 Refactor the `distribution()` function in `src/lib/importers/ibkr/cashTransactions.ts` to delegate to `resolveDistribution`. Keep IBKR-specific logic (tax merging, `groomDividendDescription`, deposit/fee/interest handlers). Pass `openPositions` and `accountRoot` through `CashEnv`. Verify existing IBKR tests pass
- [x] 5.3 Update `src/lib/importers/ibkr/ibkr.ts` to load and pass `openPositions` and derive `accountRoot` from config, passing them to `cashTransactions`. Verify with `npm run typecheck`

## 6. Migrate N26 to shared resolution

- [x] 6.1 Add `symbols?: SymbolEntry[]` to `N26Config` in `src/lib/importers/n26.ts`, keeping `isinToSymbol` as deprecated. Add a migration function that converts `isinToSymbol` entries to `SymbolEntry[]` format on config load. Verify with unit tests
- [x] 6.2 Refactor the distribution branch in `n26.ts` `extract()` to delegate to `resolveDistribution`. Keep N26-specific logic (CSV parsing, rules engine, `matchText` building, placeholder account flagging). Pass `openPositions`, `accountRoot`, `distributionKinds` through the env. Verify existing N26 tests pass
- [x] 6.3 Update `N26Config` to extend the shared `DistributionConfig` base (add `brokerName`, `cashAccount`, `interestAccount`, `withholdingTaxAccount` fields). Verify with `npm run typecheck`

## 7. Config screens

- [x] 7.1 Create the shared provider-override config form (`src/lib/importers/DistributionConfigForm.svelte`): broker name select (from the shared module's extraction, free-text fallback), per-role rows showing the resolved value with its provenance (guessed vs explicit) and a red flag when the resolved account is not open in the book; only explicit user-entered values are saved. Verify the component renders and saves correctly
- [x] 7.2 Integrate `DistributionConfigForm.svelte` into the Scalable config form (`ScalableConfigForm.svelte`), replacing hardcoded account template inputs. Verify the Scalable config page works
- [x] 7.3 Integrate `DistributionConfigForm.svelte` into the IBKR config form (`IbkrConfigForm.svelte`). Verify the IBKR config page works
- [x] 7.4 Create or update the N26 config form to use `DistributionConfigForm.svelte`. Verify the N26 config page works
- [x] 7.5 Create the common-defaults config screen for the general account templates (e.g. cash account template), with the same provenance and red-flag display. Verify it renders and saves correctly

## 8. Integration verification

- [x] 8.1 Run `npm run typecheck` and fix any type errors across all migrated files
- [x] 8.2 Run `npm test` (unit tests) and fix any failures
- [x] 8.3 Run `npm run lint` and fix any issues

## 9. Review fixes (Sonnet review, request-changes verdict)

Spec amendments for these are already applied (sections 1–8 artifacts updated: four layers incl. built-in defaults, broker root from brokerName, existence sampling, fee inference, import-time inputs, N26 migration, withholding gross/flag rules, Scalable tax warning).

- [x] 9.1 (B1) Wire `commonDefaults` and `accountNames` into every import path: `ImportContext` (types.ts), `ImportReview.svelte`, `ibkr.ts`, `n26.ts`, and the Scalable page env — import-time resolution must use the same layers as the config screens.
- [x] 9.2 (B2) Built-in provider defaults become their own layer below common defaults: `resolveAccount` gains a built-in-defaults input; Scalable/N26/IBKR pass their shipped templates there instead of as overrides; built-ins are never saved and show as guessed.
- [x] 9.3 (B9/S1) Broker root derives from `brokerName` first (`Assets:Investments:{brokerName}`), falling back to cash-account-minus-last-leg; update `brokerAccountRoot` and all callers.
- [x] 9.4 (B3) Fill `{broker}` wherever templates are used outside the resolver: IBKR deposits/fees/interest (`cashTransactions.ts`), `trades.ts`, `balances.ts`, `ibkr.ts` `account()`, Scalable `match.ts` duplicate detection, and all `brokerAccountRoot` callers (never pass an unfilled template).
- [x] 9.5 (B4) N26 `cashAccount` override must not break duplicate detection: `account(config)` and dedup consider the effective cash account, or the override is disallowed for N26.
- [x] 9.6 (B5) IBKR merge keeps a merged tax row's `!` flag (`if (other.flag === '!') base.flag = '!'`).
- [x] 9.7 (B6) `ScalableConfigForm` `displayOverrides` merges over the config's own values (not replaces) and includes `withholdingTax`.
- [x] 9.8 (B7) `IbkrConfigForm` clear-to-keep must not save partial keystrokes: restore the pre-edit value or fall back to the built-in default.
- [x] 9.9 (B8/S5) Existence check per amended spec: default currency for currency templates; `{symbol}` templates checked against each symbol held under the broker root (flag only when none produces an open account; no flag without position info). Red rows offer a picker (datalist of open accounts) so the user can pick an existing account; use `suggestBrokerName` for the broker suggestion.
- [x] 9.10 (B10) Fee heuristic: early return on empty broker name; compare whole account legs, not substrings.
- [x] 9.11 (B11) Withholding arithmetic uses `Dec` (no float noise); any non-zero tax (including negative) is booked or warned, never silently ignored.
- [x] 9.12 (B13) Cleanup: stale comments in `distribution.ts`/`n26.ts`, remove unused `incomeAccountTemplate`, fix N26 migration doc, handle an ISIN present in both `symbols` and `isinToSymbol` without becoming ambiguous, deduplicate `accountSymbol`/`lastLeg` helpers, run `npm run format`.
- [x] 9.13 Tests for the above: import path with common defaults applied (9.1/9.2), `{broker}` outside the resolver incl. Scalable matching (9.4), IBKR holdings/ambiguous/tax-row-without-account (9.3/9.6), N26 holdings/interest/cashAccount-dedup/legacy `dividendAccount` (9.5), fee matching edges (9.10), tax arithmetic (9.11), form behavior (9.7–9.9).
- [x] 9.14 Re-verify: `npm run typecheck` (fix non-lucide errors only), full `npx vitest run tests/unit`, `npm run lint`, `npm run format`.
- [x] 9.15 (fixer follow-up 1) Scalable `match.ts` fallback dedup resolves the cash account as config-template ?? built-in and does not consult common defaults — if a common cash default redirects booking, loose-match dedup looks at the wrong account. Make dedup use the same layered resolution.
- [x] 9.16 (fixer follow-up 2) `routes/importers/ibkr/+page.svelte` still seeds `defaultConfig` into the editor, so a freshly saved IBKR config stores the shipped templates as explicit values, against the "built-in defaults are never saved" rule. Stop seeding (or seed only non-template fields) so layered resolution applies.
- [x] 9.17 (re-review N1, high) Restore the 11 HEAD tests in tests/unit/scalableMatch.test.ts (exact id match, date window, ISIN+amount fallback, amount/ISIN mismatch, record without ISIN, different stamped id, excludeIds, empty record) — the 9.x fixer overwrote the file with 2 tests. Restore from `git show HEAD:tests/unit/scalableMatch.test.ts` and keep the 2 new account-lookup tests alongside (adapted to the file's mocking style). The claim that matching "is covered by the Scalable page flows" is unverified — do not rely on it.
- [x] 9.18 (re-review N2 + open item a, high) One layered cash-account helper for ALL cash-account consumers, consulting common defaults: IBKR deposits/fees/interest/trades/balances/`account()`/dedup (`ibkrCashAccount` currently uses config ?? built-in only) and Scalable `match.ts` fallback (9.15). Distributions and non-distribution rows must book and look up the same account or balance assertions fail. Fix 9.15 in the same pass; add a test with a common cash default (would have caught this).
- [x] 9.19 (re-review N3 + 9.16, high) Stop seeding built-in templates into saved configs for BOTH importers: remove shared-role templates from `ibkr.ts` defaultConfig AND `scalableDefaultConfig` (scalable/config.ts), or stop seeding them in routes/importers/+page.svelte (lines ~219/251/278) and routes/importers/ibkr/+page.svelte. Add a test that a freshly configured importer saves no built-in templates. **DECIDED by user:** already-saved configs keep their explicit templates — leave them as-is, NO migration code. Optional nicety (user suggestion): in the config forms, show a small indicator when a saved explicit value equals the built-in default, so the user can see it behaves as if it weren't there.
- [x] 9.20 (re-review N4+N5, low-medium) `{broker}` must never stay literal: fillTemplate leaves it literal when brokerName is unset while the resolver falls through — align behavior; also fix `ibkr.ts` `isRelevant` cutting templates at the first `{` (widens dedup matching to other brokers). Make broker-root derivation without a brokerName consistent between config form and import (both should use the resolved cash account incl. common defaults).
- [x] 9.21 (re-review N6, medium) Migrate legacy N26 `dividendAccount`/`dividendPayee` on load like `isinToSymbol`: drop when equal to the built-in default, otherwise move to `distributionAccount`/`distributionPayee`, so old saved configs stop masking common defaults.
- [x] 9.22 (re-review spec item + tests) Implement the amended Scalable withholding scenario: tax-details distributions are flagged `!` (behavior change — currently only warned, flag stays `*`). **CONFIRMED by user:** implement the `!` flag (Scalable is a German broker and generally does not charge withholding tax, but flagging keeps any unbooked tax visible in review for the moment). Add tests: IBKR non-distribution rows with a common cash default (9.18), freshly configured importer saves no built-in templates (9.19), ImportReview passes the three new context inputs.

## Section 10 — round-3 re-review fixes (dispatch ctx_87dde1e1f503)

- [x] 10.1 (round-3 R1, must-fix) N26 config screen does not apply `migrateN26Config` — it is called only inside `extract` (n26.ts:132), while N26ConfigForm.svelte:31 passes `value.distributionAccount ?? value.dividendAccount` as an override, so the form can show a legacy value marked "explicit" that import drops, and a non-default legacy value cannot be cleared from the form. Run `migrateN26Config` on the value the form receives (or on the config when the routes page loads it) so the next save persists the migrated shape. Add a component test with a legacy config (would have caught R1).
- [x] 10.2 (round-3 H1, should-fix) Update stale in-app help doc/help/importers.md (ships via helpContent.ts:14): dual-listed ISIN now resolves by holdings else first candidate flagged `!` (line ~86); `isinToSymbol`/`dividendAccount`/`dividendPayee` are migrated/deprecated (~86-87, 128-129); `{broker}` template segment and tax-details `!` flag (~108); N26 and IBKR also have config forms (~121); document the Settings card for common defaults (renamed per 10.7).
- [x] 10.3 (round-3 C2, low) CommonDefaultsForm.svelte offers five roles (security, fees, capital gains, broker interest, transfer) with no consumer yet, while the subtitle says "Templates used when an importer has no account of its own" (:138) — reword to note some roles await trade-entry consumers, or hide the unused rows.
- [x] 10.4 (round-3 test gaps, low) Add: IBKR `account()`/`isRelevant` test with a common cash default and with unset broker name; IBKR trades test with a common cash default.
- [x] 10.5 (round-3 N1 minor) Remove the duplicate test in tests/unit/scalableMatch.test.ts (:122-126 duplicates :118-120).
- [x] 10.6 Re-verify: `npm run typecheck`, full `npx vitest run tests/unit tests/components`, `npm run lint`, `npm run format`.
- [x] 10.7 (user decision) Rename the Settings card heading "Account Defaults" (src/routes/settings/+page.svelte:638) to reflect its investment-only scope — user-approved wording: "Investment account defaults" (adjust if a closer fit exists, e.g. check CommonDefaultsForm.svelte internal headings for consistency). Use the same name in the help doc (10.2).

### Deferred / accepted (round-3, conscious decision — not tasks)

- C1 (low): IBKR still seeds four provider-specific templates (`stockAccount`, `capitalGainAccount`, `brokerInterestAccount`, `feesAccount`) into defaultConfig. Spec sentence scoped to shared distribution roles (account-resolution/spec.md); unifying these into the built-in layer is a follow-up.
- C3 (low): the shared config form lists a withholding tax row for Scalable, which never passes a tax amount. Follow-up: hide per-provider or note it.
- B12 (low): package-lock.json remainder (svelte 5.63→5.64, @kurkle/color 0.6.6→0.6.7, aria-query/axobject-query removals) is the user's own staged package upgrade — accepted knowingly, not part of this change.
