/*
    The one place that answers "is this commodity money?". Only the pure
    classifier is under test — `loadFiatCurrencies` needs a live worker, and its
    inputs are exactly what these cases cover.
*/
import { describe, expect, it } from 'vitest';
import {
	decimalsForCurrency,
	fiatFromCommodities,
	isFiatFlag,
	isMoney
} from '#lib/services/fiatCurrencies';

describe('isFiatFlag', () => {
	it('accepts the boolean the engine parses', () => {
		expect(isFiatFlag(true)).toBe(true);
	});

	it('accepts a quoted flag, which parses as a string', () => {
		expect(isFiatFlag('true')).toBe(true);
		expect(isFiatFlag('TRUE')).toBe(true);
	});

	it('rejects everything else, including an absent flag', () => {
		expect(isFiatFlag(false)).toBe(false);
		expect(isFiatFlag('false')).toBe(false);
		expect(isFiatFlag(undefined)).toBe(false);
		expect(isFiatFlag(null)).toBe(false);
		expect(isFiatFlag(1)).toBe(false);
	});
});

describe('fiatFromCommodities', () => {
	it('marks fiat-flagged commodities as money', () => {
		const fiat = fiatFromCommodities([
			{ currency: 'EUR', meta: { name: 'Euro', fiat: true } },
			{ currency: 'VTI', meta: { name: 'Vanguard Total Stock Market ETF', ticker: 'VTI' } }
		]);
		expect(fiat.declared).toBe(true);
		expect([...fiat.currencies]).toEqual(['EUR']);
	});

	it('counts an explicit FALSE as adoption without making it money', () => {
		const fiat = fiatFromCommodities([
			{ currency: 'EUR', meta: { fiat: true } },
			{ currency: 'BTC', meta: { fiat: false } }
		]);
		expect(fiat.declared).toBe(true);
		expect(isMoney(fiat, 'BTC')).toBe(false);
	});

	it('always includes the operating currencies, which need no annotation', () => {
		const fiat = fiatFromCommodities([{ currency: 'USD', meta: { fiat: true } }], ['EUR']);
		expect([...fiat.currencies].sort()).toEqual(['EUR', 'USD']);
	});

	it('reports no adoption for a book with no fiat keys', () => {
		const fiat = fiatFromCommodities([
			{ currency: 'EUR', meta: { name: 'Euro' } },
			{ currency: 'VTI', meta: { ticker: 'VTI' } }
		]);
		expect(fiat.declared).toBe(false);
		expect(fiat.currencies.size).toBe(0);
	});
});

describe('decimalsForCurrency', () => {
	const fiat = fiatFromCommodities([{ currency: 'EUR', meta: { fiat: true } }]);

	it('shows money to 2 decimals', () => {
		expect(decimalsForCurrency(fiat, 'EUR')).toBe(2);
	});

	it('keeps full precision for a held quantity', () => {
		expect(decimalsForCurrency(fiat, 'AAPL')).toBe(4);
	});
});
