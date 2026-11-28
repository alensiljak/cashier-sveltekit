# Faster Testing

Status: Proposed

Strategy and rationale live in [doc/testing-strategy.md](../testing-strategy.md);
this file is the implementation plan only.

## Goal

Reduce `npm run test:e2e` wall time by moving flow coverage down to Vitest
component/integration tests, leaving a small E2E smoke set that is cheap enough
to run often. Measure first: record cold and warm wall times of `npm run
test:unit` and `npm run test:e2e` as the baseline, then set targets (e.g. smoke
E2E under 5 min including the production build).

## Gaps to close first

1. **Shared OPFS stub.** jsdom has no `navigator.storage.getDirectory`; OPFS is
   currently mocked per test file (`vi.mock('#lib/utils/opfslib')`, e.g.
   `folderStorage.test.ts`). Component tests that touch files (import,
   backup/restore) need one in-memory OPFS in `tests/setup.ts`, built on
   `tests/helpers/memoryBackend.ts`.
2. **Ledger worker in jsdom.** `tests/setup.ts` no-ops `Worker`, so
   `LedgerWorkerClient` never runs the engine in tests. Decide and document:
   run the WASM API in-thread (the `.wasm` bytes are already served from disk
   by the fetch stub) or mock at the client boundary.
3. **CI split.** `.github/workflows/ci-deploy.yml` runs lint + check + unit on
   PRs, no E2E. The reduced smoke suite should run in CI on a schedule or
   before release, otherwise it rots.

## Steps

1. **Baseline.** Record `test:unit` / `test:e2e` wall times (cold and warm),
   write them into this doc, set the target numbers.
2. **OPFS stub.** Add the in-memory OPFS to `tests/setup.ts`; migrate existing
   per-file OPFS mocks to it.
3. **Worker strategy.** Pick in-thread WASM vs client-boundary mock, implement,
   note the decision in `testing-strategy.md`.
4. **Migrate E2E flow specs to Vitest component/integration tests**, keeping a
   one-to-one assertion mapping so no coverage is lost:
   - `user-flows.spec.ts` (13 tests: home overview, persistence, device-tx
     edit/delete, scheduled transactions, search/BQL)
   - `transaction-entry.spec.ts`, `reconcile.spec.ts`, `currency-converter.spec.ts`
   - component-test `XactEditor`, `ScheduleEditor`, `DragReorderList` (candidates
     already named in the strategy doc); the `PostingEditor` pattern is the
     template
5. **Slim the E2E set to a smoke suite:** `critical-journeys`, one
   `transaction-entry` happy path, `backup-restore`, `sync-hub`,
   `price-download` — the browser-only behavior (PWA shell, real OPFS
   round-trip, P2P, proxy).
6. **Coverage floor.** Run `npm run test:coverage` before and after each
   migration batch; no drop in `src/lib/**` coverage for migrated flows.
7. **CI smoke job.** Add the smoke E2E to `ci-deploy.yml` as a scheduled
   (nightly) or `workflow_dispatch` job with Playwright browsers installed;
   the full E2E stays in local `npm run verify`.
8. **Update docs.** As specs move, update the spec list in
   `testing-strategy.md`; when done, move this doc to `doc/completed-projects/`.

## Success criteria

- E2E suite is smoke-only and meets the wall-time target from step 1.
- Every migrated E2E assertion exists as a Vitest test.
- Coverage floor held; `npm run verify` passes.
