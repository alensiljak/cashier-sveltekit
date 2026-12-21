/**
 * Critical-journey smoke tests, run against a production build with fresh
 * OPFS/IndexedDB per test. Every test starts from the built-in demo book so
 * pages are exercised with real data, and fails on any uncaught page error
 * or console error (see fixtures.ts).
 *
 * Other data-dependent flows (import, sync, backup/restore round-trips) live
 * in their own specs. The asset-allocation data test moved to Vitest
 * (tests/components/assetAllocation.test.ts).
 */
import { expect, test } from './fixtures';

test.describe('app shell', () => {
	test('home page loads with toolbar and quick-entry FAB', async ({ demoPage: page }) => {
		await expect(page.getByText('Cashier', { exact: true }).first()).toBeVisible();
		await expect(page.locator('button.btn-circle.btn-xl')).toBeVisible();
	});

	test('quick-entry FAB navigates to quick entry', async ({ demoPage: page }) => {
		await page.getByRole('button', { name: 'Add', exact: true }).click();

		await expect(page).toHaveURL(/\/tx\/quick-entry/);
	});
});

/**
 * Route sweep: a representative sample of pages, each opening with demo data,
 * showing its toolbar title and some content from the demo book (`expected`),
 * and raising no console/page errors in a real browser.
 *
 * Kept to pages with distinct browser-API or rendering concerns. The full
 * ~110-route render sweep lives in Vitest (tests/components/routeSmoke.test.ts);
 * data correctness for reports/lists is covered by unit/integration tests.
 * Trimmed pages (pure display, covered above): /accounts, /payees, /commodities,
 * /securities, /budget, /search, /reports, /reports/income-statement,
 * /reports/trial-balance, /reports/net-worth, /reports/expenses,
 * /reports/portfolio-returns, /forecast-settings, /scheduled-xacts, /favourites.
 */
const pages: { path: string; title: string; expected?: string | RegExp }[] = [
	// Core data path: CRDT store + WASM query through the real Worker.
	{ path: '/journal', title: 'Device Journal' },
	// Representative financial report: WASM query + table rendering.
	{ path: '/reports/balance-sheet', title: 'Balance Sheet', expected: /Assets/ },
	// Heaviest browser-API page: OPFS, proxy fetch, canvas, dialogs.
	{ path: '/prices/download', title: 'Price Download' },
	// OPFS + async load patterns (form disabled until loaded).
	{ path: '/settings', title: 'Settings' }
];

test.describe('pages render with demo data', () => {
	for (const { path, title, expected } of pages) {
		test(path, async ({ demoPage: page }) => {
			await page.goto(path);

			await expect(page.locator('.navbar p.font-bold', { hasText: title })).toBeVisible();
			if (expected) {
				await expect(page.getByText(expected).first()).toBeVisible();
			}
		});
	}
});
