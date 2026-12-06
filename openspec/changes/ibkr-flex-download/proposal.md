# Proposal

## Why

The IBKR Flex Query report is fetched today by an external Python script (`beans/scripts/dl-ibkr`, `dl_ibkr.py`) that writes an XML file Cashier then imports by hand. Cashier already has importers (parsers) but no downloaders, so the user must leave the app, run a script and pick the file. The Flex protocol is plain HTTPS, so Cashier can do it itself, and it is the smallest case for a general downloader pattern.

## What Changes

- New downloader concept, separate from importers: an async step that fetches a report and hands the text to the existing importer and review flow. Downloading never writes to the ledger.
- IBKR Flex client in Cashier: `SendRequest` -> wait -> `GetStatement`, with IBKR's error code and message reported to the user, non-`Success` status treated as an error, and retry while the statement is still being generated.
- Downloaded reports are saved under `.cashier/downloads/ibkr/` in OPFS (already excluded from export and scan), so a failed or abandoned import can be retried without calling IBKR again.
- Flex token and query ID stored in device-only settings, never in the synced `importer.ibkr` config.
- Proxy: `ndcdyn.interactivebrokers.com` added to the allowed hosts (GET only).
- Importers page: a "Download" action on the IBKR importer (file import stays), with credentials form, progress and errors, then straight to the review screen.
- Out of scope: N26 / browser-automation downloaders, retiring the Python script (kept as a backup), Enable Banking refactor onto the downloader pattern.

## Capabilities

### New Capabilities

- `ibkr-flex-download`: downloading the IBKR Flex Query report from within Cashier, staging it in OPFS and passing it to the IBKR importer review flow.

### Modified Capabilities

None. The IBKR importer's behaviour does not change.

## Impact

- New code: `src/lib/downloaders/` (downloader type, `ibkr/` Flex client), device-only credential key, staging helper.
- `worker/proxy.ts` (`ALLOWED_HOSTS`) and `tests/unit/proxy.test.ts`.
- Importers page and the IBKR importer entry (UI only); `doc/help/importers.md`.
- No new dependencies. XML status parsing can use `DOMParser`, as `flexXml.ts` does.
- Security: the token travels in the proxy URL query string (IBKR requires `t=`); the proxy must not log it.
- Reference implementation: `beans/import/dl_ibkr.py` (called by `beans/scripts/dl-ibkr`). It stays as a backup until the Cashier download is trusted, then is retired.
