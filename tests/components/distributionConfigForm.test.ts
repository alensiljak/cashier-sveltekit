/*
	The shared distribution config form (DistributionConfigForm) and the IBKR wrapper:
	built-in defaults shown as guessed, display overrides merged over the config's own
	values, {symbol} existence sampling against held symbols, the broker suggestion,
	and clear-to-keep dropping the field instead of saving a partial keystroke.
*/
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	loadCommonDefaults: vi.fn(),
	loadOpenAccountNames: vi.fn(),
	loadSymbolIsins: vi.fn(),
	loadOpenPositions: vi.fn()
}));

vi.mock('#lib/accountResolution/defaults', () => ({
	loadCommonDefaults: mocks.loadCommonDefaults,
	saveCommonDefaults: vi.fn()
}));
vi.mock('#lib/importers/existing', () => ({
	loadOpenAccountNames: mocks.loadOpenAccountNames,
	loadSymbolIsins: mocks.loadSymbolIsins,
	loadOpenPositions: mocks.loadOpenPositions
}));
vi.mock('#lib/services/appService', () => ({
	default: { getDefaultCurrency: async () => 'EUR' }
}));

import DistributionConfigForm from '#lib/importers/DistributionConfigForm.svelte';
import IbkrConfigForm from '#lib/importers/ibkr/IbkrConfigForm.svelte';
import type { IbkrConfig } from '#lib/importers/ibkr/config';

const input = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

function bookFacts(accounts: string[], positions?: Map<string, string[]>) {
	mocks.loadCommonDefaults.mockResolvedValue({});
	mocks.loadOpenAccountNames.mockResolvedValue(new Set(accounts));
	mocks.loadSymbolIsins.mockResolvedValue([['VGEB', 'IE00BH04GL39']]);
	if (positions) mocks.loadOpenPositions.mockResolvedValue(positions);
	else mocks.loadOpenPositions.mockRejectedValue(new Error('no ledger'));
}

afterEach(cleanup);

