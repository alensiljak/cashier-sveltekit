/*
	Account resolution config forms: the common defaults screen (provenance, red flag,
	saving) and the N26 config form.
*/
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	loadCommonDefaults: vi.fn(),
	saveCommonDefaults: vi.fn()
}));

vi.mock('#lib/accountResolution/defaults', () => mocks);
vi.mock('#lib/importers/existing', () => ({
	loadOpenAccountNames: async () =>
		new Set(['Assets:Investments:IB:Cash:EUR', 'Assets:Bank-Accounts:N26']),
	loadSymbolIsins: async () => [['VGEB', 'IE00BH04GL39']],
	loadOpenPositions: async () =>
		new Map([
			['VGEB', ['Assets:Investments:IB:VGEB']],
			['VWCE', ['Assets:Investments:IB:VWCE']]
		])
}));
vi.mock('#lib/services/appService', () => ({
	default: { getDefaultCurrency: async () => 'EUR' }
}));

import CommonDefaultsForm from '#lib/accountResolution/CommonDefaultsForm.svelte';
import N26ConfigForm from '#lib/importers/N26ConfigForm.svelte';

const input = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => {
	mocks.loadCommonDefaults.mockResolvedValue({
		cash: 'Assets:Investments:{broker}:Cash:{currency}',
		fees: 'Expenses:Fees:{broker}'
	});
	mocks.saveCommonDefaults.mockReset();
});

afterEach(cleanup);

describe('CommonDefaultsForm', () => {
	it('shows resolved accounts and flags the ones not open in the book', async () => {
		render(CommonDefaultsForm);
		await waitFor(() =>
			expect(screen.getByText(/Assets:Investments:IB:Cash:EUR — common default/)).toBeTruthy()
		);
		expect(input(/^Cash account/).classList.contains('input-error')).toBe(false);
		expect(input(/^Fees account/).classList.contains('input-error')).toBe(true);
	});

	it('flags a {symbol} template only when no held symbol has an open account', async () => {
		mocks.loadCommonDefaults.mockResolvedValue({
			// Open for no symbol.
			distribution: 'Income:{broker}:{symbol}'
		});
		render(CommonDefaultsForm);
		await waitFor(() =>
			expect(input(/^Distribution/).classList.contains('input-error')).toBe(true)
		);

		// Nothing is held under a broker the book does not know: no flag.
		await fireEvent.input(input(/^Sample broker/), { target: { value: 'Other' } });
		await waitFor(() => expect(screen.getByText(/Income:Other:VGEB/)).toBeTruthy());
		expect(input(/^Distribution/).classList.contains('input-error')).toBe(false);
	});

	it('saves a picked account, clearing the flag, and drops cleared roles', async () => {
		render(CommonDefaultsForm);
		await waitFor(() => expect(input(/^Fees account/).value).toBe('Expenses:Fees:{broker}'));

		await fireEvent.change(input(/^Fees account/), {
			target: { value: 'Assets:Bank-Accounts:N26' }
		});
		expect(mocks.saveCommonDefaults).toHaveBeenLastCalledWith({
			cash: 'Assets:Investments:{broker}:Cash:{currency}',
			fees: 'Assets:Bank-Accounts:N26'
		});
		expect(input(/^Fees account/).classList.contains('input-error')).toBe(false);

		await fireEvent.change(input(/^Fees account/), { target: { value: '' } });
		expect(mocks.saveCommonDefaults).toHaveBeenLastCalledWith({
			cash: 'Assets:Investments:{broker}:Cash:{currency}'
		});
	});
});

describe('N26ConfigForm', () => {
	const value = { account: 'Assets:Bank-Accounts:N26', defaultExpense: 'Expenses:Misc' };

	it('checks the bank account as the cash leg', async () => {
		render(N26ConfigForm, { value, onchange: vi.fn() });
		await waitFor(() =>
			expect(input(/^Cash account/).placeholder).toBe('Assets:Bank-Accounts:N26')
		);
		expect(input(/^Cash account/).classList.contains('input-error')).toBe(false);
	});

	it('keeps the required account as typed and drops cleared optional fields', async () => {
		const onchange = vi.fn();
		render(N26ConfigForm, { value, onchange });

		await fireEvent.input(input(/^N26 account/), { target: { value: '' } });
		expect(onchange).toHaveBeenLastCalledWith({ ...value, account: '' });

		await fireEvent.input(input(/^Default expense/), { target: { value: '' } });
		expect(onchange).toHaveBeenLastCalledWith({ ...value, defaultExpense: undefined });
	});

	it('migrates a legacy config on receipt: built-in-default dividendAccount dropped, custom payee moved', async () => {
		const legacy = {
			account: 'Assets:Bank-Accounts:N26',
			// The old built-in default, saved by an older version.
			dividendAccount: 'Income:Dividends:{symbol}',
			dividendPayee: 'Acme Corp',
			isinToSymbol: { IE00BH04GL39: 'VGEB' }
		};
		const onchange = vi.fn();
		render(N26ConfigForm, { value: legacy, onchange });

		// The legacy default is dropped: the row shows the guessed built-in value as
		// placeholder, not an explicit value the import would drop.
		await waitFor(() =>
			expect(input(/^Distribution \(dividend\)/).placeholder).toBe('Income:Dividends:VGEB')
		);
		expect(input(/^Distribution \(dividend\)/).value).toBe('');
		expect(screen.getByText('guessed (built-in default)')).toBeTruthy();

		// The custom payee moved to the new field and stays visible.
		expect(input(/^Distribution payee/).value).toBe('Acme Corp');

		// The next edit persists the migrated shape: legacy fields dropped.
		await fireEvent.input(input(/^Default income/), { target: { value: 'Income:Misc' } });
		const saved = onchange.mock.lastCall?.[0];
		expect(saved.dividendAccount).toBeUndefined();
		expect(saved.dividendPayee).toBeUndefined();
		expect(saved.isinToSymbol).toBeUndefined();
		expect(saved.distributionPayee).toBe('Acme Corp');
		expect(saved.symbols).toEqual([['VGEB', 'IE00BH04GL39']]);
		expect(saved.defaultIncome).toBe('Income:Misc');
	});

	it('moves a non-default legacy dividendAccount into the new field so it can be cleared', async () => {
		const legacy = {
			account: 'Assets:Bank-Accounts:N26',
			dividendAccount: 'Income:Dividends:Custom'
		};
		const onchange = vi.fn();
		render(N26ConfigForm, { value: legacy, onchange });

		// The legacy value now sits in distributionAccount: shown as explicit.
		await waitFor(() =>
			expect(input(/^Distribution \(dividend\)/).value).toBe('Income:Dividends:Custom')
		);

		// Clearing it drops both the new field and the legacy one.
		await fireEvent.input(input(/^Distribution \(dividend\)/), { target: { value: '' } });
		const saved = onchange.mock.lastCall?.[0];
		expect(saved.distributionAccount).toBeUndefined();
		expect(saved.dividendAccount).toBeUndefined();
	});
});
