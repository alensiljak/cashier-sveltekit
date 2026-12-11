/*
    Tests for the book-relevant symbol derivation of the Price Download
    feature. Only the pure planner is under test here — the import of
    ledgerWorkerClient is side-effect-safe (tests/setup.ts stubs Worker),
    and no query is ever sent.
*/
import { describe, expect, it } from 'vitest';
import {
	currencyClassifier,
	derivePriceSymbols,
	deriveSecuritySymbols
} from '#lib/services/prices/priceCurrencies';
import type { FiatCurrencies } from '#lib/services/fiatCurrencies';

const covers = (symbol: string) => ['USD', 'CHF', 'AUD', 'GBP'].includes(symbol);

/** A book with no `fiat` flags: the legacy identifier rule applies. */
const LEGACY: FiatCurrencies = { currencies: new Set(), declared: false };
const legacyIsCurrency = currencyClassifier(LEGACY);

function plan(input: Partial<Parameters<typeof derivePriceSymbols>[0]> = {}) {
	return derivePriceSymbols({
		base: 'EUR',
		declaredCommodities: [],
		userPairs: [],
		destinationPairs: [],
		isCurrency: legacyIsCurrency,
		covers,
		...input
	});
}

describe('currencyClassifier', () => {
	it('follows the declared fiat flags once the book has them', () => {
		const isCurrency = currencyClassifier({
			currencies: new Set(['EUR', 'USD']),
			declared: true
		});
		expect(isCurrency({ name: 'EUR' })).toBe(true);
		expect(isCurrency({ name: 'USD', ticker: 'USDT' })).toBe(true);
		// Declared, held at no cost, but not marked: a quantity, not money.
		expect(isCurrency({ name: 'BTC' })).toBe(false);
	});

	it('falls back to the identifier rule for a book without flags', () => {
		expect(legacyIsCurrency({ name: 'USD' })).toBe(true);
		expect(legacyIsCurrency({ name: 'VTI', ticker: 'VTI' })).toBe(false);
		expect(legacyIsCurrency({ name: 'VAN0004AU', apir: 'VAN0004AU' })).toBe(false);
	});

	it('flags move an identified commodity out of the securities bucket', () => {
		const result = plan({
			declaredCommodities: [{ name: 'VTI', ticker: 'VTI' }, { name: 'USD' }],
			isCurrency: currencyClassifier({ currencies: new Set(['USD', 'VTI']), declared: true })
		});
		// Money the provider cannot serve is a skipped candidate, not a security.
		expect(result.symbols).toEqual(['USD']);
		expect(result.securities).toEqual([]);
		expect(result.skippedUnsupported).toEqual(['VTI']);
	});
});

