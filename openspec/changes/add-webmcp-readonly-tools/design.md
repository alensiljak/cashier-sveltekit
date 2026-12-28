# Design

## Context

Cashier is a local-first PWA: all data lives in the browser (OPFS for book files, IndexedDB for the CRDT working set), and business logic already sits in services (`fullLedgerService` for ledger queries, `getXactStore()` for the working set) that the UI calls. WebMCP is an experimental browser API (W3C Community Group draft; origin trial in Chromium browsers) that lets a page register named tools with JSON schemas and an execute callback, which AI agents in the browser can discover and call. The development browser toolchain (agent-browser) enables WebMCP by default in its Chrome and exposes `webmcp list` / `webmcp invoke` commands, so the single user's own agent can call the tools. See proposal.md for motivation.

## Goals / Non-Goals

**Goals:**

- Expose ledger queries and working-set reads as agent-callable page tools with zero impact on browsers without the API.
- Keep the tool surface a thin wrapper over existing services, so tools cannot drift from UI behavior.
- Make the loop verifiable end-to-end from the development toolchain.

**Non-Goals:**

- Mutating tools (add/edit/delete transactions, sync, backup) — deferred to a follow-up change with an explicit user-consent design.
- Supporting browsers without the Model Context API beyond graceful no-op.
- Any server-side or network component.

## Decisions

### 1. Tools are thin wrappers over existing services

Each tool's execute callback calls the same service the UI uses (`fullLedgerService.ensureLoaded()` + `query()`; `getXactStore().list()`). _Alternative considered:_ a separate agent-facing data path (e.g. an HTTP endpoint). Rejected: the app is local-first with no server, and a parallel path could drift from UI behavior and duplicate authorization logic.

### 2. Feature-detect and no-op; no polyfill

Registration checks `document.modelContext` (current API shape) with a `navigator.modelContext` fallback (older Chromium), and does nothing when neither exists. _Alternative considered:_ bundling the `@w3c/webmcp-polyfill`. Rejected for now: it adds a dependency to mask an absent API, while the whole point is progressive enhancement — unsupported browsers should simply behave as before.

### 3. Registration from the root layout, via dynamic import, without waiting for app init

The root layout already starts optional services with fire-and-forget dynamic imports; WebMCP registration follows that pattern. Tools do not wait for `finishInitialization()` because `query_ledger` loads the ledger on demand itself (the architecture's "load the ledger before reading it" standard) and `list_working_set` resolves the store lazily. _Alternative considered:_ registering after app initialization. Rejected: it would leave tools unavailable on the onboarding page and couples an optional integration to app startup.

### 4. Read-only only; mutating tools deferred

Only `query_ledger` and `list_working_set` are registered, both annotated `readOnlyHint: true`. WebMCP has no built-in consent model for consequential actions, and this is financial data, so write tools need an explicit opt-in design (e.g. a Settings toggle plus per-action confirmation) before they exist. _Alternative considered:_ shipping an `add_transaction` tool now behind a setting. Rejected: consent UX for agents is a design problem of its own and deserves its own change.

### 5. Executors validate inputs; results are JSON round-tripped

JSON Schema describes shape but enforces no authorization, so each execute callback validates its own input (e.g. non-empty BQL string) and throws on invalid input, failing the call without side effects. Results pass through a JSON round-trip so agents always receive JSON-serializable data. Tool descriptions are static text written by us, not page content.

### 6. Local structural types for the experimental API

The Model Context API is not in the TypeScript DOM lib, so the service declares minimal local interfaces (`registerTool`, tool shape) instead of adding a types dependency that may not track the draft.

### 7. Verification through the development toolchain's native WebMCP commands

agent-browser enables WebMCP by default in its locally launched Chrome and provides `webmcp list` / `webmcp invoke`, so acceptance is: tools appear in `webmcp list` on the dev server, `query_ledger` returns real ledger rows, `list_working_set` returns working-set records, and invalid input fails the call. Unit tests cover registration and delegation with a mocked Model Context API.

## Risks / Trade-offs

- [The API is a draft; it may change or never standardize (WebKit opposes it)] → Mitigation: feature-detect with no-op fallback; all WebMCP code isolated in one service module; the spec tracks Cashier's behavior, not the API's exact shape.
- [Any same-origin script can invoke the tools] → Mitigation: read-only tools only; executors validate input; no secrets in schemas, descriptions, or results.
- [Tool results are untrusted input to an agent (prompt injection via data)] → Mitigation: results are structured JSON data; descriptions are static and authored by us; agents are instructed to treat tool output as data.
- [Navigation between pages clears and re-registers tools] → Mitigation: registration runs on every document load from the root layout; agents re-discover after navigation (a transient "tools cleared" state during navigation is expected).

## Migration Plan

None needed — the change is additive and a no-op in browsers without the API. Rollback is removing the dynamic import in `src/routes/+layout.svelte` and deleting `src/lib/services/webmcp.ts`.
