# Cashier

Cashier is a mobile assistant for Beancount personal finance management, implemented as a PWA using Svelte and DaisyUI frameworks.

Contents:

- [Cashier](#cashier)
  - [Projects](#projects)
  - [Usage Scenarios](#usage-scenarios)
    - [Mobile App](#mobile-app)
      - [Desktop App](#desktop-app)
  - [Architecture](#architecture)
  - [Dev Server](#dev-server)
  - [Demo Data](#demo-data)
  - [Testing](#testing)
  - [Tools](#tools)

## Projects

- Project plans and docs are stored in the `/doc/` folder.
  - Completed project docs are in `/doc/completed-projects/`.

## Usage Scenarios

### Mobile App

- balance overview
- quick transaction entry. Stored in the working-set store (a CRDT document in IndexedDB).
- import/sync Beancount files into local storage (OPFS)

#### Desktop App

- detailed review, analysis, reports
- sorting transactions from the working set (exported from the app) into appropriate beancount files

## Architecture

See [`/doc/architecture.md`](/doc/architecture.md) for the app's architecture, WASM integration, key directories, and other architectural decisions.

## Dev Server

- The local dev server is running at `http://localhost:5173/`. It is started and managed by the user.

## Demo Data

- A fresh install/cleared site data (OPFS and IndexedDB) lands on `/onboarding`. When testing in a browser (e.g. via `agent-browser` against `http://localhost:5173/`), pick **"Try demo data"** there, or go to **Settings → Demo Data → Load demo data** if the app is already initialized — otherwise every page renders blank and you're not exercising real behavior.
- Demo content (`src/lib/demo/fixtures/*`) is read-only reference data written into `cashier-demo/` in OPFS by `demoDataService.ts`; it is never a substitute for the working-set store, which stays the only place the app writes new transactions to.
- If the demo book is missing an account, commodity, price, or scenario needed to exercise the feature you're testing, do not hand-edit OPFS to patch around it — report the specific gap back so the fixtures in `src/lib/demo/fixtures/` can be extended for future dev and end-user use.

## Testing

- Do not run e2e tests after every change. Leave these to the user and notify them what needs to be executed. Do not spend tokens and time on this unless asked to.
- Run relevant unit (includes component) tests after code modifications.

## Tools

- do not commit changes with git in the main workspace unless specifically asked to. Commit when working in worktrees.
- `node` and `npm` are is available through `mise`.
- `npm` is the package manager to use.
- Use ripgrep (`rg`) CLI for fast text search across text files. Prefer over `grep`.
- For running Python code, use `uv run`.
- Agent shells (e.g. Vibe's bash tool) run pwsh without the user profile, so mise is never activated there; `node`, `npm`, and `agent-browser` resolve through `mise exec` shims in `~/.local/bin/`.
- The first `agent-browser open` of a session must run as a background process: the headed Chrome inherits the console pipe, so a foreground call completes its work but never exits. Do not stop that background process — doing so kills its Chrome. All subsequent `agent-browser` commands return normally.
- Use `agent-browser` CLI to run the browser.
- **Formatting**: `oxfmt` (with Prettier as fallback for `.svelte` files via `prettier-plugin-svelte`).
- **Linting**: `oxlint` for JS/TS; `eslint-plugin-svelte` via ESLint for Svelte templates.
- **Unit tests**: Vitest — `npm test` (watch mode: `npm run test:watch`)
- **E2E tests**: Playwright — `npm run test:e2e`
- Run `npm run format` to format, `npm run lint` to lint, `npm run typecheck` to type-check (svelte-check + TypeScript).
- The user runs verification (`npm run verify` — format check, lint, typecheck, unit tests, e2e tests) themselves. Do not run full test suites, lint, or type-check after every edit; only run a narrowly-targeted check (e.g. one test file, `lsp diagnostics` on the file you touched) when you need to verify a specific change, and let the user run `npm run verify` for overall confidence. Remind the user to run the tests if the code change would require the verification.
