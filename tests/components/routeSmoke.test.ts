/*
    Route render smoke: every +page.svelte under src/routes renders in jsdom
    against the seeded demo book, in a single shared context (one demo
    activation per test run; the test loops all routes inside one test so
    OPFS/IndexedDB/settings stay put). Per-route failures are collected and
    asserted at the end, so one broken page doesn't hide the others.

    This is pure render smoke — no interaction, no content assertions. The
    real-browser route sweep for a representative sample of pages (distinct
    browser-API/rendering concerns) stays in E2E
    (tests/e2e/critical-journeys.spec.ts); BQL/data assertions live in the
    demo-book integration tests (tests/unit/demoBookFlows.integration.test.ts).

    Ledger access is mocked at the LedgerWorkerClient boundary, but the mock
    is backed by the real WASM engine over the demo book (createLedger over
    demoLedgerFiles), and +page.ts load functions run for real, so pages render
    with the same data and props they'd get in the app.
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
// Real WASM (the store parses through it, and the worker mock queries it);
// only skip the debounced live-validation call.
vi.mock('#lib/services/rustledger', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/rustledger')>();
	return { ...actual, validateSource: vi.fn(() => ({ errors: [] })) };
});

import { createLedger, ensureInitialized } from '#lib/services/rustledger';
import appService from '#lib/services/appService';
import { listScx } from '#lib/services/scxService';
import { AssetAllocationStore, xact, xactId } from '#lib/data/mainStore';
import { get } from 'svelte/store';
import { demoLedgerFiles } from '../helpers/demoLedger';
import { seedDemoData, type SeededDemo } from '../helpers/seedDemo';
import {
	appState,
	ledgerReloadMock,
	ledgerWorkerMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	setRoute,
	stubBrowserGaps
} from '../helpers/renderRoute';

// Lazily imported page components and their load functions, keyed by file path.
const pageModules = import.meta.glob('../../src/routes/**/+page.svelte');
const loadModules = import.meta.glob('../../src/routes/**/+page.ts');

/** Static param values for the parameterized routes (values from the demo book). */
const ROUTE_PARAMS: Record<string, Record<string, string>> = {
	'/accounts/account-xacts/[accountName]': { accountName: 'Expenses:Groceries' },
	'/payees/payee-xacts/[payeeName]': { payeeName: 'Acme Corp' },
	'/accounts/groups/[index]': { index: '0' },
	'/export/[dataType=exportType]': { dataType: 'journal' },
	'/help/[topic]': { topic: 'getting-started' },
	'/prices/providers/[id]': { id: 'ecb-frankfurter' }
};

/** Turns a route id (`/accounts/account-xacts/[accountName]`) into a URL. */
function buildUrl(routeId: string, params: Record<string, string>): string {
	const segs = routeId
		.split('/')
		.filter(Boolean)
		.map((seg) => {
			const optional = seg.match(/^\[\[(\w+)\]\]$/);
			if (optional) return params[optional[1]] ? encodeURIComponent(params[optional[1]]) : null;
			const required = seg.match(/^\[(\w+)(=[^\]]+)?\]$/);
			if (required) return encodeURIComponent(params[required[1]] ?? '');
			return seg;
		})
		.filter((s): s is string => s !== null);
	return '/' + segs.join('/');
}

