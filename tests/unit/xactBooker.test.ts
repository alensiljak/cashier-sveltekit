/*
    Tests for xactBooker: elided posting amounts are filled by the ledger engine.
*/
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureInitialized } from '#lib/services/rustledger';
import { bookXacts, copyElidedAmounts, isBookable } from '#lib/utils/xactBooker';
import { makeXact } from '../helpers/factories';

beforeAll(async () => {
	await ensureInitialized();
});

describe('bookXacts', () => {
	it('fills a simple elided posting with the negated amount', async () => {
		const xact = makeXact({
			date: '2026-12-01',
			postings: [
				{ account: 'Expenses:Dining', amount: 30.9, currency: 'EUR' },
				{ account: 'Liabilities:CreditCard' }
			]
		});

		await bookXacts([xact]);

		expect(xact.postings[1].amount).toBe(-30.9);
		expect(xact.postings[1].currency).toBe('EUR');
	});

	it('takes the amount and currency of a costed buy from the cost', async () => {
		const xact = makeXact({
			date: '2026-12-01',
			postings: [
				{
					account: 'Assets:Investments:Brokerage:BND',
					amount: 4,
					currency: 'BND',
					costAmount: 71.45,
					costCurrency: 'EUR'
				},
				{ account: 'Assets:Investments:Brokerage:Cash-EUR' }
			]
		});

		await bookXacts([xact]);

		expect(xact.postings[1].amount).toBeCloseTo(-285.8);
		expect(xact.postings[1].currency).toBe('EUR');
	});

	it('fills against a total price without touching the price itself', async () => {
		const xact = makeXact({
			date: '2026-12-01',
			postings: [
				{
					account: 'Assets:Usd',
					amount: -2.72,
					currency: 'USD',
					priceAmount: 2.44,
					priceCurrency: 'EUR',
					totalPrice: true
				},
				{ account: 'Assets:Eur' }
			]
		});

		await bookXacts([xact]);

		expect(xact.postings[1].amount).toBeCloseTo(2.44, 2);
		expect(xact.postings[1].currency).toBe('EUR');
		expect(xact.postings[0].priceAmount).toBe(2.44);
		expect(xact.postings[0].totalPrice).toBe(true);
	});

	it('leaves the posting empty when the weight splits across currencies', async () => {
		const xact = makeXact({
			date: '2026-12-01',
			postings: [
				{ account: 'Assets:Usd', amount: 1, currency: 'USD' },
				{ account: 'Assets:Eur', amount: 1, currency: 'EUR' },
				{ account: 'Expenses:Other' }
			]
		});

		await bookXacts([xact]);

		expect(xact.postings[2].amount).toBeUndefined();
	});

	it('leaves an explicit zero amount alone', async () => {
		const xact = makeXact({
			date: '2026-12-01',
			postings: [
				{ account: 'Expenses:Food', amount: 5, currency: 'EUR' },
				{ account: 'Assets:Cash', amount: 0, currency: 'EUR' },
				{ account: 'Assets:Bank' }
			]
		});

		await bookXacts([xact]);

		expect(xact.postings[1].amount).toBe(0);
		expect(xact.postings[2].amount).toBe(-5);
	});

	it('does not touch a transaction without a blank posting', async () => {
		const xact = makeXact({
			date: '2026-12-01',
			postings: [
				{ account: 'Expenses:Food', amount: 5, currency: 'EUR' },
				{ account: 'Assets:Cash', amount: -5, currency: 'EUR' }
			]
		});

		await bookXacts([xact]);

		expect(xact.postings.map((p) => p.amount)).toEqual([5, -5]);
	});

	it('skips balance assertions', async () => {
		const xact = makeXact({
			date: '2026-12-01',
			balanceAssertion: { account: 'Assets:Cash', amount: 10, currency: 'EUR' },
			postings: [{ account: 'Assets:Cash' }, { account: 'Assets:Bank' }]
		});

		expect(isBookable(xact)).toBe(false);
		await bookXacts([xact]);

		expect(xact.postings[0].amount).toBeUndefined();
	});

	it('maps positionally when two postings share an account', async () => {
		const cash = 'Assets:Investments:Brokerage:Cash';
		const xact = makeXact({
			date: '2026-12-01',
			postings: [
				{ account: cash, amount: 10, currency: 'EUR' },
				{ account: cash, amount: 5, currency: 'EUR' },
				{ account: 'Income:Gain' }
			]
		});

		await bookXacts([xact]);

		expect(xact.postings[2].amount).toBe(-15);
	});

	it('books several transactions in one batch regardless of their dates', async () => {
		const mk = (date: string, amount: number) =>
			makeXact({
				date,
				postings: [
					{ account: 'Expenses:Food', amount, currency: 'EUR' },
					{ account: 'Assets:Cash' }
				]
			});
		const xacts = [mk('2026-12-05', 1), mk('2026-01-01', 2), mk('2026-06-01', 3)];

		await bookXacts(xacts);

		expect(xacts.map((x) => x.postings[1].amount)).toEqual([-1, -2, -3]);
	});

	it('still books the others when one transaction in the batch is unparseable', async () => {
		const good = makeXact({
			date: '2026-12-01',
			postings: [
				{ account: 'Expenses:Food', amount: 7, currency: 'EUR' },
				{ account: 'Assets:Cash' }
			]
		});
		const bad = makeXact({
			date: '2026-12-01',
			postings: [
				{ account: 'not a valid account', amount: 7, currency: 'EUR' },
				{ account: 'Assets:Cash' }
			]
		});

		await bookXacts([bad, good]);

		expect(good.postings[1].amount).toBe(-7);
	});
});

describe('copyElidedAmounts', () => {
	it('copies nothing when the booked postings do not line up', () => {
		const xact = makeXact({
			postings: [
				{ account: 'Expenses:Food', amount: 5, currency: 'EUR' },
				{ account: 'Assets:Cash' }
			]
		});

		const ok = copyElidedAmounts(xact, [
			{ account: 'Expenses:Food', units: { number: '5', currency: 'EUR' } },
			{ account: 'Assets:Other', units: { number: '-5', currency: 'EUR' } }
		]);

		expect(ok).toBe(false);
		expect(xact.postings[1].amount).toBeUndefined();
	});
});
