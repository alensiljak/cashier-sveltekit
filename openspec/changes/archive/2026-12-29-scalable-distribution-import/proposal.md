# Proposal: Scalable distribution import

## Why

The Scalable Capital MCP importer (`/importers/scalable`) is a read-only live view: distributions are visible but cannot become ledger transactions, so they must be typed in by hand. Scalable offers no CSV export, and its distribution records carry everything needed for a booking (ISIN, settled amount, currency, stable transaction id) — the data is there, the app just cannot act on it yet.

## What Changes

- Distribution rows in the Scalable data view gain per-row **Match** and **Create** actions.
- **Create** maps the MCP distribution record to a Beancount transaction (cash + income postings, `isin` and Scalable-id metadata) and stages it in the `/tx` editor; nothing is written until the user confirms.
- **Match** searches the recorded ledger (book files + working set, via the WASM ledger's BQL) for the same distribution — exactly by the stored Scalable transaction id, with an ISIN + amount + date fallback — and marks the row as already recorded.
- The Scalable importer configuration gains the account templates needed for the mapping (cash account, distribution/interest income accounts, payee), mirroring the IBKR importer's config.
- Only settled, non-cancelled `DISTRIBUTION` cash transactions are importable in this change; trades, transfers and other transaction types remain view-only.

## Capabilities

### New Capabilities

- `scalable-importer`: turning Scalable Capital MCP distribution records into ledger transactions — record selection, mapping to Beancount postings and metadata, duplicate matching against recorded transactions, and the per-row actions in the data view.

### Modified Capabilities

None. Existing specs (journal rows, xact editor, reports, webmcp tools) are unchanged; the feature reuses them as they are.

## Impact

- `src/lib/importers/scalable/`: new mapping module (`records.ts`), typed transaction-details shape in `api.ts`, extended `ScalableConfig` (`config.ts`), match query helpers.
- `src/routes/importers/scalable/+page.svelte`: per-row Match/Create actions and matched-state display.
- `src/lib/importers/existing.ts`: extended with the shared meta-keyed recorded-transaction lookups (exact by metadata key; ISIN + amount + date fallback, with provider-id and claimed-id exclusions).
- Settings: `importer.scalable` config gains account template fields (synced, no secrets).
- No new dependencies; no changes to the working-set store or the ledger worker.
