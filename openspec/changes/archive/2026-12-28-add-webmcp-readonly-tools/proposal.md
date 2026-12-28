# Proposal

## Why

Cashier is a single-user local-first app, so exposing its data to browser AI agents (WebMCP) only pays off if the user's own agent can actually call the tools. The browser automation toolchain used for development (agent-browser) speaks WebMCP natively, which closes that loop: an agent can query the ledger and read the working set through Cashier's own services instead of automating the DOM. This change formalizes the read-only tool surface that was already prototyped, so the feature is specified, testable, and tracked; write tools are deliberately out of scope here and need a separate consent design.

## What Changes

- Add a `webmcp` service (`src/lib/services/webmcp.ts`) that feature-detects the experimental browser Model Context API (`document.modelContext`, falling back to `navigator.modelContext`) and registers Cashier's page tools. Browsers without the API are unaffected (no-op).
- Register two read-only page tools, both annotated `readOnlyHint: true`:
  - `query_ledger` — run a BQL query against the loaded ledger (book files plus the device working set) via `fullLedgerService`, loading the ledger on demand first.
  - `list_working_set` — list the device working-set transactions via `getXactStore().list()`.
- Register the tools from the root layout on mount, via dynamic import, without waiting for app initialization.
- Tool executors validate their own inputs (JSON Schema describes shape, not authorization) and return JSON-serializable results.
- Add unit tests for registration behavior and tool delegation.

Note: the read-only tool slice was implemented and verified in the browser before this proposal existed. This change records and specifies that behavior; the tasks include re-verifying it against this spec.

## Capabilities

### New Capabilities

- `webmcp-tools`: Cashier's exposure of read-only page tools to browser AI agents via the experimental WebMCP Model Context API — registration behavior, the `query_ledger` and `list_working_set` tools, and their input validation and read-only guarantees.

### Modified Capabilities

None. No existing capability's requirements change; the tools wrap existing services without altering their behavior.

## Impact

- New file: `src/lib/services/webmcp.ts` (tool definitions and registration).
- Modified: `src/routes/+layout.svelte` (registers tools on mount via dynamic import).
- New tests: `tests/unit/webmcp.test.ts`.
- No new dependencies; no changes to the ledger worker, CRDT stores, or any existing service. Write/mutating tools are explicitly out of scope (future change, requires a user-consent design).
