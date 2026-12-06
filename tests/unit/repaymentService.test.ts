/*
    repaymentService: amounts come from the ledger balance, so the engine has to be
    loaded before the query. An unloaded engine answers every query with an empty
    result, which used to read as a zero balance and left the home card showing
    "0.00" for a repayment until the card was re-mounted.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ledger = vi.hoisted(() => {
	const state = {
		loaded: false,
		failLoad: false,
		rows: [] as unknown[][],
		ensureLoadedCalls: 0
	};
	const client = {
		get isLoaded(): boolean {
			return state.loaded;
		},
		async ensureLoaded(): Promise<void> {
			state.ensureLoadedCalls++;
			if (state.failLoad) throw new Error('worker unavailable');
			state.loaded = true;
		},
		async query(): Promise<{ columns: string[]; rows: unknown[][]; errors: unknown[] }> {
			if (!state.loaded) return { columns: [], rows: [], errors: [] };
			return {
				columns: state.rows.length ? ['balance', 'currency'] : [],
				rows: state.rows,
				errors: []
			};
		}
	};
	return { state, client };
});

vi.mock('#lib/services/ledgerWorkerClient', () => ({ default: ledger.client }));

import type { Xact } from '#lib/data/model';
import { ScheduledTransaction } from '#lib/data/model';
import { applyRepaymentAmounts } from '#lib/services/repaymentService';
import { XactAugmenter } from '#lib/utils/xactAugmenter';
import { makePosting, makeXact } from '../helpers/factories';

/** A credit-card payoff template: the Liabilities amount is filled in from the ledger. */
function repayment(properties: Partial<Xact> = {}): ScheduledTransaction {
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
		],
		...properties
	});
	return scx;
}

function plain(): ScheduledTransaction {
	const scx = new ScheduledTransaction();
	scx.nextDate = '2030-02-01';
	scx.period = 'Months';
	scx.endDate = null;
	scx.transaction = makeXact({
		date: scx.nextDate,
		payee: 'Rent',
		postings: [
			{ account: 'Expenses:Rent', amount: 900, currency: 'EUR' },
			{ account: 'Assets:Bank:Checking', currency: 'EUR' }
		]
	});
	return scx;
}

const postingsOf = (scx: ScheduledTransaction) => scx.transaction!.postings;
const liability = (scx: ScheduledTransaction) =>
	postingsOf(scx).find((p) => p.account === 'Liabilities:CreditCard')!;
const asset = (scx: ScheduledTransaction) =>
	postingsOf(scx).find((p) => p.account === 'Assets:Bank:Checking')!;

beforeEach(() => {
	ledger.state.loaded = false;
	ledger.state.failLoad = false;
	ledger.state.rows = [];
	ledger.state.ensureLoadedCalls = 0;
});

describe('applyRepaymentAmounts', () => {
	it('loads the ledger before reading the balance', async () => {
		ledger.state.rows = [[-1500, 'EUR']];
		const scx = repayment();

		await applyRepaymentAmounts([scx]);

		expect(ledger.state.ensureLoadedCalls).toBe(1);
		expect(liability(scx).amount).toBe(1500);
		expect(liability(scx).currency).toBe('EUR');
		expect(asset(scx).amount).toBeUndefined();
	});

	it('shows the balance on the amount the home card displays', async () => {
		ledger.state.rows = [[-1500, 'EUR']];
		const scx = repayment();

		await applyRepaymentAmounts([scx]);
		const [amount] = await XactAugmenter.calculateXactAmounts([scx.transaction!]);

		expect(amount).toEqual({ quantity: -1500, currency: 'EUR' });
	});

	it('treats an empty result as a zero balance once the ledger is loaded', async () => {
		const scx = repayment();

		await applyRepaymentAmounts([scx]);

		expect(ledger.state.ensureLoadedCalls).toBe(1);
		expect(liability(scx).amount).toBe(0);
	});

	it('does not load the ledger when no transaction is a repayment', async () => {
		const scxs = [plain()];

		await applyRepaymentAmounts(scxs);

		expect(ledger.state.ensureLoadedCalls).toBe(0);
		expect(asset(scxs[0]).amount).toBeUndefined();
	});

	it('keeps the stored amounts when the ledger cannot be loaded', async () => {
		ledger.state.failLoad = true;
		const scx = repayment();
		liability(scx).amount = 42;
		scx.transaction!.postings[0] = makePosting({
			account: 'Assets:Bank:Checking',
			amount: -42,
			currency: 'EUR'
		});

		await applyRepaymentAmounts([scx]);

		expect(liability(scx).amount).toBe(42);
		expect(asset(scx).amount).toBe(-42);
	});
});
