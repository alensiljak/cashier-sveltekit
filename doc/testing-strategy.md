# Testing Strategy

## Context

Cashier is a data-dependent, GUI-heavy PWA (~110 routes) on browser-only APIs
(OPFS, IndexedDB/Dexie, File System Access, Workers, rustledger WASM). Little
traditional business logic, but the pure logic that exists (parsers,
formatters, sync/merge, importers, CRDT stores) guards **wrong money or lost
data** — that is what tests protect. No visual regression: DaisyUI/Tailwind
churn makes screenshot baselines high-maintenance for low signal.

```txt
Unit/Service (Vitest)  →  Component (targeted)  →  E2E (Playwright, smoke only)
```

**Direction:** new flow coverage goes to Vitest unit/component tests; E2E
shrinks to a smoke set (app shell, critical journeys, browser-only behavior).
For now everything is run manually (`npm run verify`); CI stays unchanged until
the suite is fast and stable — implementation plan in
[completed-projects/2026-11-29_faster-testing.md](completed-projects/2026-11-29_faster-testing.md).
Alternatives considered and rejected: Playwright Component Testing (still a
real browser per worker), Vitest browser mode (slower than jsdom, marginal
gain), MSW / route interception (only to make the remaining E2E deterministic,
not as a layer).

## Layers

### 1. Unit + service — `tests/unit/*.test.ts` (Vitest, jsdom)

Pure functions (parsers, formatters, price providers, sync/merge, importers,
reports) are tested directly; services that orchestrate storage (`appService`,
`backup`, cloud backup, WebDAV/S3 sync, CRDT stores, …) run against fakes at
existing seams:

- `tests/helpers/memoryBackend.ts` — in-memory `storageBackend` instead of OPFS
- `fake-indexeddb` — real in-memory IndexedDB for Dexie
- `tests/helpers/`: `factories`, `demoFixtures`, `queryMock`, `beancountExpected`

Keep tests fast and hermetic; a test needing a real browser API with no
practical fake is an E2E concern.

