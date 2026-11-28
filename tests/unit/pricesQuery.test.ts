/*
	String-level tests for the /ledger/prices page query builder — the
	integration test (pricesQuery.integration.test.ts) runs the same queries
	through the real WASM engine.
*/
import { describe, expect, it } from 'vitest';
import {
	buildPricesQuery,
	dupCount,
	mapPriceRows,
	PRICES_PAGE_SIZE,
	type PriceRow
} from '#lib/services/prices/pricesQuery';
import { BQL_NEVER_MATCH } from '#lib/utils/bql';

describe('buildPricesQuery', () => {
	it('selects newest first and over-fetches by one to detect more pages', () => {
		expect(buildPricesQuery({}, null, 0, PRICES_PAGE_SIZE)).toBe(
			`SELECT date, currency, amount FROM prices ORDER BY date DESC, currency DESC, amount DESC LIMIT ${PRICES_PAGE_SIZE + 1}`
		);
	});

	it('filters by exact date with an unquoted BQL date literal', () => {
		const q = buildPricesQuery({ date: '2026-03-01' }, null, 0, 30);
		expect(q).toContain('WHERE date = 2026-03-01');
	});

	it('ignores a malformed date filter instead of emitting an invalid literal', () => {
		const q = buildPricesQuery({ date: '2026-03' }, null, 0, 30);
		expect(q).not.toContain('WHERE');
	});

	it('filters security as a case-insensitive literal substring on `currency`', () => {
		expect(buildPricesQuery({ security: 'vti' }, null, 0, 30)).toContain('currency ~ "(?i)vti"');
	});

	it('escapes regex metacharacters in the security filter', () => {
		expect(buildPricesQuery({ security: 'UBUD.DE' }, null, 0, 30)).toContain(
			'currency ~ "(?i)UBUD\\.DE"'
		);
	});

	it('quotes a security containing a double quote with single quotes', () => {
		expect(buildPricesQuery({ security: 'a"b' }, null, 0, 30)).toContain(`currency ~ '(?i)a"b'`);
	});

	it('never matches a filter value containing both quote characters', () => {
		expect(buildPricesQuery({ security: `a"b'c` }, null, 0, 30)).toContain(BQL_NEVER_MATCH);
	});

	it('filters the quote currency via currency(amount)', () => {
		expect(buildPricesQuery({ currency: 'eur' }, null, 0, 30)).toContain(
			'currency(amount) ~ "(?i)eur"'
		);
	});

	it('adds a cursor clause that re-includes the cursor key for same-day duplicates', () => {
		const q = buildPricesQuery({}, { date: '2026-01-03', security: 'VTI' }, 0, 30);
		expect(q).toContain(
			'((date < 2026-01-03) OR (date = 2026-01-03 AND currency < "VTI") OR (date = 2026-01-03 AND currency = "VTI"))'
		);
	});

	it('widens the LIMIT by the number of already-loaded rows sharing the cursor key', () => {
		const q = buildPricesQuery({}, { date: '2026-01-03', security: 'VTI' }, 2, 30);
		expect(q).toContain(`LIMIT ${30 + 1 + 2}`);
	});

	it('ANDs filters and cursor together', () => {
		const q = buildPricesQuery({ security: 'VTI' }, { date: '2026-01-03', security: 'VTI' }, 0, 30);
		expect(q).toContain('currency ~ "(?i)VTI" AND ((date < 2026-01-03)');
	});
});

describe('mapPriceRows', () => {
	it('maps date/currency/amount cells, splitting amount into number and quote currency', () => {
		const rows = mapPriceRows(
			['date', 'currency', 'amount'],
			[['2026-07-01', 'VTI', { number: '221.00', currency: 'EUR' }]]
		);
		expect(rows).toEqual([{ date: '2026-07-01', security: 'VTI', amount: 221, currency: 'EUR' }]);
	});

	it('tolerates a missing amount cell', () => {
		const rows = mapPriceRows(['date', 'currency', 'amount'], [['2026-07-01', 'VTI', null]]);
		expect(rows).toEqual([{ date: '2026-07-01', security: 'VTI', amount: NaN, currency: '' }]);
	});
});

describe('dupCount', () => {
	it('counts loaded rows sharing the cursor (date, security) key', () => {
		const loaded: PriceRow[] = [
			{ date: '2026-01-03', security: 'RING', amount: 32, currency: 'AUD' },
			{ date: '2026-01-01', security: 'VTI', amount: 101, currency: 'USD' },
			{ date: '2026-01-01', security: 'VTI', amount: 100, currency: 'USD' }
		];
		expect(dupCount(loaded, { date: '2026-01-01', security: 'VTI' })).toBe(2);
		expect(dupCount(loaded, { date: '2026-01-03', security: 'RING' })).toBe(1);
		expect(dupCount(loaded, { date: '2026-01-02', security: 'VTI' })).toBe(0);
	});
});
