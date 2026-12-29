/*
	AssetsCard: renders a donut of gross assets grouped by top-level account, valued in the
	base currency as of today (local date). With the Decision 1 query shape
	(str(convert(value(sum(position)), '<base>')) — the cashFlows.ts precedent), value
	cells arrive as STRINGS: plain "16796.0500 EUR" when everything converts (negatives
	keep their minus), parens-wrapped original-currency parts when a holding has no price
	path ("(1261.50 AUD)"), and parens-wrapped comma-separated parts for mixed accounts
	("(100.00 EUR, 10 RING)", probed against the real engine). String cells are the
	default fixture here; object-shaped cells (CellValue union) are still parsed
	defensively and keep their own tests. Legend rows show the second-segment label,
	amount and percent; the center shows the total with currency. Only base-currency
	amounts count toward slices; unconvertible holdings are excluded and named in a
	warning line (per non-base part). Only positive balances get slices. Any tap
	navigates to /reports/balance-sheet exactly once. A spinner shows until the first
	load completes; a query refusal (errors and no columns) or unexpected result columns
	shows the error line, while a result with columns renders even when it carries errors.
*/
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ledger = vi.hoisted(() => {
	const state = {
		loaded: false,
		queryResult: { columns: [] as string[], rows: [] as unknown[][], errors: [] as unknown[] },
		queryError: null as Error | null,
		lastBql: ''
	};
	const listeners = new Set<(value: boolean) => void>();
	const client = {
		loaded: {
			subscribe: (run: (value: boolean) => void) => {
				listeners.add(run);
				run(state.loaded);
				return () => listeners.delete(run);
			}
		},
		async query(bql: string): Promise<{ columns: string[]; rows: unknown[][]; errors: unknown[] }> {
			state.lastBql = bql;
			if (state.queryError) throw state.queryError;
			return state.queryResult;
		}
	};
	return {
		state,
		client,
		setLoaded(v: boolean) {
			state.loaded = v;
			for (const fn of listeners) fn(v);
		}
	};
});

vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('$app/paths', async () => (await import('../helpers/renderRoute')).pathsModule());
vi.mock('#lib/services/ledgerWorkerClient', () => ({ default: ledger.client }));
vi.mock('#lib/settings', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/settings')>();
	return {
		...actual,
		settings: {
			...actual.settings,
			get: vi.fn(async (key: string) => (key === actual.SettingKeys.currency ? 'EUR' : undefined))
		}
	};
});

import AssetsCard from '#lib/components/AssetsCard.svelte';
import { navigationMock, resetAppMocks, stubBrowserGaps } from '../helpers/renderRoute';

const money = (n: number) =>
	n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Object-shaped cells (CellValue union in rustledger_wasm.d.ts), parsed defensively. */
const amt = (number: string, currency: string) => ({ number, currency });
const pos = (number: string, currency: string) => ({ units: { number, currency } });
const inv = (...positions: unknown[]) => ({ positions });

function setQueryRows(rows: unknown[][]) {
	ledger.state.queryResult = { columns: ['account', 'value'], rows, errors: [] };
}

