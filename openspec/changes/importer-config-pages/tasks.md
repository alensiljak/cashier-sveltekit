# Tasks

## 1. Shared Config Page Component

- [ ] 1.1 Create `src/lib/importers/ImporterConfigPage.svelte` — shared component encapsulating the config-page pattern: load config on mount, Form/JSON toggle, JSON textarea, slot for form component, slot for extra action buttons, Save/Cancel/Load defaults/Reset button row, error display, and reset ConfirmDialog. Verify the component compiles without errors (`npm run typecheck`).

## 2. N26 Config Page

- [ ] 2.1 Create `src/routes/importers/n26/+page.svelte` using `ImporterConfigPage` with JSON-only mode (no form component). Verify the page loads at `/importers/n26` and saves/loads config correctly.

## 3. Scalable Config Page and Data View Move

- [ ] 3.1 Create `src/routes/importers/scalable/+page.svelte` as the config page using `ImporterConfigPage` with `ScalableConfigForm`, including the token paste UI (moved from the main page's inline editing).
- [ ] 3.2 Move the existing data view from `src/routes/importers/scalable/+page.svelte` to `src/routes/importers/scalable/data/+page.svelte`. Update internal links (e.g., "Go to Importers" → "Go to Configuration" pointing to `/importers/scalable`).
- [ ] 3.3 Update `viewRoute` in `src/lib/importers/scalable/scalable.ts` from `/importers/scalable` to `/importers/scalable/data`.
- [ ] 3.4 Verify scalable config page saves/loads config and token paste works; verify data view loads at `/importers/scalable/data` and the scalable unit tests still pass (`npx vitest run tests/unit/scalableAuth.test.ts tests/unit/scalableMatch.test.ts tests/unit/scalableRecords.test.ts tests/unit/scalableMcp.test.ts`).

## 4. Enable Banking Config Page, Data View, and Callback Move

- [ ] 4.1 Create `src/routes/importers/enablebanking/+page.svelte` as the config page using `ImporterConfigPage` with `EnableBankingConfigForm`, including the connect/disconnect bank flow (application ID + private key paste, bank selection, OAuth redirect, consent revocation — moved from the main page's inline editing and reset logic).
- [ ] 4.2 Move the existing data view from `src/routes/importers/enable-banking/+page.svelte` to `src/routes/importers/enablebanking/data/+page.svelte`. Update internal links (e.g., "Go to Importers" → "Go to Configuration" pointing to `/importers/enablebanking`).
- [ ] 4.3 Move the OAuth callback from `src/routes/importers/enable-banking/callback/+page.svelte` to `src/routes/importers/enablebanking/callback/+page.svelte`. Update the redirect target inside the callback page.
- [ ] 4.4 Update `viewRoute` in `src/lib/importers/enablebanking/enablebanking.ts` from `/importers/enable-banking` to `/importers/enablebanking/data`.
- [ ] 4.5 Update the OAuth redirect URI construction in `src/lib/importers/enablebanking/api.ts` from `/importers/enable-banking/callback` to `/importers/enablebanking/callback`.
- [ ] 4.6 Update `tests/unit/enableBankingApi.test.ts` to use the new callback URL `/importers/enablebanking/callback`.
- [ ] 4.7 Delete the old route directory `src/routes/importers/enable-banking/`.
- [ ] 4.8 Verify enablebanking config page saves/loads config and connect flow initiates; verify data view loads at `/importers/enablebanking/data`; verify enablebanking unit tests pass (`npx vitest run tests/unit/enableBankingApi.test.ts tests/unit/enableBankingAuth.test.ts tests/unit/enableBankingConnection.test.ts tests/unit/enableBankingJwt.test.ts tests/unit/enableBankingRecords.test.ts tests/unit/enableBankingSessions.test.ts`).

## 5. Simplify Main Importers Page

- [ ] 5.1 Rewrite `src/routes/importers/+page.svelte` to remove all inline config editing: delete `editingId`, `editorText`, `jsonMode`, `formKey`, `FORM_IMPORTERS`, draft persistence (`DRAFT_KEY`, `saveDraft`), `edit()`, `draftConfig()`, `showForm()`, `save()`, `askReset()`, `reset()`, `disconnectBanks()`, and all form component imports. Each importer card retains: name, configured status, Configure link (to `/importers/{id}`), Rules link (with count), Import file button (file importers), View data link (API importers via `viewRoute`), and `IbkrDownload` for IBKR.
- [ ] 5.2 Verify the main page loads at `/importers`, shows all four importers with correct Configure links, and the file picker flow still works for file importers.

## 6. Update IBKR Config Page (if needed)

- [ ] 6.1 Optionally refactor `src/routes/importers/ibkr/+page.svelte` to use the shared `ImporterConfigPage` component for consistency. If the shared component doesn't fit IBKR's needs cleanly, leave the IBKR page as-is. Verify the IBKR config page still works at `/importers/ibkr`.

## 7. Integration Verification

- [ ] 7.1 Run `npm run typecheck` and verify no type errors.
- [ ] 7.2 Run the full unit test suite (`npm test`) and verify all tests pass.
- [ ] 7.3 Start the dev server and manually verify: main page lists all importers with working Configure links; each config page loads, edits, and saves; scalable data view works at `/importers/scalable/data`; enablebanking data view works at `/importers/enablebanking/data`; file import flow works from the main page.
- [ ] 7.4 Re-register the new OAuth redirect URI (`/importers/enablebanking/callback`) with the Enable Banking Control Panel before deploying.
