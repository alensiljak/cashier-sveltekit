/*
    currency-converter.spec.ts's page behavior (e2e: tests/e2e/currency-converter.spec.ts)
    as a component test: /currency-converter?from=..&to=.. renders the conversion
    result in EUR, or the "No conversion path" error alert. The worker boundary
    is mocked (the engine-side guard is covered in
    tests/unit/ledgerWorkerConvert.integration.test.ts); the page debounces
    the conversion by 400 ms, so these tests use real timers with waitFor.
*/
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('#lib/services/ledgerWorkerClient', async () =>
	(await import('../helpers/renderRoute')).ledgerWorkerModule()
);
vi.mock('#lib/utils/notifier', () => ({
	default: { init: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));

import CurrencyConverterPage from '../../src/routes/currency-converter/+page.svelte';
import { SettingKeys, settings } from '#lib/settings';
import {
	ledgerWorkerMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	setRoute,
	stubBrowserGaps
} from '../helpers/renderRoute';

beforeEach(async () => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	await settings.set(SettingKeys.currency, 'EUR');
	ledgerWorkerMock.getCurrencies.mockResolvedValue(['AUD', 'EUR', 'USD', 'VTI']);
});

afterEach(() => {
	cleanup();
});

/** Renders the page at /currency-converter?from=..&to=.. and types an amount. */
async function renderConverter(from: string, to: string, amount: string) {
	setRoute(`http://localhost/currency-converter?from=${from}&to=${to}`, {}, '/currency-converter');
	const page = render(CurrencyConverterPage);
	await waitFor(() => {
		expect(page.container.querySelector('.loading-spinner')).toBeNull();
		expect(page.container.querySelector('input[type="number"]')).toBeTruthy();
	});
	const amountInput = page.container.querySelector('input[type="number"]') as HTMLInputElement;
	await fireEvent.input(amountInput, { target: { value: amount } });
	return page;
}

describe('currency converter page', () => {
	it('converts a pair the price table covers and shows the result in the target currency', async () => {
		ledgerWorkerMock.convertCurrency.mockResolvedValue({ number: '221.0000', currency: 'EUR' });

		const page = await renderConverter('VTI', 'EUR', '1');

		await waitFor(
			() => {
				const result = page.container.querySelector('p.text-3xl');
				expect(result?.textContent).toContain('EUR');
				expect(result?.textContent).not.toContain('VTI');
			},
			{ timeout: 3000 }
		);
		expect(ledgerWorkerMock.convertCurrency).toHaveBeenCalledWith(1, 'VTI', 'EUR');
	});

	it('shows the "No conversion path" error instead of the unchanged input', async () => {
		// the worker guard's error, surfaced by the client as a rejected call
		ledgerWorkerMock.convertCurrency.mockRejectedValue(
			new Error('No conversion path from AUD to EUR')
		);

		const page = await renderConverter('AUD', 'EUR', '100');

		await waitFor(
			() => {
				const alert = page.container.querySelector('.alert-error');
				expect(alert?.textContent).toContain('No conversion path from AUD to EUR');
			},
			{ timeout: 3000 }
		);
	});
});
