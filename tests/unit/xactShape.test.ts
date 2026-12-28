/*
    Tests for the row-shape classifier and account-name shortening of the journal list.
*/
import { describe, expect, test } from 'vitest';
import { Xact, type Posting } from '#lib/data/model';
import { classifyXact, shortenAccountName } from '#lib/utils/xactShape';
import { makePosting } from '../helpers/factories';

function posting(amount: number | undefined, extra: Partial<Posting> = {}): Posting {
	return makePosting({ account: 'Assets:Bank', amount, currency: 'USD', ...extra });
}

function xactOf(...postings: Posting[]): Xact {
	const xact = new Xact();
	xact.postings = postings;
	return xact;
}

describe('classifyXact', () => {
	test('1:1 payment', () => {
		const xact = xactOf(
			posting(-4.5, { account: 'Assets:Bank:Checking' }),
			posting(4.5, { account: 'Expenses:Groceries:Milk' })
		);
		expect(classifyXact(xact)).toBe('from-to');
	});

	test('1:1 transfer, destination listed first', () => {
		const xact = xactOf(
			posting(500, { account: 'Assets:Bank:Savings' }),
			posting(-500, { account: 'Assets:Bank:Checking' })
		);
		expect(classifyXact(xact)).toBe('from-to');
	});

	test('1:n split', () => {
		expect(classifyXact(xactOf(posting(-3500), posting(3100), posting(400)))).toBe('split');
	});

	test('n:1 mirror split', () => {
		expect(classifyXact(xactOf(posting(-10), posting(-20), posting(30)))).toBe('split-mirror');
	});

	test('elided amount', () => {
		expect(classifyXact(xactOf(posting(-4.5), posting(undefined)))).toBe('full');
	});

	test('cost annotation', () => {
		const xact = xactOf(posting(1, { costAmount: 13.2, costCurrency: 'USD' }), posting(-13.2));
		expect(classifyXact(xact)).toBe('full');
	});

	test('price annotation', () => {
		const xact = xactOf(posting(10, { priceAmount: 1.95, priceCurrency: 'USD' }), posting(-19.5));
		expect(classifyXact(xact)).toBe('full');
	});

	test('two currencies', () => {
		expect(classifyXact(xactOf(posting(-10), posting(9, { currency: 'EUR' })))).toBe('full');
	});

	test('zero amount', () => {
		expect(classifyXact(xactOf(posting(-10), posting(10), posting(0)))).toBe('full');
	});

	test('balance assertion', () => {
		const xact = xactOf();
		xact.balanceAssertion = { account: 'Assets:Bank', amount: 10, currency: 'USD' };
		expect(classifyXact(xact)).toBe('full');
	});

	test('no postings', () => {
		expect(classifyXact(xactOf())).toBe('full');
	});

	test('n:n', () => {
		const xact = xactOf(posting(-10), posting(-20), posting(15), posting(15));
		expect(classifyXact(xact)).toBe('full');
	});
});

describe('shortenAccountName', () => {
	test.each([
		['Expenses:Groceries:Milk', 'Groceries:Milk'],
		['Assets:Bank:Bank-Name:Cash:EUR', 'Bank:Bank-Name:Cash:EUR'],
		['Liabilities:Card', 'Card'],
		['Equity:Opening', 'Opening'],
		['Income:Salary', 'Salary'],
		['Trading:Bank:Cash', 'Trading:Bank:Cash'],
		['Assets', 'Assets']
	])('%s → %s', (account, expected) => {
		expect(shortenAccountName(account)).toBe(expected);
	});
});
