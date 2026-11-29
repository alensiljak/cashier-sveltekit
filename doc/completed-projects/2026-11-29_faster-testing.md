# Faster Testing

Status: Completed 2026-11-29 — all 8 steps done. Smoke E2E wall time is
~110s vs. the ≤ 90s target; recorded in
[doc/testing-strategy.md](../testing-strategy.md).

Progress is tracked with Markdown checkboxes in the Steps section below
(`- [x]` done, `- [ ]` open); sub-tasks of step 5 get their own checkboxes.

Strategy and rationale live in [doc/testing-strategy.md](../testing-strategy.md);
this file is the implementation plan only.

## Goal

Reduce `npm run test:e2e` wall time by moving flow coverage down to Vitest
component/integration tests, leaving a small E2E smoke set that is cheap enough
to run often. Flakiness is the main issue lately, so the smoke set must also be
stable: a flaky test gets fixed or moved down, not retried away.

## Baseline (measured 2026-11-29, dev machine, main @ 4e23dbbc)

| Command             | Result                           | Wall time                                               |
| ------------------- | -------------------------------- | ------------------------------------------------------- |
| `npm run test:unit` | 122 files / 1732 tests, all pass | 32s cold, 39s warm (vitest internal ~35s warm)          |
| `npm run test:e2e`  | 54 tests, all passed             | ~166s per run, incl. `npm run build && npm run preview` |

Targets: smoke e2e ≤ 90s wall incl. build; unit+component ≤ 60s wall.

Known flaky (fixed in step 2): a back-to-back second e2e run had 2 failures,
both in the `demoPage` fixture's onboarding wait (`toHaveURL('/')` timeout in
`sync-hub.spec.ts:15` and `user-flows.spec.ts:38`); the first run passed 54/54.

## Gaps to close first

1. **Shared OPFS stub.** jsdom has no `navigator.storage.getDirectory`; OPFS is
   currently mocked per test file (`vi.mock('#lib/utils/opfslib')`, e.g.
   `folderStorage.test.ts`). Component tests that touch files (import,
   backup/restore) need one in-memory OPFS in `tests/setup.ts`, built on
   `tests/helpers/memoryBackend.ts`.
2. **Ledger worker in jsdom — DECIDED.** Component tests mock at the
   `LedgerWorkerClient` boundary; the no-op `Worker` stub in `tests/setup.ts`
   stays. Real-WASM coverage lives in the unit/integration layer
   (`rustledger.test.ts`, `bql`/`quickQuery`/`pricesQuery.integration.test.ts`,
   `crdtXactStore`, `fullTextSearch`), which already runs the engine in-thread
   via the disk-serving fetch stub. Rationale: in-thread WASM in component tests
   would reintroduce the cold-transform cost that `vitest.config.ts`'s 30s
   `testTimeout` exists for.

CI is out of scope for now: everything is run manually via `npm run verify`
until the results are satisfactory (recorded in `testing-strategy.md`).

## Steps

### 1. Baseline

- [x] **DONE 2026-11-29.** Numbers in the table above. This gated
      steps 2+: no migration starts before the baseline is recorded.

### 2. Deflake the e2e demo seeding

- [x] **DONE 2026-11-29** (in
      `tests/e2e/fixtures.ts`, uncommitted). The `demoPage` fixture's
      `toHaveURL('/')` now has a 30s timeout: demo activation writes the book to
      OPFS and reloads the WASM ledger before `goto('/')`, which can exceed the 5s
      default expect timeout under parallel load. `goto('/')` only runs after the
      reload, so the URL is the readiness signal. Verified: the two specs that
      flaked in the baseline (`sync-hub`, `user-flows`) pass in two back-to-back
      runs (16 passed / 1.6m, 16 passed / 2.0m), and the full suite passes twice
      back-to-back (55 passed both, 137s and 144s wall incl. build). Do this before
      migrating — migrating a flaky test just moves the flakiness into the fast
      suite.

### 3. OPFS stub

DONE 2026-11-29.

