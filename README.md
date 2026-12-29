# cashier-sveltekit

Cashier progressive-web-application (PWA) implementation with SvelteKit.

For previous versions of cashier, see [Cashier](https://github.com/alensiljak/cashier) and Cashier-Blazor.

## Introduction

Cashier is a personal finance app. It includes a full Beancount engine running offline on your device.

Architectural decisions and guidelines are documented in [`doc/architecture.md`](doc/architecture.md).

## Palette

```scss
Primary: #076461, Blue Stone
Secondary: #92140c, Sangria
Tertiary: #ffd700, Gold
Surface: #1d1f20, Shark

$colour1: #1d1f20; // dark jungle green
$colour2: #d0cd94; // tan
$colour3: #ffd700; // gold
$colour4: #92140c; // sangria, alt: 09814a spanish viridian
$colour5: #076461; // tropical rain forest
```

## Release

To verify, build and deploy the app to production manually, run:

```sh
npm run release
```

This runs the full verification gate (`npm run verify` — format check, lint,
typecheck, unit and E2E tests) before deploying. To run the suites separately:

```sh
npm test           # unit tests
npm run test:e2e   # E2E tests
```

### Proxy Key

To set the proxy key

```sh
npx wrangler secret put PROXY_KEY
```

### CI/CD

`.github/workflows/ci-deploy.yml` runs lint, type-check and unit tests on every PR and push to `main`.
Deployment to Cloudflare (Workers static assets, configured in `wrangler.jsonc`) does **not** happen
automatically — trigger it manually from the Actions tab (`CI & Deploy` workflow → "Run workflow"),
which re-runs the tests first, then deploys. It authenticates via the `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` repository secrets (Settings → Secrets and variables → Actions) rather than a
local login — create the token in the Cloudflare dashboard (My Profile → API Tokens → "Edit Cloudflare
Workers" template); the account ID is shown on the Workers & Pages overview. The manual
`npm run deploy` / `npm run release` scripts still work locally with a `wrangler login` session or a
local `CLOUDFLARE_API_TOKEN`. Run `npm run build` first — `deploy` only uploads `build/`.

## Development

To use a yet-unpublished version of rustledger, compile the WASM and reference with

```json
d:/src/rustledger/crates/rustledger-wasm/pkg
```

## Related Projects

- RustLedger, [repo](https://github.com/rustledger/rustledger/)
- Beancount
- Ledger-CLI
