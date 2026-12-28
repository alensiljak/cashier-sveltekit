# Tasks

Note: the implementation tasks below were completed and verified in the browser before this change was proposed; they are marked done accordingly. The remaining work is spec-conformance verification.

## 1. Tool service and registration

- [x] 1.1 Create `src/lib/services/webmcp.ts`: feature-detect `document.modelContext` with `navigator.modelContext` fallback, local structural types for the experimental API, JSON round-trip helper, and an idempotent `registerWebMcpTools()`. Verify: `oxfmt` and `oxlint` pass on the file; the app is unchanged in a browser without the API.
- [x] 1.2 Implement the `query_ledger` tool: BQL input schema, non-empty string validation that fails the call without running a query, `ensureLoaded()` before `query()`, `readOnlyHint: true`. Verify: unit test passes and a live `agent-browser webmcp invoke query_ledger` returns ledger columns/rows/errors.
- [x] 1.3 Implement the `list_working_set` tool: returns the working-set records (stable id, origin, transaction details) via the shared store, `readOnlyHint: true`. Verify: unit test passes and a live `agent-browser webmcp invoke list_working_set` returns working-set records (empty list when the set is empty).
- [x] 1.4 Register the tools from `src/routes/+layout.svelte` on mount via dynamic import, without waiting for app initialization. Verify: `agent-browser webmcp list` shows both tools after page load and after navigation.
- [x] 1.5 Add `tests/unit/webmcp.test.ts` covering: no-op without the API, registration with read-only hints, idempotent registration, empty-query rejection, load-before-query ordering, working-set delegation. Verify: `npx vitest run tests/unit/webmcp.test.ts` passes (6 tests).

## 2. Spec-conformance verification

- [x] 2.1 Walk every scenario of the `webmcp-tools` spec delta in the browser against the dev server (demo data loaded): tool discovery, query before/after ledger load, valid and empty queries, empty and populated working set, JSON-serializable results, and repeated calls leaving the working set, book files, and settings unchanged. Verify: each scenario's observed behavior matches its THEN clause; record any mismatch as a fix task here.
- [x] 2.2 Run the full project verification. Verify: `npm run verify` (lint, check, unit tests, e2e tests) passes — run by the user per project convention.

## Workflow follow-up

- Archive this change once verification passes and review is satisfied; the `webmcp-tools` capability spec then lands in `openspec/specs/`.
- Plan mutating tools (e.g. `add_transaction`) as a separate follow-up change with an explicit user-consent design (Settings opt-in plus per-action confirmation), since WebMCP has no built-in consent model for consequential actions.