beforeEach(() => {
	stubBrowserGaps();
	resetAppMocks();
	ledger.state.loaded = false;
	ledger.state.queryError = null;
	ledger.state.lastBql = '';
	setQueryRows([]);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

async function renderLoaded() {
	render(AssetsCard);
	ledger.setLoaded(true);
	// Wait for the async loadData to complete: the spinner appears then disappears.
	await waitFor(() => expect(document.querySelector('.loading-spinner')).toBeTruthy());
	await waitFor(() => expect(document.querySelector('.loading-spinner')).toBeNull());
}

describe('AssetsCard', () => {
	it('renders slices from converted strings, labeled with the second segment and percent', async () => {
		setQueryRows([
			['Assets:Cash:Bank', '500.00 EUR'],
			['Assets:Cash:Wallet', '300.00 EUR'],
			['Assets:Investments:Broker', '200.00 EUR']
		]);
		await renderLoaded();

		const legend = within(screen.getByTestId('donut-legend'));
		const buttons = legend.getAllByRole('button');
		expect(buttons).toHaveLength(2);
		expect(buttons[0].textContent).toContain('Cash');
		expect(buttons[0].textContent).toContain(money(800));
		expect(buttons[0].textContent).toContain('80%');
		expect(buttons[1].textContent).toContain('Investments');
		expect(buttons[1].textContent).toContain(money(200));
		expect(buttons[1].textContent).toContain('20%');
	});

	it('shows the total with currency in the center', async () => {
		setQueryRows([
			['Assets:Cash', '500.00 EUR'],
			['Assets:Investments', '300.00 EUR']
		]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(800));
		expect(screen.getByTestId('donut-currency').textContent).toBe('EUR');
	});

	it('parses plain strings with thousands separators', async () => {
		setQueryRows([
			['Assets:Cash', '1,234.56 EUR'],
			['Assets:Investments', '300 EUR']
		]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(1534.56));
	});

	it('nets negative converted strings within a group before slicing', async () => {
		setQueryRows([
			['Assets:Cash:Bank', '-100.00 EUR'],
			['Assets:Cash:Wallet', '500.00 EUR'],
			['Assets:Investments', '300.00 EUR']
		]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(700));
		const legend = within(screen.getByTestId('donut-legend'));
		const buttons = legend.getAllByRole('button');
		expect(buttons).toHaveLength(2);
		// Cash nets -100 + 500 = 400, the larger slice, so it sorts first.
		expect(buttons[0].textContent).toContain('Cash');
		expect(buttons[0].textContent).toContain(money(400));
		expect(buttons[1].textContent).toContain('Investments');
		expect(buttons[1].textContent).toContain(money(300));
	});

	it('navigates exactly once when the card body is tapped', async () => {
		setQueryRows([['Assets:Cash', '100.00 EUR']]);
		await renderLoaded();

		navigationMock.goto.mockClear();
		await fireEvent.click(document.querySelector('article')!);
		expect(navigationMock.goto).toHaveBeenCalledTimes(1);
		expect(navigationMock.goto).toHaveBeenCalledWith('/reports/balance-sheet');
	});

	it('navigates exactly once when a legend slice is tapped', async () => {
		setQueryRows([
			['Assets:Cash', '500.00 EUR'],
			['Assets:Investments', '300.00 EUR']
		]);
		await renderLoaded();

		navigationMock.goto.mockClear();
		const legend = within(screen.getByTestId('donut-legend'));
		await fireEvent.click(legend.getByRole('button', { name: /Cash/ }));
		expect(navigationMock.goto).toHaveBeenCalledTimes(1);
		expect(navigationMock.goto).toHaveBeenCalledWith('/reports/balance-sheet');
	});

	it('shows a spinner before the first load completes, not a zero total', async () => {
		setQueryRows([['Assets:Cash', '100.00 EUR']]);
		render(AssetsCard);
		// Ledger not loaded yet — spinner should show, no donut total.
		await waitFor(() => expect(document.querySelector('.loading-spinner')).toBeTruthy());
		expect(screen.queryByTestId('donut-total')).toBeNull();
	});

	it('renders a zero total with no slices and no error for empty rows', async () => {
		setQueryRows([]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(0));
		const legend = screen.queryByTestId('donut-legend');
		if (legend) {
			expect(within(legend).queryAllByRole('button')).toHaveLength(0);
		}
		expect(screen.queryByText(/error/i)).toBeNull();
	});

	it('renders no slices and zero total for zero balances ("0 EUR"), without warning', async () => {
		setQueryRows([
			['Assets:Cash', '0 EUR'],
			['Assets:Investments', '0 EUR']
		]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(0));
		const legend = screen.queryByTestId('donut-legend');
		if (legend) {
			expect(within(legend).queryAllByRole('button')).toHaveLength(0);
		}
		expect(screen.queryByText(/error/i)).toBeNull();
		expect(screen.queryByText(/no price to/)).toBeNull();
	});

	it('excludes parens-wrapped unconvertible strings and warns', async () => {
		setQueryRows([
			['Assets:Cash', '500.00 EUR'],
			['Assets:Investments:Broker', '(10 AAPL)']
		]);
		await renderLoaded();

		// Only the EUR row contributes; the parens-wrapped AAPL row is excluded.
		expect(screen.getByTestId('donut-total').textContent).toBe(money(500));
		const legend = within(screen.getByTestId('donut-legend'));
		expect(legend.getAllByRole('button')).toHaveLength(1);
		// Warning names the affected account and the original currency.
		expect(screen.getByText(/Assets:Investments:Broker/)).toBeTruthy();
		expect(screen.getByText(/no price to EUR \(got AAPL\)/)).toBeTruthy();
	});

	it('shows zero total plus warning when nothing is convertible, without error', async () => {
		setQueryRows([['Assets:Investments:Broker', '(1261.50 AUD)']]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(0));
		expect(screen.getByText(/Assets:Investments:Broker/)).toBeTruthy();
		expect(screen.getByText(/no price to EUR \(got AUD\)/)).toBeTruthy();
		expect(screen.queryByText(/error/i)).toBeNull();
	});

	it('counts the base part of a mixed parens string and warns on the rest', async () => {
		// Real engine format for an account holding EUR cash plus an unpriced
		// security: "(100.00 EUR, 10 RING)" — probed via the WASM engine.
		setQueryRows([
			['Assets:Cash', '500.00 EUR'],
			['Assets:Investments:Broker', '(100.00 EUR, 10 RING)']
		]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(600));
		const legend = within(screen.getByTestId('donut-legend'));
		const buttons = legend.getAllByRole('button');
		expect(buttons).toHaveLength(2);
		expect(buttons[1].textContent).toContain('Investments');
		expect(buttons[1].textContent).toContain(money(100));
		expect(screen.getByText(/Assets:Investments:Broker/)).toBeTruthy();
		expect(screen.getByText(/no price to EUR \(got RING\)/)).toBeTruthy();
	});

	it('warns per currency for a multi-part parens string', async () => {
		setQueryRows([['Assets:Investments:Broker', '(10 AAPL, 5 GOOG)']]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(0));
		expect(screen.getByText(/no price to EUR \(got AAPL\)/)).toBeTruthy();
		expect(screen.getByText(/no price to EUR \(got GOOG\)/)).toBeTruthy();
	});

	it('still parses object-shaped cells defensively (amount, position, inventory)', async () => {
		setQueryRows([
			['Assets:Cash:Bank', amt('500', 'EUR')],
			['Assets:Cash:Wallet', pos('300', 'EUR')],
			['Assets:Investments:Broker', inv(pos('100', 'EUR'), pos('10', 'AAPL'))]
		]);
		await renderLoaded();

		// 500 + 300 + 100 (the inventory's EUR position); the AAPL position warns.
		expect(screen.getByTestId('donut-total').textContent).toBe(money(900));
		const legend = within(screen.getByTestId('donut-legend'));
		expect(legend.getAllByRole('button')).toHaveLength(2);
		expect(screen.getByText(/no price to EUR \(got AAPL\)/)).toBeTruthy();
	});

	it('treats an empty inventory object as zero with no warning', async () => {
		setQueryRows([
			['Assets:Cash', '500.00 EUR'],
			['Assets:Empty', inv()]
		]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(500));
		expect(screen.queryByText(/no price to/)).toBeNull();
		expect(screen.queryByText(/cannot be valued/)).toBeNull();
	});

	it('warns when a cell matches no known shape', async () => {
		setQueryRows([
			['Assets:Cash', '500.00 EUR'],
			['Assets:Investments:Broker', { something: 'unexpected' }]
		]);
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(500));
		expect(screen.getByText(/Assets:Investments:Broker/)).toBeTruthy();
		expect(screen.getByText(/cannot be valued in EUR/)).toBeTruthy();
	});

	it('shows the error line when the query is rejected', async () => {
		ledger.state.queryError = new Error('boom');
		render(AssetsCard);
		ledger.setLoaded(true);

		await waitFor(() => expect(screen.getByText('boom')).toBeTruthy());
	});

	it('shows the error line when the query returns errors and no columns', async () => {
		ledger.state.queryResult = {
			columns: [],
			rows: [],
			errors: [{ message: 'query failed' }]
		};
		render(AssetsCard);
		ledger.setLoaded(true);

		await waitFor(() => expect(screen.getByText('query failed')).toBeTruthy());
	});

	it('renders data when the result has columns even though it carries errors', async () => {
		// A result with columns is a valid answer (e.g. a failed balance assertion
		// rides along in errors); only errors with no columns are a refusal.
		ledger.state.queryResult = {
			columns: ['account', 'value'],
			rows: [['Assets:Cash', '100.00 EUR']],
			errors: [{ message: 'balance assertion failed' }]
		};
		await renderLoaded();

		expect(screen.getByTestId('donut-total').textContent).toBe(money(100));
		expect(screen.queryByText(/balance assertion failed/)).toBeNull();
		expect(screen.queryByText(/error/i)).toBeNull();
	});

	it('shows an error for unexpected result columns instead of a silent zero', async () => {
		ledger.state.queryResult = {
			columns: ['account', 'position'],
			rows: [['Assets:Cash', '100.00 EUR']],
			errors: []
		};
		render(AssetsCard);
		ledger.setLoaded(true);

		await waitFor(() => expect(screen.getByText('Unexpected query result columns.')).toBeTruthy());
		expect(screen.queryByTestId('donut-total')).toBeNull();
	});

	it('queries asset accounts with the convert-based base-currency shape', async () => {
		setQueryRows([['Assets:Cash', '100.00 EUR']]);
		await renderLoaded();

		expect(ledger.state.lastBql).toContain('account ~ "^Assets"');
		expect(ledger.state.lastBql).toContain("str(convert(value(sum(position)), 'EUR'))");
		expect(ledger.state.lastBql).toContain('GROUP BY account');
	});

	it('queries with the local date, not the UTC date, in any timezone', async () => {
		// Stub both date APIs so the test catches a UTC regression in any timezone:
		// the local getters say 2026-01-15 while toISOString says 2026-01-14 (UTC).
		// (Pinning the instant via fake timers cannot do this in timezones where the
		// local and UTC dates always agree, e.g. UTC itself.)
		const spies = [
			vi.spyOn(Date.prototype, 'getFullYear').mockReturnValue(2026),
			vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0),
			vi.spyOn(Date.prototype, 'getDate').mockReturnValue(15),
			vi.spyOn(Date.prototype, 'toISOString').mockReturnValue('2026-01-14T23:30:00.000Z')
		];
		try {
			setQueryRows([['Assets:Cash', '100.00 EUR']]);
			await renderLoaded();

			expect(ledger.state.lastBql).toContain('date <= 2026-01-15');
			expect(ledger.state.lastBql).not.toContain('date <= 2026-01-14');
		} finally {
			for (const spy of spies) spy.mockRestore();
		}
	});
});
