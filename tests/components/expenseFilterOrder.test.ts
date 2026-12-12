/*
	Expense Filter list order: accounts already hidden when the page opened come first, then a
	separator, then the rest. The grouping is a snapshot taken on load, so ticking a row does not
	move it.
*/
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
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
			get: vi.fn(async () => ['Expenses:Tax:Income', 'Expenses:Fees']),
			set: vi.fn(async () => {})
		}
	};
});

import Page from '../../src/routes/reports/expenses/filter/+page.svelte';
import {
	ledgerWorkerMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	setRoute,
	stubBrowserGaps
} from '../helpers/renderRoute';

beforeEach(() => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	setRoute('http://localhost/reports/expenses/filter');
	ledgerWorkerMock.getAllAccounts.mockImplementation(async () =>
		['Expenses:Fees', 'Expenses:Food', 'Expenses:Tax:Income', 'Expenses:Transport'].map((name) => ({
			name,
			currencies: []
		}))
	);
});

afterEach(cleanup);

const rows = () =>
	Array.from(document.querySelectorAll('main label, main [role="separator"]')).map((el) =>
		el.getAttribute('role') === 'separator' ? '---' : el.textContent?.trim()
	);

describe('Expense Filter order', () => {
	it('lists hidden accounts first, then a separator, then the rest', async () => {
		render(Page);
		await waitFor(() => expect(rows().length).toBe(5));
		expect(rows()).toEqual([
			'Expenses:Fees',
			'Expenses:Tax:Income',
			'---',
			'Expenses:Food',
			'Expenses:Transport'
		]);
	});

	it('does not move a row when it is ticked', async () => {
		render(Page);
		await waitFor(() => expect(rows().length).toBe(5));
		const before = rows();
		const food = screen.getByText('Expenses:Food').closest('label')!;
		await fireEvent.click(food.querySelector('input')!);
		expect(rows()).toEqual(before);
	});

	it('shows no separator when nothing was hidden', async () => {
		const { settings } = await import('#lib/settings');
		vi.mocked(settings.get).mockResolvedValueOnce([]);
		render(Page);
		await waitFor(() => expect(rows().length).toBe(4));
		expect(rows()).not.toContain('---');
	});
});
