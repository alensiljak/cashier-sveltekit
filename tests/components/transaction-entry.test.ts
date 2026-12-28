/*
    transaction-entry flow (e2e: tests/e2e/transaction-entry.spec.ts), as a
    Vitest page-flow test: fill the /tx form, pick both accounts through the
    /accounts picker (selectionMetadata round-trip), save via the FAB, and
    verify the new transaction shows up in the device journal.

    The working set is the real CrdtXactStore over fake IndexedDB (parsing runs
    through the real WASM engine in-thread); the full-ledger worker is mocked
    at the LedgerWorkerClient boundary (tests/helpers/renderRoute.ts).
*/
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('#lib/services/ledgerWorkerClient', async () =>
	(await import('../helpers/renderRoute')).ledgerWorkerModule()
);
vi.mock('#lib/services/ledgerReload', async () =>
	(await import('../helpers/renderRoute')).ledgerReloadModule()
);
vi.mock('#lib/services/appService', () => ({
	default: { getDefaultCurrency: vi.fn(async () => 'EUR') }
}));
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/utils/notifier', () => ({
	default: { init: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));
// Keep the real WASM (the store parses through it); only skip the debounced
// live-validation call so it stays out of the way of these tests.
vi.mock('#lib/services/rustledger', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/rustledger')>();
	return { ...actual, validateSource: vi.fn(() => ({ errors: [] })) };
});

import TxPage from '../../src/routes/tx/+page.svelte';
import AccountsPage from '../../src/routes/accounts/+page.svelte';
import JournalPage from '../../src/routes/journal/+page.svelte';
import { selectionMetadata, xact, xactId } from '#lib/data/mainStore';
import { SettingKeys, settings } from '#lib/settings';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import {
	ledgerReloadMock,
	ledgerWorkerMock,
	navigationMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	stubBrowserGaps
} from '../helpers/renderRoute';

let dbCounter = 0;
let store: CrdtXactStore;
let backSpy: ReturnType<typeof vi.spyOn>;

const DEMO_ACCOUNTS = [
	{ name: 'Assets:Bank:Checking', currencies: ['EUR'] },
	{ name: 'Expenses:Groceries', currencies: ['EUR'] },
	{ name: 'Liabilities:CreditCard', currencies: ['EUR'] }
];

beforeEach(async () => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	ledgerWorkerMock.getAllAccounts.mockResolvedValue(DEMO_ACCOUNTS);
	ledgerReloadMock.reloadLedgerFromOpfs.mockClear();
	selectionMetadata.set(undefined);
	xact.set(undefined as never);
	xactId.set(undefined);
	await settings.set(SettingKeys.currency, 'EUR');
	store = new CrdtXactStore(`entry-test-${dbCounter++}`, async () => 'test-device');
	setXactStore(store);
	backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	backSpy.mockRestore();
});

/** Click a posting's Account field, then pick `accountName` on the /accounts page. */
async function pickAccount(postingIndex: number, accountName: string) {
	const tx = render(TxPage);
	const accountFields = tx.getAllByTitle('Account', { exact: true });
	await fireEvent.click(accountFields[postingIndex]);
	expect(navigationMock.goto).toHaveBeenCalledWith('/accounts');
	tx.unmount();

	const picker = render(AccountsPage);
	await waitFor(() => {
		expect(picker.getByText(accountName, { exact: true })).toBeTruthy();
	});
	await fireEvent.click(picker.getByText(accountName, { exact: true }));
	expect(get(selectionMetadata)?.selectedId).toBe(accountName);
	expect(backSpy).toHaveBeenCalled();
	picker.unmount();

	// back on /tx, the pending selection is applied to the posting on mount
	const back = render(TxPage);
	await waitFor(() => {
		expect(get(xact).postings[postingIndex].account).toBe(accountName);
	});
	back.unmount();
}

describe('transaction entry flow (/tx -> /accounts -> save -> /journal)', () => {
	it('creating a transaction shows it in the journal', async () => {
		const note = `Supermarket shopping ${Date.now()}`;

		const page = render(TxPage);
		await fireEvent.input(page.getByTitle('Note', { exact: true }), { target: { value: note } });
		page.unmount();

		await pickAccount(0, 'Expenses:Groceries');

		const withAmount = render(TxPage);
		// amount entry goes through the keypad overlay: tap the read-only
		// amount field, enter the digits, confirm with OK
		await fireEvent.click(withAmount.getAllByTitle('Amount', { exact: true })[0]);
		const keypad = within(withAmount.getByRole('dialog', { name: 'Amount keypad' }));
		for (const name of ['4', '5', 'Decimal point', '5']) {
			await fireEvent.click(keypad.getByRole('button', { name }));
		}
		await fireEvent.click(keypad.getByRole('button', { name: 'OK' }));
		withAmount.unmount();

		await pickAccount(1, 'Assets:Bank:Checking');

		// save via the FAB
		const saving = render(TxPage);
		await fireEvent.click(saving.container.querySelector('button.btn-circle.btn-xl')!);
		// saving is async and ends with a background ledger reload + history.back();
		// waiting on the reload call means append() has fully committed.
		await waitFor(() => {
			expect(ledgerReloadMock.reloadLedgerFromOpfs).toHaveBeenCalled();
		});
		// two history.back() from the picker returns, one from the save
		expect(backSpy).toHaveBeenCalledTimes(3);
		saving.unmount();

		await waitFor(async () => {
			expect((await store.list()).map((s) => s.xact.note)).toContain(note);
		});

		const stored = (await store.list()).find((s) => s.xact.note === note)!;
		expect(stored.xact.postings.map((p) => p.account)).toEqual([
			'Expenses:Groceries',
			'Assets:Bank:Checking'
		]);
		expect(stored.xact.postings[0].amount).toBe(45.5);

		// the journal page shows the new entry with both accounts
		const journal = render(JournalPage);
		const rowArticle = () => journal.container.querySelector('section article');
		await waitFor(() => {
			expect(rowArticle()?.textContent).toContain(note);
		});
		const entry = rowArticle()!;
		// the adaptive journal row shortens account names (strips the type prefix) and
		// shows the home-card style signed flow amount in the header
		expect(entry.textContent).toMatch(/Groceries/);
		expect(entry.textContent).toMatch(/Bank:Checking/);
		expect(entry.textContent).toMatch(/-45\.50/);
	});
});