describe('derivePriceSymbols', () => {
	it('uses the declared commodities, deduplicated', () => {
		expect(
			plan({
				declaredCommodities: [{ name: 'USD' }, { name: 'USD' }, { name: 'CHF' }, { name: 'EUR' }]
			})
		).toEqual({
			symbols: ['USD', 'CHF'],
			invertedSymbols: [],
			skippedUnsupported: [],
			securities: []
		});
	});

	it('excludes the provider base and empty names', () => {
		const result = plan({
			declaredCommodities: [{ name: 'EUR' }, { name: '' }, { name: 'USD' }]
		});
		expect(result.symbols).toEqual(['USD']);
	});

	it('splits out currency candidates the provider cannot serve', () => {
		const result = plan({
			declaredCommodities: [{ name: 'USD' }, { name: 'TRY' }, { name: 'HUF' }]
		});
		expect(result.symbols).toEqual(['USD']);
		expect(result.skippedUnsupported).toEqual(['TRY', 'HUF']);
	});

	it('moves identifier-marked commodities to the securities bucket', () => {
		const result = plan({
			declaredCommodities: [
				{ name: 'VTI', ticker: 'VTI' },
				{ name: 'UBUD.DE', isin: 'LU0000000000' },
				{ name: 'USD' }
			]
		});
		expect(result.symbols).toEqual(['USD']);
		expect(result.securities).toEqual(['VTI', 'UBUD.DE']);
		expect(result.skippedUnsupported).toEqual([]);
	});

	it('reports an untagged commodity the provider cannot serve as skipped', () => {
		const result = plan({ declaredCommodities: [{ name: 'USD' }, { name: 'GOLD' }] });
		expect(result.symbols).toEqual(['USD']);
		expect(result.skippedUnsupported).toEqual(['GOLD']);
		expect(result.securities).toEqual([]);
	});

	it('writes maintained reverse-direction series in the book own direction', () => {
		// The book keeps `price USD 0.9 EUR` history: the engine coalesces both
		// directions of a pair (denser series wins), so a fresh EUR→USD series
		// would be ignored. The rates are fetched but written inverted,
		// extending the user's USD → EUR series.
		const result = plan({
			declaredCommodities: [{ name: 'CHF' }, { name: 'USD' }],
			userPairs: [{ base: 'USD', quote: 'EUR' }]
		});
		expect(result).toEqual({
			symbols: ['CHF'],
			invertedSymbols: ['USD'],
			skippedUnsupported: [],
			securities: []
		});
	});

	it('fetches normally when the book maintains the native direction', () => {
		// The book keeps EUR→CHF prices itself: same direction as ours, which
		// just extends the series.
		const result = plan({
			declaredCommodities: [{ name: 'CHF' }],
			userPairs: [{ base: 'EUR', quote: 'CHF' }]
		});
		expect(result.symbols).toEqual(['CHF']);
		expect(result.invertedSymbols).toEqual([]);
	});

	it('prefers the book series direction over pairs the app downloaded earlier', () => {
		const result = plan({
			declaredCommodities: [{ name: 'USD' }],
			userPairs: [{ base: 'USD', quote: 'EUR' }], // user's series: USD → EUR
			destinationPairs: [{ base: 'EUR', quote: 'USD' }] // app's earlier native download
		});
		expect(result.invertedSymbols).toEqual(['USD']);
	});

	it('follows the denser series when the user keeps both directions', () => {
		const usdEur = { base: 'USD', quote: 'EUR' };
		const eurUsd = { base: 'EUR', quote: 'USD' };
		// First-seen is the sparse EUR → USD, but USD → EUR has more directives.
		const inverted = plan({
			declaredCommodities: [{ name: 'USD' }],
			userPairs: [eurUsd, usdEur, usdEur, usdEur]
		});
		expect(inverted.invertedSymbols).toEqual(['USD']);
		const native = plan({
			declaredCommodities: [{ name: 'USD' }],
			userPairs: [usdEur, eurUsd, eurUsd]
		});
		expect(native.symbols).toEqual(['USD']);
	});

	it('uses the destination direction when the user keeps no series for the pair', () => {
		const result = plan({
			declaredCommodities: [{ name: 'USD' }],
			destinationPairs: [{ base: 'USD', quote: 'EUR' }]
		});
		expect(result.invertedSymbols).toEqual(['USD']);
	});

	it('returns empty sets when nothing is declared', () => {
		const result = plan();
		expect(result.symbols).toEqual([]);
		expect(result.invertedSymbols).toEqual([]);
		expect(result.skippedUnsupported).toEqual([]);
		expect(result.securities).toEqual([]);
	});
});

describe('deriveSecuritySymbols', () => {
	it('keeps covered commodities and reports identifier-marked misses as skipped', () => {
		const result = deriveSecuritySymbols({
			declaredCommodities: [
				{ name: 'VAN0004AU', apir: 'VAN0004AU' },
				{ name: 'VTI', ticker: 'VTI' },
				{ name: 'UNKNOWN', ticker: 'UNKNOWN' }
			],
			covered: ['VAN0004AU', 'VTI'],
			isCurrency: legacyIsCurrency
		});
		expect(result).toEqual({
			symbols: ['VAN0004AU', 'VTI'],
			invertedSymbols: [],
			skippedUnsupported: ['UNKNOWN'],
			securities: []
		});
	});

	it('does not report an uncovered currency as a skipped security', () => {
		const result = deriveSecuritySymbols({
			declaredCommodities: [
				{ name: 'EUR' },
				{ name: 'VTI', ticker: 'VTI' },
				{ name: 'UNKNOWN', ticker: 'UNKNOWN' }
			],
			covered: ['VTI'],
			isCurrency: legacyIsCurrency
		});
		expect(result.symbols).toEqual(['VTI']);
		expect(result.skippedUnsupported).toEqual(['UNKNOWN']);
	});

	it('deduplicates repeated commodity directives', () => {
		const result = deriveSecuritySymbols({
			declaredCommodities: [
				{ name: 'VAN0004AU', apir: 'VAN0004AU' },
				{ name: 'VAN0004AU', apir: 'VAN0004AU' }
			],
			covered: ['VAN0004AU'],
			isCurrency: legacyIsCurrency
		});
		expect(result.symbols).toEqual(['VAN0004AU']);
	});

	it('returns an empty plan when nothing is declared', () => {
		expect(
			deriveSecuritySymbols({ declaredCommodities: [], covered: [], isCurrency: legacyIsCurrency })
		).toEqual({
			symbols: [],
			invertedSymbols: [],
			skippedUnsupported: [],
			securities: []
		});
	});
});
