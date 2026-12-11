/*
	Expenses report donut drill-down: slices aggregate by second-level account, the drill path in
	the URL decides what is shown (with a breadcrumb), tapping a category pushes a new history
	entry carrying the period, a leaf opens tx-search, and the Day/Week/Quarter periods are offered.
*/
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('$app/paths', async () => (await import('../helpers/renderRoute')).pathsModule());
vi.mock('#lib/services/ledgerWorkerClient', async () =>
	(await import('../helpers/renderRoute')).ledgerWorkerModule()
);
vi.mock('#lib/settings', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/settings')>();
	return {
		...actual,
		settings: {
			...actual.settings,
			get: vi.fn(async (key: string) => (key === actual.SettingKeys.currency ? 'USD' : undefined))
		}
	};
});

import Page from '../../src/routes/reports/expenses/+page.svelte';
import {
	ledgerWorkerMock,
	navigationMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	setRoute,
	stubBrowserGaps
} from '../helpers/renderRoute';

const rows = [
	['Expenses:Food:Groceries', '90'],
	['Expenses:Food:Eating-Out', '30'],
	['Expenses:Transport', '40']
];

beforeEach(() => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	ledgerWorkerMock.query.mockImplementation(async () => ({
		columns: ['account', 'number'],
		rows,
		errors: []
	}));
	vi.stubGlobal('location', { pathname: '/reports/expenses', search: '' });
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

const showDonut = async () => {
	await fireEvent.click(await screen.findByTitle('Donut chart'));
	return within(await screen.findByTestId('donut-legend'));
};

describe('Expenses donut drill-down', () => {
	it('shows second-level accounts, each summing its sub-accounts', async () => {
		setRoute('http://localhost/reports/expenses?period=month');
		render(Page);
		const legend = await showDonut();
		expect(legend.getAllByRole('button').map((b) => b.textContent)).toEqual([
			expect.stringContaining('Food'),
			expect.stringContaining('Transport')
		]);
		expect(screen.getByTestId('donut-currency').textContent).toBe('USD');
	});

	it('shows the drilled level and breadcrumb from the URL path', async () => {
		setRoute('http://localhost/reports/expenses?period=month&path=Expenses%3AFood');
		render(Page);
		const legend = await showDonut();
		expect(legend.getAllByRole('button').map((b) => b.textContent)).toEqual([
			expect.stringContaining('Groceries'),
			expect.stringContaining('Eating-Out')
		]);
		const crumbs = within(screen.getByRole('navigation', { name: 'Drill path' }));
		expect(crumbs.getByRole('button', { name: 'Expenses' })).toBeTruthy();
		expect(crumbs.getByText('Food')).toBeTruthy();
	});

	it('pushes a history entry with the drill path and the same period when a category is tapped', async () => {
		setRoute('http://localhost/reports/expenses?period=quarter&anchor=2025-05-15');
		render(Page);
		const legend = await showDonut();
		navigationMock.goto.mockClear();
		await fireEvent.click(legend.getByRole('button', { name: /Food/ }));

		await waitFor(() => {
			const push = navigationMock.goto.mock.calls.find(
				([, opts]) => (opts as { replace?: boolean })?.replace === false
			);
			expect(push).toBeTruthy();
			const url = new URL(String(push![0]), 'http://localhost');
			expect(url.searchParams.get('path')).toBe('Expenses:Food');
			expect(url.searchParams.get('period')).toBe('quarter');
			expect(url.searchParams.get('anchor')).toBe('2025-05-15');
		});
	});

	it('opens transaction search for a leaf, with the selected period', async () => {
		setRoute('http://localhost/reports/expenses?period=month&anchor=2025-05-15');
		render(Page);
		const legend = await showDonut();
		navigationMock.goto.mockClear();
		await fireEvent.click(legend.getByRole('button', { name: /Transport/ }));

		await waitFor(() => {
			const url = new URL(String(navigationMock.goto.mock.calls.at(-1)![0]), 'http://localhost');
			expect(url.pathname).toBe('/reports/tx-search');
			expect(url.searchParams.get('account')).toBe('Expenses:Transport');
			expect(url.searchParams.get('dateFrom')).toBe('2025-05-01');
			expect(url.searchParams.get('dateTo')).toBe('2025-05-31');
		});
	});

	it('opens transaction search for all listed categories and the period', async () => {
		setRoute('http://localhost/reports/expenses?period=month&anchor=2025-05-15');
		render(Page);
		await showDonut();
		navigationMock.goto.mockClear();
		await fireEvent.click(screen.getByRole('button', { name: 'Transactions' }));

		await waitFor(() => {
			const url = new URL(String(navigationMock.goto.mock.calls.at(-1)![0]), 'http://localhost');
			expect(url.pathname).toBe('/reports/tx-search');
			const re = new RegExp(url.searchParams.get('account')!);
			expect(re.test('Expenses:Food:Groceries')).toBe(true);
			expect(re.test('Expenses:Transport')).toBe(true);
			expect(url.searchParams.get('dateFrom')).toBe('2025-05-01');
			expect(url.searchParams.get('dateTo')).toBe('2025-05-31');
		});
	});

	it('limits that link to the drilled category', async () => {
		setRoute('http://localhost/reports/expenses?period=month&path=Expenses%3AFood');
		render(Page);
		await showDonut();
		navigationMock.goto.mockClear();
		await fireEvent.click(screen.getByRole('button', { name: 'Transactions' }));

		await waitFor(() => {
			const url = new URL(String(navigationMock.goto.mock.calls.at(-1)![0]), 'http://localhost');
			const re = new RegExp(url.searchParams.get('account')!);
			expect(re.test('Expenses:Food:Eating-Out')).toBe(true);
			expect(re.test('Expenses:Transport')).toBe(false);
		});
	});

	it('restores the donut from the URL (e.g. after Back from transaction search)', async () => {
		setRoute('http://localhost/reports/expenses?period=month&chart=donut&labels=ring');
		render(Page);
		const donut = await screen.findByTestId('donut');
		expect(donut.dataset.labelMode).toBe('ring');
	});

	it('writes the chart type and label style into the URL when toggled', async () => {
		setRoute('http://localhost/reports/expenses?period=month');
		render(Page);
		await showDonut();
		const lastUrl = () =>
			new URL(String(navigationMock.goto.mock.calls.at(-1)![0]), 'http://localhost');
		await waitFor(() => expect(lastUrl().searchParams.get('chart')).toBe('donut'));

		await fireEvent.click(screen.getByRole('button', { name: 'Labels' }));
		await waitFor(() => expect(lastUrl().searchParams.get('labels')).toBe('ring'));
		expect(lastUrl().searchParams.get('chart')).toBe('donut');
	});

	it('offers the Day, Week and Quarter periods', async () => {
		setRoute('http://localhost/reports/expenses');
		render(Page);
		await showDonut();
		for (const name of ['Day', 'Week', 'Quarter']) {
			expect(screen.getByRole('button', { name })).toBeTruthy();
		}
	});
});
