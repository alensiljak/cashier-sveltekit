/*
    Shared harness for component/page tests that import SvelteKit's `$app/*`
    modules under Vitest/jsdom, plus the standard mocks for the services a
    page touches at the boundary (ledger worker client, ledger reload).

    vi.mock is per test file, so each test file registers the mocks with the
    factories exported here, e.g. from tests/components/ or tests/unit/:

        vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
        vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
        vi.mock('#lib/services/ledgerWorkerClient', async () => (await import('../helpers/renderRoute')).ledgerWorkerModule());
        vi.mock('#lib/services/ledgerReload', async () => (await import('../helpers/renderRoute')).ledgerReloadModule());

    The factories resolve through a dynamic import, so no vi.hoisted juggling is
    needed; the underlying state objects (appState, navigationMock, ...) are
    plain module exports the test can then drive with setRoute()/resetAppMocks().

    Decision (faster-testing plan, gap 2): component tests mock at the
    LedgerWorkerClient boundary — the no-op `Worker` stub in tests/setup.ts
    means the real client's promises would never settle.
*/
import { vi } from 'vitest';
import { readable } from 'svelte/store';

/** Mutable stand-in for `$app/state`'s `page` (and friends). Set before render. */
export const appState = {
	page: {
		url: new URL('http://localhost/'),
		params: {} as Record<string, string>,
		route: { id: null as string | null },
		data: {} as Record<string, unknown>,
		form: undefined as unknown,
		status: 200,
		error: null as unknown
	},
	navigating: null as unknown,
	updated: { current: false, check: async () => false }
};

/** vi.fn()s behind the `$app/navigation` mock; assert on these. */
export const navigationMock = {
	goto: vi.fn(async (_url: unknown, _opts?: unknown) => {}),
	afterNavigate: vi.fn(),
	beforeNavigate: vi.fn(),
	onNavigate: vi.fn(),
	pushState: vi.fn(),
	replaceState: vi.fn(),
	preloadData: vi.fn(async () => ({})),
	disableScrollRestoration: vi.fn()
};

export function appStateModule() {
	return { page: appState.page, navigating: appState.navigating, updated: appState.updated };
}

export function navigationModule() {
	return { ...navigationMock };
}

export function pathsModule() {
	return {
		base: '',
		assets: '',
		resolve: (route: string, params: Record<string, string> = {}) =>
			route
				.replace(/\[\[\.\.\.(\w+)\]\]/g, () => params['...'] ?? '')
				.replace(/\[(\w+)\]/g, (_m, k) => params[k] ?? '')
	};
}

/** Point the mocked `page` at a route, as SvelteKit would before rendering. */
export function setRoute(
	url: string,
	params: Record<string, string> = {},
	routeId: string | null = null
) {
	appState.page.url = new URL(url, 'http://localhost');
	appState.page.params = params;
	appState.page.route.id = routeId;
}

/** Reset route + clear all navigation mock calls (call in beforeEach). */
export function resetAppMocks() {
	setRoute('http://localhost/');
	for (const fn of Object.values(navigationMock)) vi.mocked(fn).mockClear();
}

/*
    Ledger worker client boundary mock. Every async method is a vi.fn with a
    harmless default; tests override per case with vi.mocked(...).mockResolvedValue(...)
    and reset in beforeEach via resetLedgerWorkerMock().
*/
export const ledgerWorkerMock = {
	isLoaded: false,
	loaded: readable(false),
	version: readable(0),
	isConfigured: readable(true),
	isReloading: readable(false),
	load: vi.fn(async () => {}),
	ensureLoaded: vi.fn(async () => {}),
	invalidate: vi.fn(async () => {}),
	reset: vi.fn(async () => {}),
	deleteCache: vi.fn(async () => {}),
	query: vi.fn(async (_bql: string) => ({
		columns: [] as string[],
		rows: [] as unknown[][],
		errors: [] as unknown[]
	})),
	getDirectives: vi.fn(async () => [] as unknown[]),
	getCommodityDirectives: vi.fn(async () => [] as unknown[]),
	getErrors: vi.fn(async () => [] as unknown[]),
	getAssertionFailures: vi.fn(async () => [] as unknown[]),
	serialize: vi.fn(async () => ({ bytes: 0, ms: 0 })),
	loadFromCache: vi.fn(async () => ({ directiveCount: 0, ms: 0 })),
	getAllAccounts: vi.fn(async () => [] as Array<{ name: string; currencies: string[] }>),
	getOperatingCurrencies: vi.fn(async () => [] as string[]),
	getCurrencies: vi.fn(async () => [] as string[]),
	convertCurrency: vi.fn(async (amount: number, fromCurrency: string) => ({
		number: String(amount),
		currency: fromCurrency
	})),
	getAccountWithBalances: vi.fn(async (_accountName: string) => null as unknown)
};