describe('DistributionConfigForm', () => {
	it('shows built-in defaults as guessed, never explicit', async () => {
		bookFacts(['Assets:Investment:IB:Cash:EUR']);
		render(DistributionConfigForm, {
			value: { brokerName: 'IB' },
			builtInDefaults: { cash: 'Assets:Investment:IB:Cash:{currency}' },
			onchange: vi.fn()
		});
		await waitFor(() =>
			expect(input(/^Cash account/).placeholder).toBe('Assets:Investment:IB:Cash:EUR')
		);
		expect(screen.getByText('guessed (built-in default)')).toBeTruthy();
		expect(input(/^Cash account/).classList.contains('input-error')).toBe(false);
	});

	it('hints on Broker when a {broker} template cannot fill', async () => {
		bookFacts(['Assets:Investment:IB:Cash:EUR']);
		mocks.loadCommonDefaults.mockResolvedValue({
			cash: 'Assets:Investment:{broker}:Cash:{currency}'
		});
		render(DistributionConfigForm, {
			value: {},
			builtInDefaults: { cash: 'Assets:Investment:IB:Cash:{currency}' },
			onchange: vi.fn()
		});
		await waitFor(() => expect(screen.getByText(/needed to fill/)).toBeTruthy());
		expect(input(/^Broker/).classList.contains('input-warning')).toBe(true);
	});

	it('shows no broker hint once a broker name is set', async () => {
		bookFacts(['Assets:Investment:IB:Cash:EUR']);
		mocks.loadCommonDefaults.mockResolvedValue({
			cash: 'Assets:Investment:{broker}:Cash:{currency}'
		});
		render(DistributionConfigForm, {
			value: { brokerName: 'IB' },
			builtInDefaults: { cash: 'Assets:Investment:IB:Cash:{currency}' },
			onchange: vi.fn()
		});
		await waitFor(() =>
			expect(input(/^Cash account/).placeholder).toBe('Assets:Investment:IB:Cash:EUR')
		);
		expect(screen.queryByText(/needed to fill/)).toBeNull();
		expect(input(/^Broker/).classList.contains('input-warning')).toBe(false);
	});

	it('offers the suggested broker name as a one-click accept', async () => {
		bookFacts(['Assets:Investment:N26:Cash:EUR']);
		const onchange = vi.fn();
		render(DistributionConfigForm, {
			value: {},
			importerId: 'n26',
			builtInDefaults: { cash: 'Assets:Investment:IB:Cash:{currency}' },
			onchange
		});
		// The book leg 'N26' matches the n26 importer hint once normalized.
		const chip = await screen.findByRole('button', { name: /Use suggested: N26/ });
		await fireEvent.click(chip);
		expect(onchange).toHaveBeenLastCalledWith({ brokerName: 'N26' });
	});

	it('hides the suggestion chip once the broker name matches', async () => {
		bookFacts(['Assets:Investment:N26:Cash:EUR']);
		render(DistributionConfigForm, {
			value: { brokerName: 'N26' },
			importerId: 'n26',
			builtInDefaults: { cash: 'Assets:Investment:IB:Cash:{currency}' },
			onchange: vi.fn()
		});
		await waitFor(() =>
			expect(input(/^Cash account/).placeholder).toBe('Assets:Investment:IB:Cash:EUR')
		);
		expect(screen.queryByRole('button', { name: /Use suggested/ })).toBeNull();
	});

	it('merges display overrides over the config own values, keeping typed rows visible', async () => {
		bookFacts(['Expenses:Tax:IB', 'Assets:Bank:N26']);
		render(DistributionConfigForm, {
			value: { brokerName: 'IB', withholdingTaxAccount: 'Expenses:Tax:IB' },
			displayOverrides: { cash: 'Assets:Bank:N26' },
			onchange: vi.fn()
		});
		// The typed withholding tax account keeps its value and explicit provenance,
		// even though displayOverrides replaces nothing of it.
		await waitFor(() => expect(input(/^Cash account/).placeholder).toBe('Assets:Bank:N26'));
		expect(input(/^Withholding tax account/).value).toBe('Expenses:Tax:IB');
		// Both the typed row and the display-overridden cash row read explicit.
		expect(screen.getAllByText('explicit').length).toBeGreaterThan(0);
		expect(input(/^Withholding tax account/).classList.contains('input-error')).toBe(false);
		// The display override shows as the cash row's resolved value.
		await waitFor(() => expect(input(/^Cash account/).placeholder).toBe('Assets:Bank:N26'));
	});

	it('flags a {symbol} template only when no held symbol produces an open account', async () => {
		// VGEB and VWCE are held under the broker root; only VGEB's account is open.
		bookFacts(
			['Assets:Investment:IB:Cash:EUR', 'Income:IB:VGEB'],
			new Map([
				['VGEB', ['Assets:Investment:IB:VGEB']],
				['VWCE', ['Assets:Investment:IB:VWCE']]
			])
		);
		render(DistributionConfigForm, {
			value: { brokerName: 'IB' },
			builtInDefaults: { distribution: 'Income:{broker}:{symbol}' },
			onchange: vi.fn()
		});
		await waitFor(() =>
			expect(input(/^Distribution \(dividend\)/).placeholder).toBe('Income:IB:VGEB')
		);
		expect(input(/^Distribution \(dividend\)/).classList.contains('input-error')).toBe(false);
	});

	it('flags a {symbol} template when no held symbol has an open account', async () => {
		bookFacts(
			['Assets:Investment:IB:Cash:EUR'],
			new Map([
				['VGEB', ['Assets:Investment:IB:VGEB']],
				['VWCE', ['Assets:Investment:IB:VWCE']]
			])
		);
		render(DistributionConfigForm, {
			value: { brokerName: 'IB' },
			builtInDefaults: { distribution: 'Income:{broker}:{symbol}' },
			onchange: vi.fn()
		});
		await waitFor(() =>
			expect(input(/^Distribution \(dividend\)/).classList.contains('input-error')).toBe(true)
		);
	});

	it('does not flag a {symbol} template without position information', async () => {
		bookFacts(['Assets:Investment:IB:Cash:EUR']); // positions fail to load
		render(DistributionConfigForm, {
			value: { brokerName: 'IB' },
			builtInDefaults: { distribution: 'Income:{broker}:{symbol}' },
			onchange: vi.fn()
		});
		await waitFor(() =>
			expect(input(/^Distribution \(dividend\)/).placeholder).toBe('Income:IB:VGEB')
		);
		expect(input(/^Distribution \(dividend\)/).classList.contains('input-error')).toBe(false);
	});

	it('suggests a broker name from the book accounts for the importer', async () => {
		bookFacts(['Assets:Investment:IB:Cash:EUR', 'Assets:Investment:Scalable:Cash:EUR']);
		render(DistributionConfigForm, { value: {}, importerId: 'ibkr', onchange: vi.fn() });
		await waitFor(() => expect(input(/^Broker/).placeholder).toBe('e.g. IB'));
	});

	it('marks a saved explicit value that equals the built-in default', async () => {
		bookFacts(['Assets:Investment:IB:Cash:EUR']);
		render(DistributionConfigForm, {
			value: { brokerName: 'IB', cashAccount: 'Assets:Investment:IB:Cash:{currency}' },
			builtInDefaults: { cash: 'Assets:Investment:IB:Cash:{currency}' },
			onchange: vi.fn()
		});
		await waitFor(() => expect(screen.getByText('same as the built-in default')).toBeTruthy());
		// A custom explicit value gets no such marker.
		expect(screen.getAllByText('same as the built-in default')).toHaveLength(1);
	});
});

describe('IbkrConfigForm clear-to-keep', () => {
	const value: IbkrConfig = {
		brokerName: 'IB',
		cashAccount: 'Assets:Investment:IB:Cash:{currency}',
		stockAccount: 'Assets:Investment:IB:Stocks:{symbol}',
		capitalGainAccount: 'Income:Investments:CapitalGain:IB',
		brokerInterestAccount: 'Income:Investments:Interest:IB',
		feesAccount: 'Expenses:Investments:IB:Fees',
		transferAccounts: { EUR: 'Assets:Bank-Accounts:N26' }
	};

	it('drops the field on clear instead of saving a partial keystroke', async () => {
		bookFacts(['Assets:Investment:IB:Cash:EUR']);
		const onchange = vi.fn();
		render(IbkrConfigForm, { value, onchange });
		const cash = input(/^Cash account/);
		await waitFor(() => expect(cash.value).toBe('Assets:Investment:IB:Cash:{currency}'));

		// Typing saves each keystroke; clearing must not keep the last partial value.
		await fireEvent.input(cash, { target: { value: 'A' } });
		expect(onchange).toHaveBeenLastCalledWith(expect.objectContaining({ cashAccount: 'A' }));
		await fireEvent.input(cash, { target: { value: '' } });
		expect(onchange).toHaveBeenLastCalledWith(expect.objectContaining({ cashAccount: undefined }));
	});
});
