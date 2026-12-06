/*
    The home card computes repayment amounts once, on mount, which happens while the
    app is still initializing the ledger engine. The engine answers queries with an
    empty result until then, so the amount must be loaded before it is read: the row
    used to show "0.00" (no currency) until the card was re-mounted.
*/
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ledger = vi.hoisted(() => {
	const state = {
		loaded: false,
		rows: [] as unknown[][]
	};
	const client = {
		get isLoaded(): boolean {
			return state.loaded;
		},
		loaded: { subscribe: (run: (value: boolean) => void) => (run(state.loaded), () => {}) },
		version: { subscribe: (run: (value: number) => void) => (run(0), () => {}) },
		async ensureLoaded(): Promise<void> {
			state.loaded = true;
		},
		async query(): Promise<{ columns: string[]; rows: unknown[][]; errors: unknown[] }> {
			if (!state.loaded) return { columns: [], rows: [], errors: [] };
			return { columns: ['balance', 'currency'], rows: state.rows, errors: [] };
		}
	};
	return { state, client };
});

vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('$app/paths', async () => (await import('../helpers/renderRoute')).pathsModule());
vi.mock('#lib/services/ledgerWorkerClient', () => ({ default: ledger.client }));
vi.mock('#lib/services/ledgerReload', async () =>
	(await import('../helpers/renderRoute')).ledgerReloadModule()
);
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/utils/notifier', () => ({
	default: { init: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));

import ScheduledXactsCard from '#lib/components/ScheduledXactsCard.svelte';
import { ScheduledTransaction } from '#lib/data/model';
import { addScx } from '#lib/services/scxService';
import { makeXact } from '../helpers/factories';
import { resetAppMocks, stubBrowserGaps } from '../helpers/renderRoute';
import { seedDemoData } from '../helpers/seedDemo';

async function seedRepayment() {
	const scx = new ScheduledTransaction();
	scx.nextDate = '2030-01-01';
	scx.period = 'Months';
	scx.endDate = null;
	scx.repayment = true;
	scx.transaction = makeXact({
		date: scx.nextDate,
		payee: 'Credit Card Payoff',
		postings: [
			{ account: 'Assets:Bank:Checking', currency: 'EUR' },
			{ account: 'Liabilities:CreditCard', currency: 'EUR' }
		]
	});
	await addScx([scx]);
}

async function repaymentRow(container: HTMLElement): Promise<string> {
	return waitFor(
		() => {
			const row = [...container.querySelectorAll('div')].find(
				(element) =>
					element.className.includes('flex-row') &&
					element.textContent?.includes('Credit Card Payoff')
			);
			const text = row?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
			expect(text).toContain('EUR');
			return text;
		},
		{ timeout: 5000 }
	);
}

beforeEach(async () => {
	stubBrowserGaps();
	resetAppMocks();
	ledger.state.loaded = false;
	ledger.state.rows = [[-1500, 'EUR']];
	await seedDemoData();
	await seedRepayment();
});

afterEach(() => {
	cleanup();
});

describe('ScheduledXactsCard', () => {
	it('shows the repayment amount when the ledger loads after the card mounts', async () => {
		const { container } = render(ScheduledXactsCard);

		expect(await repaymentRow(container)).toBe('01.01. Credit Card Payoff -1,500.00 EUR');
	});
});