export function ledgerWorkerModule() {
	return { default: ledgerWorkerMock };
}

export function resetLedgerWorkerMock() {
	ledgerWorkerMock.isLoaded = false;
	ledgerWorkerMock.load.mockClear().mockImplementation(async () => {});
	ledgerWorkerMock.ensureLoaded.mockClear().mockImplementation(async () => {});
	ledgerWorkerMock.invalidate.mockClear().mockImplementation(async () => {});
	ledgerWorkerMock.reset.mockClear().mockImplementation(async () => {});
	ledgerWorkerMock.deleteCache.mockClear().mockImplementation(async () => {});
	ledgerWorkerMock.query
		.mockClear()
		.mockImplementation(async () => ({ columns: [], rows: [], errors: [] }));
	ledgerWorkerMock.getDirectives.mockClear().mockImplementation(async () => []);
	ledgerWorkerMock.getCommodityDirectives.mockClear().mockImplementation(async () => []);
	ledgerWorkerMock.getErrors.mockClear().mockImplementation(async () => []);
	ledgerWorkerMock.getAssertionFailures.mockClear().mockImplementation(async () => []);
	ledgerWorkerMock.serialize.mockClear().mockImplementation(async () => ({ bytes: 0, ms: 0 }));
	ledgerWorkerMock.loadFromCache
		.mockClear()
		.mockImplementation(async () => ({ directiveCount: 0, ms: 0 }));
	ledgerWorkerMock.getAllAccounts.mockClear().mockImplementation(async () => []);
	ledgerWorkerMock.getOperatingCurrencies.mockClear().mockImplementation(async () => []);
	ledgerWorkerMock.getCurrencies.mockClear().mockImplementation(async () => []);
	ledgerWorkerMock.convertCurrency
		.mockClear()
		.mockImplementation(async (amount: number, fromCurrency: string) => ({
			number: String(amount),
			currency: fromCurrency
		}));
	ledgerWorkerMock.getAccountWithBalances.mockClear().mockImplementation(async () => null);
}

/** Mock for `#lib/services/ledgerReload` (the worker-backed reload pages fire after saves). */
export const ledgerReloadMock = { reloadLedgerFromOpfs: vi.fn(async () => {}) };

export function ledgerReloadModule() {
	return { reloadLedgerFromOpfs: ledgerReloadMock.reloadLedgerFromOpfs };
}

/*
    jsdom gaps the pages/components hit. Idempotent — call from beforeEach
    (or rely on tests/setup.ts if moved there globally).
*/
export function stubBrowserGaps() {
	if (!('IntersectionObserver' in globalThis)) {
		class IO {
			observe() {}
			unobserve() {}
			disconnect() {}
			takeRecords() {
				return [];
			}
		}
		vi.stubGlobal('IntersectionObserver', IO);
		vi.stubGlobal(
			'ResizeObserver',
			class {
				observe() {}
				unobserve() {}
				disconnect() {}
			}
		);
	}
	if (!window.matchMedia) {
		window.matchMedia = ((query: string) => ({
			matches: false,
			media: query,
			onchange: null,
			addEventListener() {},
			removeEventListener() {},
			addListener() {},
			removeListener() {},
			dispatchEvent: () => false
		})) as typeof window.matchMedia;
	}
	const el = window.HTMLElement.prototype as unknown as Record<string, unknown>;
	el.setPointerCapture ??= () => {};
	el.releasePointerCapture ??= () => {};
	el.scrollIntoView ??= () => {};
	// jsdom has no Web Animations API; Svelte transitions call element.animate.
	el.animate ??= () => ({
		onfinish: null as null | (() => void),
		finished: Promise.resolve(),
		play() {},
		pause() {},
		finish() {},
		cancel() {}
	});
	const dlg = window.HTMLDialogElement.prototype as unknown as Record<string, unknown>;
	dlg.showModal ??= function (this: HTMLDialogElement) {
		this.open = true;
	};
	dlg.close ??= function (this: HTMLDialogElement) {
		this.open = false;
	};
	if (!navigator.clipboard) {
		Object.defineProperty(navigator, 'clipboard', {
			configurable: true,
			value: { writeText: vi.fn(async () => {}) }
		});
	}
	// jsdom has no 2D canvas; chart.js cards only need the calls to not throw.
	const canvas = window.HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
	canvas.getContext ??= () =>
		new Proxy(
			{},
			{
				get: (_t, prop) => {
					if (prop === 'canvas') return null;
					return () => ({});
				}
			}
		);
}
