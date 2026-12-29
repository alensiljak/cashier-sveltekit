/*
    Pure decisions of the guided Buy form (buy-trade-entry review task 7.6):
    picker sources, commodity derivation from holdings, and the validation
    that gates confirmation.
*/
import { describe, expect, it } from 'vitest';
import {
	accountsWithPrefix,
	buyFormMissingFields,
	deriveCommodityFromHoldings,
	securityAccountChoices
} from '#lib/tradeEntry/buyFormLogic';

describe('securityAccountChoices', () => {
	const names = [
		'Assets:Invest',
		'Assets:Invest:Brokerage:VTI',
		'Assets:Invest:Brokerage:Cash-EUR',
		'Assets:InvestOther:ETF',
		'Assets:Bank:Checking'
	];

	it('offers the root itself and its children, including zero-position accounts', () => {
		expect(securityAccountChoices(names, 'Assets:Invest')).toEqual([
			'Assets:Invest',
			'Assets:Invest:Brokerage:VTI',
			'Assets:Invest:Brokerage:Cash-EUR'
		]);
	});

	it('does not match sibling accounts that share a name prefix', () => {
		expect(securityAccountChoices(names, 'Assets:Invest')).not.toContain('Assets:InvestOther:ETF');
	});

	it('offers nothing when the root investment account is unset', () => {
		expect(securityAccountChoices(names, null)).toEqual([]);
		expect(securityAccountChoices(names, undefined)).toEqual([]);
		expect(securityAccountChoices(names, '')).toEqual([]);
	});
});

describe('accountsWithPrefix', () => {
	it('filters by prefix', () => {
		expect(accountsWithPrefix(['Assets:Cash', 'Expenses:Food', 'Assets:Bank'], 'Assets:')).toEqual([
			'Assets:Cash',
			'Assets:Bank'
		]);
	});
});

describe('deriveCommodityFromHoldings', () => {
	it('derives the single non-operating commodity', () => {
		expect(deriveCommodityFromHoldings({ VTI: 10, EUR: 100 }, ['EUR'])).toBe('VTI');
	});

	it('returns empty for zero holdings (first purchase)', () => {
		expect(deriveCommodityFromHoldings({}, ['EUR'])).toBe('');
		expect(deriveCommodityFromHoldings(undefined, ['EUR'])).toBe('');
	});

	it('returns empty when several commodities are held', () => {
		expect(deriveCommodityFromHoldings({ VTI: 10, BND: 5 }, ['EUR'])).toBe('');
	});

	it('ignores zero balances and operating currencies', () => {
		expect(deriveCommodityFromHoldings({ VTI: 0, EUR: 100 }, ['EUR'])).toBe('');
		expect(deriveCommodityFromHoldings({ EUR: 100, USD: 50 }, ['EUR', 'USD'])).toBe('');
	});
});

describe('buyFormMissingFields', () => {
	const valid = {
		date: '2026-12-29',
		securityAccount: 'Assets:Invest:Brokerage:VTI',
		cashAccount: 'Assets:Bank:Checking',
		commodity: 'VTI',
		quantity: 23,
		price: 21.323,
		priceCurrency: 'EUR',
		fee: undefined,
		feeAccount: ''
	};

	it('accepts complete input', () => {
		expect(buyFormMissingFields(valid)).toEqual([]);
	});

	it('accepts a zero fee without a fee account', () => {
		expect(buyFormMissingFields({ ...valid, fee: 0 })).toEqual([]);
	});

	it('requires every required field', () => {
		expect(
			buyFormMissingFields({
				...valid,
				date: '',
				securityAccount: '',
				cashAccount: '',
				commodity: '',
				quantity: undefined,
				price: undefined,
				priceCurrency: ''
			})
		).toEqual([
			'date',
			'security account',
			'cash account',
			'commodity',
			'quantity > 0',
			'price > 0',
			'price currency'
		]);
	});

	it('rejects zero or negative quantity and price', () => {
		expect(buyFormMissingFields({ ...valid, quantity: 0 })).toContain('quantity > 0');
		expect(buyFormMissingFields({ ...valid, quantity: -1 })).toContain('quantity > 0');
		expect(buyFormMissingFields({ ...valid, price: 0 })).toContain('price > 0');
		expect(buyFormMissingFields({ ...valid, price: -5 })).toContain('price > 0');
	});

	it('rejects a negative fee', () => {
		expect(buyFormMissingFields({ ...valid, fee: -1, feeAccount: 'Expenses:Fees' })).toContain(
			'fee ≥ 0'
		);
	});

	it('requires a fee account when the fee is above zero', () => {
		expect(buyFormMissingFields({ ...valid, fee: 1 })).toContain('fee account');
		expect(buyFormMissingFields({ ...valid, fee: 1, feeAccount: 'Expenses:Fees' })).toEqual([]);
	});
});
