# Design

## Context

The main `/importers` page currently handles inline config editing for n26, scalable, and enablebanking, while IBKR already has a dedicated config page at `/importers/ibkr`. The inline editing machinery on the main page includes: JSON textareas, form components (`ScalableConfigForm`, `EnableBankingConfigForm`), a Form/JSON toggle, sessionStorage draft persistence, and per-importer reset logic with special cases (Enable Banking consent revocation, Scalable auth clearing). See proposal.md for motivation.

Key constraints:
- The IBKR config page (`src/routes/importers/ibkr/+page.svelte`) is the established pattern to follow.
- API importers (scalable, enablebanking) have `viewRoute` pointing to their data views; these routes must move when config takes over `/importers/{id}`.
- The Enable Banking OAuth callback URL is registered with the Enable Banking Control Panel; changing it requires updating both the code and the registered redirect URI.
- The `trackOrigin` helper (`src/lib/importers/navigation.ts`) exists for returning to the referring page without stale history entries.

## Goals / Non-Goals

**Goals:**
- All importer config pages live at `/importers/{id}`, following the IBKR pattern.
- API importer data views move to `/importers/{id}/data`.
- Route segments match importer `id` values exactly (`enablebanking`, not `enable-banking`).
- Main `/importers` page is reduced to a simple list with links — no inline editing.
- Config pages share a common layout to avoid duplicating the form/JSON toggle, save/cancel/reset button row, and confirm dialog.

**Non-Goals:**
- Changing any importer's config schema or form fields.
- Changing the behavior of data views (scalable data, enable-banking data).
- Adding a form-based editor for N26 (JSON-only is acceptable).
- Backward-compatible redirects from old URLs (old bookmarks will 404).

## Decisions

### 1. Route structure: config at `/importers/{id}`, data at `/importers/{id}/data`

**Chosen**: Config pages at `/importers/{id}`; API data views at `/importers/{id}/data`.

**Alternatives considered**:
- Config at `/importers/{id}/config`, data stays at `/importers/{id}` — rejected because the user explicitly asked for config pages "at the same path" (i.e., `/importers/{id}`), matching the existing IBKR pattern.
- Config at `/importers/{id}`, data at `/importers/{id}` with tabs — rejected because it conflates two distinct concerns on one page and doesn't declutter.

**Rationale**: IBKR already uses `/importers/ibkr` for config. Extending this pattern to all providers is consistent and predictable. Data views get a clear sub-route.

### 2. Route segment uses importer `id` verbatim

**Chosen**: `enablebanking` (not `enable-banking`), matching `id: 'enablebanking'` in the importer definition.

**Alternatives considered**:
- Keep `enable-banking` — rejected because it's inconsistent with the other three (`n26`, `ibkr`, `scalable` all match their ids exactly).

**Rationale**: One canonical naming scheme. The importer `id` is the stable key used for config lookup; the route should mirror it.

### 3. Shared `ImporterConfigPage` component

**Chosen**: Extract a shared Svelte component that encapsulates the common config-page pattern: load config on mount, Form/JSON toggle, textarea for JSON mode, slot for the form component, Save/Cancel/Load defaults/Reset buttons, error display, and reset confirmation dialog.

**Alternatives considered**:
- Copy the IBKR page for each provider — rejected because it triples ~130 lines of near-identical code and makes future changes (e.g., adding a new button) require editing four files.
- Fully generic page driven by importer metadata — rejected because each provider has unique extra actions (Scalable token paste, Enable Banking connect/disconnect) that don't fit a purely metadata-driven approach.

**Rationale**: The common 80% (layout, state management, button row) is shared; the unique 20% (form component, extra action buttons) is injected via slots/props. This matches the existing codebase style of focused, composable components.

### 4. Main page retains quick actions, drops editing

**Chosen**: The main page keeps: importer name, configured indicator, Configure link, Rules link (with count), Import file button (file importers), View data link (API importers), and `IbkrDownload` for IBKR. All editing state, draft persistence, form imports, and reset logic move to the config pages.

**Rationale**: The main page becomes a true overview/launcher. Quick actions that don't involve editing config (import a file, view data, download from IBKR) stay accessible without navigation.

### 5. Scalable token paste moves to Scalable config page

**Chosen**: The token paste UI (currently part of the inline `ScalableConfigForm` usage on the main page) moves to `/importers/scalable`. The scalable data view (`/importers/scalable/data`) shows a "not connected" message linking to the config page when auth is missing.

**Rationale**: Token paste is a configuration action; it belongs with the rest of the Scalable configuration.

### 6. Enable Banking connect/disconnect moves to Enable Banking config page

**Chosen**: The bank connect flow (application ID + private key paste, bank selection, OAuth redirect) and disconnect (consent revocation) move to `/importers/enablebanking`. The data view (`/importers/enablebanking/data`) links to the config page when not connected.

**Rationale**: Same as Scalable — connection management is configuration.

### 7. OAuth callback route moves with the data view

**Chosen**: Callback moves from `/importers/enable-banking/callback` to `/importers/enablebanking/callback`. The redirect URI construction in `enablebanking/api.ts` is updated.

**Rationale**: The callback is part of the Enable Banking connection flow, which lives under the config page's route tree. Keeping it under `/importers/enablebanking/` is consistent.

**Risk**: The old redirect URI is registered with Enable Banking. The new one must be registered before deploying, or the OAuth flow will fail. This is a deployment coordination step, not a code issue.

## Risks / Trade-offs

- **[Old bookmarks 404]** → Acceptable; this is a personal finance app, not a public web service. The main `/importers` page provides navigation to all new locations.
- **[OAuth redirect URI change requires re-registration]** → Document in tasks; update `enablebanking/api.ts` and re-register with Enable Banking Control Panel before deploying.
- **[Shared component adds abstraction]** → Mitigated by keeping the component focused on layout/state, with provider-specific behavior injected via slots. If the abstraction proves wrong, inlining is straightforward.
- **[Code duplication between config pages and main page reset logic]** → The main page loses all reset logic; reset moves entirely to config pages. No duplication.

## Migration Plan

1. Create the shared `ImporterConfigPage` component.
2. Create new config pages (`n26`, `scalable`, `enablebanking`) using the shared component.
3. Move data views to `/importers/{id}/data` sub-routes.
4. Move the OAuth callback to `/importers/enablebanking/callback`.
5. Update `viewRoute` in `scalable.ts` and `enablebanking.ts`.
6. Update the redirect URI in `enablebanking/api.ts`.
7. Simplify the main `/importers` page.
8. Delete old route files (`enable-banking/`).
9. Re-register the OAuth redirect URI with Enable Banking.

Rollback: revert the commit; old routes and inline editing are restored. No data migration is needed — config storage keys are unchanged (still keyed by importer `id`).

## Open Questions

None. The routing structure, component sharing approach, and migration path are all determined by the existing IBKR pattern and the user's explicit request.