/** Route id for a glob key like `../../src/routes/accounts/+page.svelte`. */
function routeIdOf(file: string): string {
	const id = file.replace(/^.*src\/routes\//, '').replace(/\/?\+page\.(svelte|ts)$/, '');
	return id ? `/${id}` : '/';
}

let seeded: SeededDemo;
let ledger: ReturnType<typeof createLedger>;

beforeEach(async () => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	await ensureInitialized();
	seeded = await seedDemoData();
	// seeding itself fires a reload; clear afterwards
	ledgerReloadMock.reloadLedgerFromOpfs.mockClear();

	// the worker boundary serves the demo book through the real WASM engine
	const { files, entry } = demoLedgerFiles(await seeded.store.toBeancount());
	ledger = createLedger(files, entry);
	const q = (bql: string) => {
		try {
			return ledger.query(bql);
		} catch (e) {
			return { columns: [] as string[], rows: [] as unknown[][], errors: [String(e)] };
		}
	};
	ledgerWorkerMock.query.mockImplementation(async (bql: string) => q(bql));
	ledgerWorkerMock.getDirectives.mockImplementation(async () => ledger.getDirectives());
	ledgerWorkerMock.getCommodityDirectives.mockImplementation(async () =>
		(ledger.getDirectives() as { type: string; currency: string; meta: unknown }[])
			.filter((d) => d.type === 'commodity')
			.map((d) => ({ currency: d.currency, meta: d.meta }))
	);
	ledgerWorkerMock.getErrors.mockImplementation(async () => ledger.getErrors());
	ledgerWorkerMock.getAllAccounts.mockImplementation(async () => {
		const r = q('SELECT account, currencies from #accounts where close is null ORDER BY account');
		const ai = r.columns.indexOf('account');
		const ci = r.columns.indexOf('currencies');
		return ((r.rows ?? []) as unknown[][]).map((row) => ({
			name: String(row[ai] ?? ''),
			currencies: (row[ci] as string[]) ?? []
		}));
	});
	ledgerWorkerMock.isLoaded = true;
	ledgerWorkerMock.loaded = readable(true);
	ledgerWorkerMock.version = readable(1);

	// pages that act on "the current" transaction/schedule get a real one
	const entries = await seeded.store.list();
	xact.set(entries[0].xact);
	xactId.set(entries[0].id);

	// asset-class pages read AssetAllocationStore, normally populated by the
	// /asset-allocation load — run it once so /assetclass-detail/[name] finds classes
	const aaLoad = loadModules['../../src/routes/asset-allocation/+page.ts'] as
		| (() => Promise<{ load?: (ctx: never) => Promise<unknown> }>)
		| undefined;
	if (aaLoad) await (await aaLoad()).load?.({} as never);
});

afterEach(() => {
	cleanup();
	xact.set(undefined as never);
	xactId.set(undefined);
});

describe('route render smoke (all +page.svelte routes, demo book)', () => {
	it(
		'every route renders without throwing and produces content',
		{ timeout: 180_000 },
		async () => {
			const scxId = (await listScx())[0]?.id;
			const failures: string[] = [];

			const routes = Object.entries(pageModules)
				.map(([file, load]) => ({ routeId: routeIdOf(file), file, load }))
				.sort((a, b) => a.routeId.localeCompare(b.routeId));

			expect(routes.length).toBeGreaterThan(100); // sanity: the glob really swept the routes

			for (const { routeId, file, load } of routes) {
				const params: Record<string, string> = { ...ROUTE_PARAMS[routeId] };
				if (routeId === '/scx-actions/[id]') {
					if (!scxId) {
						failures.push(`${routeId}: no scheduled transaction in the demo book to open`);
						continue;
					}
					params.id = scxId;
					await appService.loadScheduledXact(scxId);
				}
				if (routeId === '/assetclass-detail/[name]') {
					// the load matches on AssetClass.fullname (colon-joined, e.g. "Allocation:Equity")
					const classes = get(AssetAllocationStore) ?? [];
					params.name = classes[0]?.fullname ?? '';
					if (!params.name) {
						failures.push(`${routeId}: AssetAllocationStore empty after /asset-allocation load`);
						continue;
					}
				}
				try {
					const url = buildUrl(routeId, params);
					setRoute(url, params, routeId);

					// run the route's real +page.ts load (if any) and pass its data prop
					const loadKey = file.replace(/\+page\.svelte$/, '+page.ts');
					const loadFn = loadModules[loadKey] as
						| (() => Promise<{ load?: (ctx: never) => Promise<unknown> }>)
						| undefined;
					let data: unknown;
					if (loadFn) {
						const mod = await loadFn();
						if (mod.load) {
							data = await mod.load({
								params,
								url: new URL(url, 'http://localhost'),
								route: { id: routeId },
								fetch: globalThis.fetch,
								depends: () => {},
								parent: async () => ({})
							} as never);
						}
					}
					// SvelteKit exposes the load result as page.data — mirror that in the mock
					appState.page.data = (data ?? {}) as Record<string, unknown>;

					const mod = (await load()) as { default: Parameters<typeof render>[0] };
					const page = render(mod.default, { props: data === undefined ? {} : { data } });
					await waitFor(() => {
						expect(page.container.textContent?.trim().length ?? 0).toBeGreaterThan(0);
					});
					page.unmount();
				} catch (e) {
					failures.push(`${routeId}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
				} finally {
					cleanup();
				}
			}

			expect(failures).toEqual([]);
		}
	);
});
