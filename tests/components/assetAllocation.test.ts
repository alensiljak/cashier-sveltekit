/*
    asset-allocation e2e (tests/e2e/critical-journeys.spec.ts "asset allocation
    with demo data"), as a Vitest component test: the /asset-allocation page
    renders the demo book's root asset classes (Equity/Bonds/Cash) as links,
    shows calculated current values (not zero/empty), and does not show the
    "No asset allocation data available" placeholder.

    The worker boundary is backed by the real WASM engine over the demo book,
    so loadFullAssetAllocation computes the same values as in the app. The
    page's real +page.ts load runs — it reads the AA definition from fake OPFS
    (seeded by seedDemoData) and queries the worker mock for current values.
*/
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readable } from 'svelte/store';

vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('$app/paths', async () => (await import('../helpers/renderRoute')).pathsModule());
vi.mock('#lib/services/ledgerWorkerClient', async () =>
	(await import('../helpers/renderRoute')).ledgerWorkerModule()
);
vi.mock('#lib/services/ledgerReload', async () =>
	(await import('../helpers/renderRoute')).ledgerReloadModule()
);
vi.mock('#lib/services/uploadQueue', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/services/uploadQueue')>()),
	scheduleUpload: vi.fn()
}));
vi.mock('#lib/utils/notifier', () => ({
	default: { init: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));
// Real WASM (the AA engine queries through the worker mock); skip only live validation.
vi.mock('#lib/services/rustledger', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/rustledger')>();
	return { ...actual, validateSource: vi.fn(() => ({ errors: [] })) };
});

import { createLedger, ensureInitialized } from '#lib/services/rustledger';
import AssetAllocationPage from '../../src/routes/asset-allocation/+page.svelte';
import { load as aaLoad } from '../../src/routes/asset-allocation/+page';
import { AssetAllocationStore, AssetAllocationLoadedAtStore } from '#lib/data/mainStore';
import { demoLedgerFiles } from '../helpers/demoLedger';
import { seedDemoData, type SeededDemo } from '../helpers/seedDemo';
import {
	ledgerReloadMock,
	ledgerWorkerMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	setRoute,
	stubBrowserGaps
} from '../helpers/renderRoute';

let seeded: SeededDemo;

beforeEach(async () => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	await ensureInitialized();
	seeded = await seedDemoData();
	ledgerReloadMock.reloadLedgerFromOpfs.mockClear();

	// Reset AA stores so the load function runs fresh (not cached from a prior test).
	AssetAllocationStore.set(undefined);
	AssetAllocationLoadedAtStore.set(undefined);

	// the worker boundary serves the demo book through the real WASM engine
	const { files, entry } = demoLedgerFiles(await seeded.store.toBeancount());
	const ledger = createLedger(files, entry);
	ledgerWorkerMock.query.mockImplementation(async (bql: string) => {
		try {
			return ledger.query(bql);
		} catch (e) {
			return { columns: [], rows: [], errors: [String(e)] };
		}
	});
	ledgerWorkerMock.getDirectives.mockImplementation(async () => ledger.getDirectives());
	ledgerWorkerMock.isLoaded = true;
	ledgerWorkerMock.loaded = readable(true);
	ledgerWorkerMock.version = readable(1);
});

afterEach(() => {
	cleanup();
});

describe('asset allocation page (/asset-allocation, demo book)', () => {
	it('renders demo asset classes with calculated current values', async () => {
		setRoute('http://localhost/asset-allocation', {}, '/asset-allocation');

		// Run the real +page.ts load: reads the AA definition from fake OPFS,
		// queries the worker mock (backed by real WASM) for current values.
		const data = await aaLoad();

		const page = render(AssetAllocationPage, { props: { data } });

		// Root asset classes from the demo target are visible as links.
		await waitFor(() => {
			const links = Array.from(page.container.querySelectorAll('a'));
			for (const name of ['Equity', 'Bonds', 'Cash']) {
				const link = links.find((a) => a.textContent?.trim() === name);
				expect(link, `link for "${name}"`).toBeTruthy();
				expect(link!.getAttribute('href')).toContain('/assetclass-detail/');
			}
		});

		// The empty-state placeholder is NOT shown.
		expect(page.container.textContent).not.toContain('No asset allocation data available');

		// The table has rows.
		const rows = page.container.querySelectorAll('table tbody tr');
		expect(rows.length).toBeGreaterThan(0);

		// The Equity row's current-value cell is populated (not zero/empty).
		// AssetClassRow td order: 0:name, 1:target%, 2:current%, 3:diff%,
		// 4:allocated value, 5:current value, 6:difference.
		const equityLink = Array.from(page.container.querySelectorAll('a')).find(
			(a) => a.textContent?.trim() === 'Equity'
		);
		expect(equityLink).toBeTruthy();
		const equityRow = equityLink!.closest('tr')!;
		const cells = equityRow.querySelectorAll('td');
		const currentValueText = cells[5]?.textContent?.trim() ?? '';
		expect(currentValueText).not.toBe('');
		expect(currentValueText).not.toBe('0.00');
	});
});