Config: `vitest.config.ts` (separate from `vite.config.ts` — its PWA/dev-server
plugins don't apply to tests). `tests/setup.ts` stubs what jsdom lacks:

- `Worker` — no-op (`LedgerWorkerClient` spawns one in its constructor)
- `.wasm` fetches — served from disk, so rustledger tests run the real WASM
- `indexedDB` — `fake-indexeddb/auto`

**WASM upgrades:** the tests in this layer run the real `@rustledger/wasm`
binary, so bumping the dependency runs `rustledger.test.ts` and the
`*.integration.test.ts` suites (bql, quickQuery, pricesQuery) against the new
engine on every PR (CI runs `npm test`) — that is the regression net for
engine upgrades. If a bump intentionally changes parser/BQL output, update the
golden fixtures in `tests/data/` in the same PR; the pre-release E2E smoke
additionally exercises the new binary in a real browser.

**Lucide icons:** always deep-import (`@lucide/svelte/icons/circle-alert`),
never the barrel — it evaluates ~1700 components (30s+ per import under
Vitest; [lucide#2806](https://github.com/lucide-icons/lucide/issues/2806)).
Enforced by `no-restricted-imports` in `eslint.config.js` / `.oxlintrc.json`.

Run: `npm test` (`npm run test:watch` to iterate, `npm run test:coverage` for a
v8 report over `src/lib/**`).

### 2. Component — `tests/components/*.test.ts` (`@testing-library/svelte`)

Targeted only: components with real interactive state/logic — currently
`PostingEditor`, `SearchableSelect`, `XactEditor`, `ScheduleEditor`,
`DragReorderList` — plus page-flow tests that render route `+page.svelte`
components directly (`transaction-entry`, `xact-actions`, `scheduledFlows`,
`currency-converter`): fill the form, click through the pickers, save, assert
on DOM and store state. Skip pure-display components; render coverage for
them comes from `routeSmoke.test.ts`, which renders every `+page.svelte`
under `src/routes` (globbed via `import.meta.glob`) in one shared jsdom
context — demo book seeded once, real `+page.ts` `load` functions run, the
`LedgerWorkerClient` mock backed by the real WASM engine over the demo book —
and asserts each route mounts without throwing and produces content. The E2E
route sweep remains for real-browser render + no-console-error checks on the
main pages.

Pattern (`PostingEditor.test.ts`): seed `mainStore` stores in `beforeEach`,
`vi.mock('$app/navigation')` for `goto`, assert on DOM and store state.
Shared harness `tests/helpers/renderRoute.ts`: factories for mocking
`$app/state` (`page.url`/`params` via `setRoute`), `$app/navigation`,
`$app/paths`, the `LedgerWorkerClient` boundary mock (`ledgerWorkerModule`),
`ledgerReload`, and `stubBrowserGaps()` for the jsdom gaps (dialog
`showModal`, `setPointerCapture`, `IntersectionObserver`, canvas 2D, clipboard).
Demo-seeded flow tests use `tests/helpers/seedDemo.ts` (real
`demoDataService.activateDemoData()` over the fake OPFS/IndexedDB) and
`tests/helpers/demoLedger.ts` (demo book as a `queryMultiFile` files map,
working set folded in like the worker's load).
Ledger access is mocked at the `LedgerWorkerClient` boundary (the no-op `Worker`
stub in `tests/setup.ts` stays); real-WASM coverage lives in the unit/integration
layer above — in-thread WASM in component tests would reintroduce the cold
transform cost the 30s `testTimeout` exists for. The one exception is
`tests/unit/ledgerWorkerConvert.integration.test.ts`, which drives the real
`ledger.worker.ts` in-thread via `self.onmessage` to pin the convert-currency
guard.

### 3. E2E — `tests/e2e/*.spec.ts` (Playwright)

Production build (`npm run build && npm run preview`, port 4173; `PROXY_KEY`
set by the config). `tests/e2e/fixtures.ts`:

- `demoPage` — demo book loaded via onboarding, fresh OPFS/IndexedDB per test
- `errors` (auto) — fails on any uncaught page/console error

Flakiness rule: a flaky test gets fixed or moved down a layer, not retried
away. First case, deflaked 2026-11-29 (step 2 of the [faster-testing
plan](completed-projects/2026-11-29_faster-testing.md)): the `demoPage` onboarding wait
had 2 failures in a back-to-back run (`sync-hub.spec.ts:15`,
`user-flows.spec.ts:38`) — it now waits on `toHaveURL('/')` with a 30s timeout,
since demo activation reloads the WASM ledger before navigating. Second case,
deflaked 2026-11-29 (step 6): the `price-download` proxy-settings test raced
the settings page's async initial load — the form was editable before
`loadData()` had populated the fields, so a fast fill was clobbered and saved
empty. The settings form is now disabled until the load completes (`loaded` in
`settings/+page.svelte`), which also gives Playwright's actionability checks a
readiness signal.

Specs (smoke only, since step 6 of the faster-testing plan): `critical-journeys`
(app shell + route sweep of 4 representative pages — `/journal`,
`/reports/balance-sheet`, `/prices/download`, `/settings` — chosen for distinct
browser-API/rendering concerns: title + demo content + no console errors;
exhaustive per-route render coverage lives in Vitest, see
`tests/components/routeSmoke.test.ts`; the sweep was trimmed from ~19 pages to 4
as pure-display pages are covered by routeSmoke + unit/integration tests), one
`transaction-entry` happy path, `backup-restore`
(real download/OPFS round-trip, signatures, encryption),
`api-proxy` (the `/api/proxy` key + host-allowlist checks over real HTTP).
`user-flows`, `reconcile`, `currency-converter`, `sync-hub` and the
`price-download` page flows were removed — every assertion moved to Vitest
or a narrower E2E spec (verified one-to-one by test name):
`user-flows` → `tests/components/xact-actions.test.ts`,
`tests/components/scheduledFlows.test.ts`,
`tests/unit/workingSetPersistence.integration.test.ts`,
`tests/unit/demoBookFlows.integration.test.ts`,
`tests/unit/fullTextSearch.demo.integration.test.ts`; `reconcile` →
`tests/unit/reconcile.integration.test.ts`; `currency-converter` →
`tests/components/currency-converter.test.ts` +
`tests/unit/ledgerWorkerConvert.integration.test.ts`; `sync-hub` →
`tests/components/syncHub.test.ts` (the link assertions check the anchors'
`href`; real navigation stays E2E); `price-download` →
`tests/components/priceDownload.test.ts` (layout, picker round-trip, proxy
settings; "reload" = remount, navigation asserted on the goto mock) +
`tests/e2e/api-proxy.spec.ts` (the `/api/proxy` HTTP wiring, which needs the
real server). The `critical-journeys` asset-allocation data test →
`tests/components/assetAllocation.test.ts` (root class links, calculated
current values, no empty-state placeholder; real WASM engine over the demo
book via the worker-boundary mock).
Not yet covered: OPFS import/sync round-trip; WebDAV/S3
against a real server.

Run: `npm run test:e2e`.

## Conventions

- `tests/unit/`, `tests/components/` → Vitest `*.test.ts`; `tests/e2e/` →
  Playwright `*.spec.ts` (each config excludes the other's directory).
- Fixture data in `tests/data/` (`.bean` files, IBKR Flex XML + expected output).
- A bug fix gets a regression test at the layer closest to the bug (parser →
  unit; storage → service with a fake; only rendering/navigation → E2E).

## Verification & CI

- `npm run verify` = `format:check → lint → typecheck → test → test:e2e`
- `npm run release` = `verify → deploy`
- `.github/workflows/ci-deploy.yml`: PRs to `main` run format check, lint,
  typecheck, unit tests (no E2E); `workflow_dispatch` deploys to Cloudflare
  after they pass.

For now all suites are run manually via `npm run verify` until the results are
satisfactory; the CI configuration above is unchanged. Revisit CI (e.g. a smoke
E2E job) only once the suite is fast and stable — see the [faster-testing
plan](completed-projects/2026-11-29_faster-testing.md).

Results after the migration (recorded 2026-11-29, main @ b1b797b4): `test:unit`
140 files / 1843 tests in ~38s wall (target ≤ 60s — met); smoke `test:e2e`
38/38 pass in ~110s incl. build (target ≤ 90s — not met, down from ~166s /
55 tests); `src/lib` v8 coverage +3.4pp statements vs. pre-migration with zero
files dropping. Full numbers in the
[completed plan](completed-projects/2026-11-29_faster-testing.md).

## Out of scope

- Visual regression testing
- Broad component coverage — targeted only (pure-display render coverage is
  the `routeSmoke.test.ts` sweep, not per-component tests)
- Exhaustive per-route E2E — the E2E route sweep checks render + no errors on
  the main pages only; all routes get render smoke in Vitest instead
- E2E in CI — everything is run manually via `verify` for now; CI unchanged
