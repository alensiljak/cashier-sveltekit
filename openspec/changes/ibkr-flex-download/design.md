# Design

## Context

See proposal.md for motivation. Today `src/lib/importers/` holds pure parsers (`Importer`: `identify`, `extract`), plus `source: 'api'` importers (Scalable, Enable Banking) that fetch live data with their own routes. The Python reference is `beans/import/dl_ibkr.py`: `SendRequest?v=3&t&q&from` returns `FlexStatementResponse` (`Status`, `ReferenceCode`); after ~5 s `GetStatement?v=3&q=<ref>&t&from` returns the report XML or an error response.

Constraints: the app is a PWA, so all third-party calls go through `/api/proxy` (`worker/proxy.ts`, closed host lists). `.cashier/` in OPFS is internal and already excluded from export and scan. Device-only settings exist for secrets (`enableBankingCredentials` pattern). The `Importer` interface is documented as pure and synchronous.

## Goals / Non-Goals

**Goals:**

- A reusable downloader shape that the IBKR client fits, without changing `Importer`.
- IBKR download testable without network or real delays.

**Non-Goals:**

- Browser-automation downloaders (N26), a scheduler, background downloads.
- Moving Enable Banking onto the downloader type.
- Changing IBKR parsing, dedup or the review screen.

## Decisions

- **Separate `Downloader` type in `src/lib/downloaders/`**, linked to an importer by `importerId`. Alternative: add `download()` to `Importer`. Rejected: it would break the "pure, sync, worker-safe" contract and force secrets and I/O into every importer. The seam is the report text.
- **Contract:** `download(config, secrets, { from }, { signal, onProgress, fetch, sleep }) => { filename, text }`. Injectable `fetch` and `sleep` make tests instant. The downloader returns text and does not save it; the caller stages it.
- **Flex protocol:** step 1 requires `Status=Success` and a `ReferenceCode`. Step 2 loops: if the response root is `FlexStatementResponse` with an `ErrorCode`, code 1019 (generation in progress) is retried after a delay up to a fixed attempt cap, any other code fails with its message. A response not starting with `FlexStatementResponse` is the report. Status XML is parsed with `DOMParser`, as `flexXml.ts` does. The error codes are recalled from IBKR's documentation, not yet checked against a live response; confirm during implementation.
- **Staging:** `.cashier/downloads/ibkr/ibkr-flex-<yyyy-MM-dd>.xml`, same-day downloads overwrite. Keep the newest N files (N = 10, a constant). Alternative: keep only the latest. Rejected: several recent copies are cheap and help when an import is retried.
- **Hand-off:** the staged text goes through the existing `pendingImport` mechanism the file picker uses, then the review route. The importer is chosen by `identify`, so a wrong response fails before review.
- **Credentials:** a new device-only key `ibkrFlexCredentials` `{ token, queryId }`, validated on save. Not in the `IbkrConfig`, which is synced and exported as plain text.
- **Proxy:** add `ndcdyn.interactivebrokers.com` to `ALLOWED_HOSTS` only. No `POST_HOSTS`, bearer or key lists. The token is a query parameter because IBKR offers no header form; the client builds the URL, the proxy forwards it.
- **UI:** the IBKR importer stays `source: 'file'`; the Importers page shows an additional Download action for importers that have a downloader.

## Risks / Trade-offs

- [Token in the proxy URL may be logged by the Worker, Vite middleware or Cloudflare] → check the proxy's logging in this change; add a test that the proxy does not log query strings; the token can be revoked in IBKR Account Management.
- [IBKR may reject proxy traffic (user agent, IP) or block cross-site fetches] → verify with a real token before building the UI; `BROWSER_UA_HOSTS` is the existing remedy for user-agent rejection.
- [Flex rate limits] → staged reports allow re-import without re-download; the retry cap is small.
- [A fixed wait/retry policy may be wrong for large statements] → delay and attempts are constants in one place.
- [Error codes unverified] → unknown codes fail with IBKR's own message, so the worst case is no retry, not a wrong result.

## Open Questions

- Should the number of kept reports be a setting? Start with a constant.
