# Proposal: Importer Config Pages

## Why

The main `/importers` page mixes two concerns: listing available importers and editing their configuration inline. As more providers are added, the inline editing machinery (JSON textareas, form/JSON toggles, draft persistence, per-importer reset special-casing) bloats the overview page. IBKR already escaped this by having its own config page at `/importers/ibkr`; the other providers should follow the same pattern for consistency and decluttering.

## What Changes

- **Main `/importers` page simplified**: removed all inline config editing (JSON textareas, form components, Form/JSON toggle, sessionStorage draft persistence, `FORM_IMPORTERS` list). Each importer card now shows only: name, configured status, and action buttons (Configure, Rules, Import file / View data).
- **New config page for N26** at `/importers/n26`: hosts `N26ConfigForm` + JSON toggle, following the IBKR config page pattern.
- **New config page for Scalable** at `/importers/scalable`: hosts `ScalableConfigForm` (includes token paste) + JSON toggle. The existing data view moves to `/importers/scalable/data`.
- **New config page for Enable Banking** at `/importers/enablebanking`: hosts `EnableBankingConfigForm` (includes connect/disconnect bank flow) + JSON toggle. The existing data view moves to `/importers/enablebanking/data` and the OAuth callback to `/importers/enablebanking/callback`.
- **Route segment normalized to importer id**: `enable-banking` → `enablebanking` (matches the importer `id` field, consistent with `scalable`, `ibkr`, `n26`).
- **IBKR config page unchanged**: `/importers/ibkr` already follows the target pattern.
- **BREAKING**: Old URLs `/importers/enable-banking`, `/importers/enable-banking/callback`, and `/importers/scalable` (as data view) are replaced. The `viewRoute` values in importer definitions and the OAuth redirect URI in `enablebanking/api.ts` are updated accordingly.

## Capabilities

### New Capabilities

None. This is a UI routing restructure; no new system behavior is introduced.

### Modified Capabilities

None. Existing specs (e.g. `scalable-importer`) cover functional behavior of the data views, not URL structure. No spec-level requirements change.

## Impact

- `src/lib/importers/ImporterConfigPage.svelte` — new shared component
- `src/routes/importers/+page.svelte` — major simplification (~150 lines removed)
- `src/routes/importers/n26/+page.svelte` — new file
- `src/routes/importers/scalable/+page.svelte` — replaced (becomes config page)
- `src/routes/importers/scalable/data/+page.svelte` — new file (moved from `scalable/+page.svelte`)
- `src/routes/importers/enable-banking/+page.svelte` — deleted
- `src/routes/importers/enable-banking/callback/+page.svelte` — deleted
- `src/routes/importers/enablebanking/+page.svelte` — new file (config)
- `src/routes/importers/enablebanking/data/+page.svelte` — new file (moved data view)
- `src/routes/importers/enablebanking/callback/+page.svelte` — new file (moved callback)
- `src/lib/importers/scalable/scalable.ts` — update `viewRoute` to `/importers/scalable/data`
- `src/lib/importers/enablebanking/enablebanking.ts` — update `viewRoute` to `/importers/enablebanking/data`
- `src/lib/importers/enablebanking/api.ts` — update OAuth redirect URI to `/importers/enablebanking/callback`
