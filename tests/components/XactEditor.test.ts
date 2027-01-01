/*
    XactEditor component tests — the transaction form's interactive state.

    XactEditor has no data props: it reads/writes the shared `xact` store
    (#lib/data/mainStore) and drives navigation for the account/payee pickers.
    Template: PostingEditor.test.ts. The ledger worker is mocked at the client
    boundary (tests/helpers/renderRoute.ts); the WASM validator is stubbed so
    the debounced live-validation stays out of these tests.
*/
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('#lib/services/ledgerWorkerClient', async () =>
	(await import('../helpers/renderRoute')).ledgerWorkerModule()
);
vi.mock('#lib/services/appService', () => ({
	default: { getDefaultCurrency: vi.fn(async () => 'EUR') }
}));
vi.mock('#lib/services/rustledger', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/rustledger')>();
	return {
		...actual,
		ensureInitialized: vi.fn(async () => {}),
		validateSource: vi.fn(() => ({ errors: [] })),
		createParsedLedger: vi.fn(() => null)
	};
});
vi.mock('#lib/services/accountsService', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/accountsService')>();
	return {
		...actual,
		loadAccount: vi.fn(async (name: string) => {
			const account = new Account(name);
			account.balances = { EUR: 100 };
			return account;
		})
	};
});
vi.mock('#lib/utils/notifier', () => ({
	default: { init: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));

import XactEditor from '#lib/components/XactEditor.svelte';
import { selectionMetadata, xact } from '#lib/data/mainStore';
import { SelectionModeMetadata } from '#lib/settings';
import { Account } from '#lib/data/model';
import { loadAccount } from '#lib/services/accountsService';
import { makeXact } from '../helpers/factories';
import {
	navigationMock,
	resetAppMocks,
	ledgerWorkerMock,
	resetLedgerWorkerMock
} from '../helpers/renderRoute';

const twoPostings = () =>
	makeXact({
		postings: [
			{ account: 'Expenses:Groceries', amount: 45.5, currency: 'EUR' },
			{ account: 'Assets:Bank:Checking', currency: 'EUR' }
		]
	});

beforeEach(() => {
	resetAppMocks();
	resetLedgerWorkerMock();
	selectionMetadata.set(undefined);
	xact.set(twoPostings());
});

afterEach(() => {
	cleanup();
});

describe('XactEditor', () => {
	it('renders payee, note and postings from the store', () => {
		xact.update((tx) => {
			tx.payee = 'Supermarket';
			tx.note = 'Groceries';
			return tx;
		});
		const { getByTitle, getAllByTitle } = render(XactEditor);

		expect((getByTitle('Payee') as HTMLInputElement).value).toBe('Supermarket');
		expect((getByTitle('Note') as HTMLInputElement).value).toBe('Groceries');
		const accounts = getAllByTitle('Account', { exact: true }) as HTMLInputElement[];
		expect(accounts.map((a) => a.value)).toEqual(['Expenses:Groceries', 'Assets:Bank:Checking']);
		const amounts = getAllByTitle('Amount', { exact: true }) as HTMLInputElement[];
		expect(amounts[0].value).toBe('45.5');
	});

	it('writes the note back to the store as the user types', async () => {
		const { getByTitle } = render(XactEditor);

		await fireEvent.input(getByTitle('Note'), { target: { value: 'Weekly shop' } });

		expect(get(xact).note).toBe('Weekly shop');
	});

	it('clicking a posting account field opens the account picker with selection metadata', async () => {
		const { getAllByTitle } = render(XactEditor);

		await fireEvent.click(getAllByTitle('Account', { exact: true })[0]);

		const meta = get(selectionMetadata);
		expect(meta?.selectionType).toBe('account');
		expect(meta?.postingIndex).toBe(0);
		expect(navigationMock.goto).toHaveBeenCalledWith('/accounts');
	});

	it('applies a pending account selection to the posting on mount (picker round-trip)', async () => {
		const meta = new SelectionModeMetadata();
		meta.selectionType = 'account';
		meta.postingIndex = 1;
		meta.selectedId = 'Assets:Bank:Checking';
		selectionMetadata.set(meta);

		render(XactEditor);
		// onMount is async (loadAccount); let it settle.
		await vi.waitFor(() => {
			expect(get(xact).postings[1].account).toBe('Assets:Bank:Checking');
		});

		expect(get(xact).postings[1].currency).toBe('EUR');
		// the selection mode is reset after applying
		await vi.waitFor(() => {
			expect(get(selectionMetadata)).toBeUndefined();
		});
	});

	it('still applies the picked account when loading it fails (broken-ledger deadlock)', async () => {
		// A working-set transaction with unopened accounts used to make
		// loadAccount throw on the ledger's validation errors, dropping the
		// user's account change. The selection must survive that failure.
		xact.set(
			makeXact({
				postings: [
					{ account: 'Assets:Investment:Scalable:Cash:EUR', amount: 100, currency: 'EUR' },
					{ account: 'Income:Investments:Dividend:Scalable:XYZZ', amount: -100, currency: 'EUR' }
				]
			})
		);
		vi.mocked(loadAccount).mockRejectedValueOnce(
			new Error('Account Assets:Investment:Scalable:Cash:EUR was never opened')
		);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		const meta = new SelectionModeMetadata();
		meta.selectionType = 'account';
		meta.postingIndex = 0;
		meta.selectedId = 'Assets:Bank:Checking';
		selectionMetadata.set(meta);

		render(XactEditor);

		await vi.waitFor(() => {
			expect(get(xact).postings[0].account).toBe('Assets:Bank:Checking');
		});
		// falls back to the posting's own currency
		expect(get(xact).postings[0].currency).toBe('EUR');
		// the other posting is untouched
		expect(get(xact).postings[1].account).toBe('Income:Investments:Dividend:Scalable:XYZZ');
		// the selection mode is reset even on the failure path
		await vi.waitFor(() => {
			expect(get(selectionMetadata)).toBeUndefined();
		});
		warn.mockRestore();
	});

	it('adds an empty posting via the add-posting button', async () => {
		const { getByTitle } = render(XactEditor);

		await fireEvent.click(getByTitle('Add posting'));

		expect(get(xact).postings).toHaveLength(3);
		expect(get(xact).postings[2].account).toBeFalsy();
	});

	it('flags the transaction as incomplete while a posting has no account', async () => {
		xact.set(
			makeXact({
				postings: [
					{ account: '', currency: 'EUR' },
					{ account: 'Assets:Cash', amount: 5, currency: 'EUR' }
				]
			})
		);
		render(XactEditor);

		await vi.waitFor(() => {
			expect(get(xact).flag).toBe('!');
		});
	});

	it('warns live when a posting account is not open in the ledger (renamed account)', async () => {
		ledgerWorkerMock.isLoaded = true;
		ledgerWorkerMock.getAllAccounts.mockImplementation(async () => [
			{ name: 'Expenses:Groceries', currencies: ['EUR'] },
			{ name: 'Assets:Investment:Easybank:Easy-Verrechnungskonto-EUR', currencies: ['EUR'] }
		]);
		xact.set(
			makeXact({
				postings: [
					{ account: 'Expenses:Groceries', amount: 45.5, currency: 'EUR' },
					{
						account: 'Assets:Investments:Easybank:Easy-Verrechnungskonto-EUR',
						currency: 'EUR'
					}
				]
			})
		);

		const { findByText } = render(XactEditor);

		// the account check is debounced (500ms), so allow beyond the default timeout
		const warning = await findByText(/not open in the ledger/, {}, { timeout: 3000 });
		expect(warning.textContent).toContain(
			'"Assets:Investments:Easybank:Easy-Verrechnungskonto-EUR"'
		);
		expect(warning.textContent).toContain(
			'did you mean "Assets:Investment:Easybank:Easy-Verrechnungskonto-EUR"?'
		);
	});

	it('shows no account warning when every posting account is open in the ledger', async () => {
		ledgerWorkerMock.isLoaded = true;
		ledgerWorkerMock.getAllAccounts.mockImplementation(async () => [
			{ name: 'Expenses:Groceries', currencies: ['EUR'] },
			{ name: 'Assets:Bank:Checking', currencies: ['EUR'] }
		]);

		const { queryByText } = render(XactEditor);

		await vi.waitFor(() => {
			expect(ledgerWorkerMock.getAllAccounts).toHaveBeenCalled();
		});
		// let the debounced account check (500ms) actually run before asserting
		await new Promise((resolve) => setTimeout(resolve, 700));
		expect(queryByText(/not open in the ledger/)).toBeNull();
	});
});