- [x] New `tests/helpers/fakeOpfs.ts`: in-memory
      `FakeOpfsDirectoryHandle`/`FakeOpfsFileHandle` covering the handle API the app
      uses (getDirectoryHandle/getFileHandle with `create`, `getFile`,
      `createWritable`, `entries`, `removeEntry` with `recursive`), plus
      `seedFakeOpfs`/`opfsRoot`/`setOpfsRoot` for seeding and inspection. Installed
      globally in `tests/setup.ts` (`navigator.storage.getDirectory`), reset to a
      fresh empty root before every test. Migrated the three per-file handle fakes
      (`opfsRemoteStore`, `fullTextSearch`, `opfsExport` tests) to it. The four
      `vi.mock('#lib/utils/opfslib')` module mocks (channelStatus, folderStorage,
      demoDataService, priceDownloadService.orchestration) stay for now — they mock
      a service boundary, not OPFS; component tests in step 5 use the real opfslib
      over the fake. Verified: full `test:unit` green, 1785 passed / 38s
      (one realm-safety fix in the writable's `write`, see helper comment).

### 4. Worker strategy

DECIDED (gap 2).

- [x] Implement any glue the component tests need at the client boundary; note the decision in `testing-strategy.md`.

### 5. Migrate E2E flow specs to Vitest component/integration tests

keeping a one-to-one assertion mapping so no coverage is lost:

- [x] `user-flows.spec.ts` (home overview, persistence, device-tx edit/delete, scheduled transactions, search/BQL) — `tests/components/xact-actions.test.ts`, `tests/components/scheduledFlows.test.ts`, `tests/unit/workingSetPersistence.integration.test.ts`, `tests/unit/demoBookFlows.integration.test.ts`, `tests/unit/fullTextSearch.demo.integration.test.ts`
- [x] `transaction-entry.spec.ts` — `tests/components/transaction-entry.test.ts` (/tx + /accounts picker + /journal)
- [x] `reconcile.spec.ts` — `tests/unit/reconcile.integration.test.ts` (real WASM; assertion save → reload → "last reconciled", ticks draft)
- [x] `currency-converter.spec.ts` — `tests/components/currency-converter.test.ts` (page) + `tests/unit/ledgerWorkerConvert.integration.test.ts` (real worker in-thread; pins the no-path guard)
- [x] component-test `XactEditor`, `ScheduleEditor`, `DragReorderList` (candidates already named in the strategy doc); the `PostingEditor` pattern is the template — plus shared harness `tests/helpers/renderRoute.ts` (`$app/state`/`$app/navigation`/`$app/paths` mocks, jsdom-gap stubs, LedgerWorkerClient boundary mock), `tests/helpers/seedDemo.ts`, `tests/helpers/demoLedger.ts`. Verified 2026-11-29: 51 new tests green; full `test:unit` 137 files / 1828 tests pass, ~35s wall (target ≤ 60s); `svelte-check` clean

### 6. Slim the E2E set to a smoke suite

- [x] **DONE 2026-11-29.** Deleted `user-flows.spec.ts`, `reconcile.spec.ts`,
      `currency-converter.spec.ts` — every assertion in them has a Vitest
      counterpart from step 5 (verified one-to-one by test name, see step 5
      list). Kept as the smoke set (38 tests in 5 files, down from 55):
- [x] `critical-journeys` (app shell + route sweep),
- [x] one `transaction-entry` happy path (the spec is a single test already),
- [x] `backup-restore` (real OPFS/download round-trip, signatures, encryption),
- [x] `sync-hub`,
- [x] `price-download` (incl. the `/api/proxy` key + host-allowlist checks)

the browser-only behavior (PWA shell, real OPFS round-trip, P2P, proxy).
`fixtures.ts` helpers (`addTransaction`, `fab`, `loadDemoData`) are all still
used by the remaining specs. Spec list in `testing-strategy.md` updated.

A flake surfaced in the smoke set itself and was fixed in the app, not retried:
`price-download.spec.ts` "proxy URL and key … remembered" raced the settings
page's async initial load — the form was editable while `loadData()` was still
running, so the test's fill was clobbered by the loaded (empty) values and
saved as empty. `src/routes/settings/+page.svelte` now disables the form
controls and the save FAB until `loaded` (same pattern as
`HistorySettings.svelte`), so Playwright's `fill` waits for readiness.

### 7. Per-batch checks

- [x] **DONE 2026-11-29** (one check after the step-5 batch, since all batches
      landed together). Measured on main @ b1b797b4; coverage baseline is
      pre-migration 539fc076 run in a git worktree (since removed). No batch
      pushed unit+component over the 60s target, so no revert to the
      client-boundary mock was needed.

| Command (main @ b1b797b4)          | Result                       | Wall time               | Target | Met                                                   |
|------------------------------------|------------------------------|-------------------------|--------|-------------------------------------------------------|
| `npm run test:coverage`            | 140 files / 1843 tests, pass | 51.9s                   | —      | —                                                     |
| `npm run test:e2e` (smoke, record) | 38/38 pass                   | ~110s incl. build (~6s) | ≤ 90s  | no — down from ~166s / 55 tests, tracked under step 8 |
| `npm run test:unit`                | 140 files / 1843 tests, pass | 38.1s (vitest 36.1s)    | ≤ 60s  | yes                                                   |

Coverage over `src/lib/**` (v8), main vs pre-migration 539fc076 — same
17,676-line denominator, `src/lib` unchanged between the two commits:

| Metric     | @ 539fc076 (128 files / 1800 tests) | @ b1b797b4 (140 files / 1843 tests) | Delta   |
|------------|-------------------------------------|-------------------------------------|---------|
| Statements | 44.08%                              | 47.47%                              | +3.39pp |
| Branches   | 47.99%                              | 49.81%                              | +1.82pp |
| Functions  | 41.81%                              | 45.07%                              | +3.26pp |
| Lines      | 49.85%                              | 52.82%                              | +2.97pp |

Per-file line-coverage diff: **zero files dropped**. Gains concentrated in the
migrated-flow files; already-covered files (reconcile, scheduled, CRDT
stores/search, BQL, demo service) held flat at their previous floor:

| File                                        | Before | After           |
|---------------------------------------------|--------|-----------------|
| `src/lib/components/XactEditor.svelte`      | 0/261  | 249/261 (95.4%) |
| `src/lib/components/ScheduleEditor.svelte`  | 0/62   | 62/62 (100%)    |
| `src/lib/components/DragReorderList.svelte` | 0/91   | 90/91 (98.9%)   |
| `src/lib/components/SearchToolbar.svelte`   | 0/22   | 19/22 (86.4%)   |
| `src/lib/services/currencyConverter.ts`     | 0/4    | 4/4 (100%)      |
| `src/lib/workers/ledger.worker.ts`          | 0/467  | 327/467 (70.0%) |
| `src/lib/storage/crdtXactStore.ts`          | 61/86  | 77/86 (+18.6pp) |

Known benign noise: both unit runs report 1–2 non-failing "unhandled errors"
that are `EnvironmentTeardownError`s (post-teardown module import in
`XactEditor.test.ts` / `xactStoreRegistry.test.ts`) — all tests green.

### 8. Update docs

- [x] **DONE 2026-11-29.** Spec list in
      [testing-strategy.md](../testing-strategy.md) updated as specs moved: the
      smoke set plus the removed-spec → Vitest mapping (`user-flows`,
      `reconcile`, `currency-converter`), and the final suite numbers recorded in
      its Verification & CI section;
- [x] **DONE 2026-11-29.** This doc moved to `doc/completed-projects/`.

## Success criteria

- E2E suite is smoke-only, ≤ 90s wall incl. build, and stable across
  back-to-back runs.
- Every migrated E2E assertion exists as a Vitest test.
- Unit+component wall time ≤ 60s; coverage floor held; `npm run verify` passes
  (run manually).

Outcome (2026-11-29, main @ b1b797b4): smoke-only E2E (38 tests in 5 files)
stable across back-to-back runs at ~110s wall incl. build — the ≤ 90s target
is not met and is tracked in
[testing-strategy.md](../testing-strategy.md); every migrated assertion has a
Vitest counterpart (step 5/6 mapping, verified one-to-one by test name);
unit+component 38.1s ≤ 60s with the coverage floor held (zero files dropped,
step 7). Full `npm run verify` is left to the user to run manually.
