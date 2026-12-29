# Tasks

## 1. Proxy and feasibility

- [x] 1.1 Add `ndcdyn.interactivebrokers.com` to `ALLOWED_HOSTS` in `worker/proxy.ts` (GET only) and extend `tests/unit/proxy.test.ts`: host allowed, POST and DELETE rejected. Verify with `npx vitest run tests/unit/proxy.test.ts`.
- [x] 1.2 Check that neither the Worker nor the Vite middleware logs query strings, and add a test if they could. Verify by reading the code and the test passing.
- [ ] 1.3 With a real token on the dev server, request a statement through `/api/proxy` and note any user-agent, redirect or CORS problem; fix it (e.g. `BROWSER_UA_HOSTS`) or record it in design.md. Verify by a successful `SendRequest` response through the proxy.

## 2. Flex client

- [x] 2.1 Add the `Downloader` type in `src/lib/downloaders/types.ts` (config, secrets, range, injectable `fetch`/`sleep`, `signal`, `onProgress`). Verify with `npm run typecheck` on the file.
- [x] 2.2 Implement the Flex client in `src/lib/downloaders/ibkr/flexDownload.ts`: request, wait, fetch, parse status and error responses, retry while the statement is in progress, cancellation. Verify with `tests/unit/ibkrFlexDownload.test.ts` covering success, rejected status, error code and message, in-progress retry then success, retry cap, wrong root tag, abort, and the `from` date in the URL (default 60 days and custom).
- [ ] 2.3 Confirm the "in progress" error code and the error response shape against a real response and fix the constants and the test fixtures. Verify the fixtures are real-shaped (account IDs and tokens replaced).

## 3. Credentials and staging

- [x] 3.1 Add the device-only `ibkrFlexCredentials` setting with validation, following `enableBankingCredentials`. Verify with a unit test that it is stored device-only and absent from exported importer config.
- [x] 3.2 Add the staging helper for `.cashier/downloads/ibkr/` (date-based name, same-day overwrite, keep newest 10, list, read). Verify with a unit test using the OPFS test double, and that `.cashier/` stays excluded from export and scan (existing tests still pass).

## 4. UI and hand-off

- [x] 4.1 Add a Download action for importers that have a downloader on the Importers page: credentials form, start date, progress stages, cancel, error banner showing the IBKR code and message. Verify with a component test and a manual run on the dev server.
- [x] 4.2 On success, stage the report and open the review through `pendingImport`; reject non-Flex text before review. Verify with a test that nothing is written to the ledger until the review is confirmed, and manually with a real download.
- [x] 4.3 Let the user pick a previously staged report and review it without a download. Verify with a test that no network call is made.

## 5. Docs and final checks

- [x] 5.1 Document the Download action, credentials and staging in `doc/help/importers.md`. Verify the doc steps match what the UI does.
- [ ] 5.2 Ask the user to run `npm run verify` and the e2e tests, and confirm a real end-to-end download and import against their account.

## Workflow follow-up

- Archive the change after review.
- Retire `beans/scripts/dl-ibkr` later, once the Cashier download is trusted.
