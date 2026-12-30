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
		new Set(['Assets:Investment:IB:Cash:EUR', 'Assets:Bank-Accounts:N26']),
	loadSymbolIsins: async () => [['VGEB', 'IE00BH04GL39']],
	loadOpenPositions: async () =>
		new Map([
			['VGEB', ['Assets:Investment:IB:VGEB']],
			['VWCE', ['Assets:Investment:IB:VWCE']]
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
		cash: 'Assets:Investment:{broker}:Cash:{currency}',
		fees: 'Expenses:Fees:{broker}'
	});
	mocks.saveCommonDefaults.mockReset();
});

afterEach(cleanup);

describe('CommonDefaultsForm', () => {
	it('shows resolved accounts and flags the ones not open in the book', async () => {
		render(CommonDefaultsForm);
		await waitFor(() =>
			expect(screen.getByText(/Assets:Investment:IB:Cash:EUR — common default/)).toBeTruthy()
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
			expect(input(/^Distribution \(dividend\)/).classList.contains('input-error')).toBe(true)
		);

		// Nothing is held under a broker the book does not know: no flag.
		await fireEvent.input(input(/^Sample broker/), { target: { value: 'Other' } });
		await waitFor(() => expect(screen.getByText(/Income:Other:VGEB/)).toBeTruthy());
		expect(input(/^Distribution \(dividend\)/).classList.contains('input-error')).toBe(false);
	});

	it('saves a picked account, clearing the flag, and drops cleared roles', async () => {
		render(CommonDefaultsForm);
		await waitFor(() => expect(input(/^Fees account/).value).toBe('Expenses:Fees:{broker}'));

		await fireEvent.change(input(/^Fees account/), {
			target: { value: 'Assets:Bank-Accounts:N26' }
		});
		expect(mocks.saveCommonDefaults).toHaveBeenLastCalledWith({
			cash: 'Assets:Investment:{broker}:Cash:{currency}',
			fees: 'Assets:Bank-Accounts:N26'
		});
		expect(input(/^Fees account/).classList.contains('input-error')).toBe(false);

		await fireEvent.change(input(/^Fees account/), { target: { value: '' } });
		expect(mocks.saveCommonDefaults).toHaveBeenLastCalledWith({
			cash: 'Assets:Investment:{broker}:Cash:{currency}'
		});
	});
});

describe('N26ConfigForm', () => {
	const value = { cashAccount: 'Assets:Bank-Accounts:N26', defaultExpense: 'Expenses:Misc' };

	it('shows the bank account in the shared cash account row, with no separate account field', async () => {
		render(N26ConfigForm, { value, onchange: vi.fn() });
		expect(screen.queryByLabelText(/^N26 account/)).toBeNull();
		await waitFor(() =>
			expect(input(/^Cash account/).placeholder).toBe('Assets:Bank-Accounts:N26')
		);
		expect(input(/^Cash account/).value).toBe('Assets:Bank-Accounts:N26');
		expect(input(/^Cash account/).classList.contains('input-error')).toBe(false);
	});

	it('saves the cash account as typed and drops cleared optional fields', async () => {
		const onchange = vi.fn();
		render(N26ConfigForm, { value, onchange });

		await fireEvent.input(input(/^Cash account/), { target: { value: 'Assets:Bank:N26' } });
		expect(onchange).toHaveBeenLastCalledWith({ ...value, cashAccount: 'Assets:Bank:N26' });

		await fireEvent.input(input(/^Cash account/), { target: { value: '' } });
		expect(onchange).toHaveBeenLastCalledWith({ ...value, cashAccount: undefined });

		await fireEvent.input(input(/^Default expense/), { target: { value: '' } });
		expect(onchange).toHaveBeenLastCalledWith({ ...value, defaultExpense: undefined });
	});
});
