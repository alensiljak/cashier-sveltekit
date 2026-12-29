/*
    Tests for the shared symbol resolution (symbols.ts): buildSymbolMap's
    config-wins overrides and SymbolMap.candidates / resolve.
*/
import { describe, expect, it } from 'vitest';
import { buildSymbolMap, SymbolMap } from '#lib/importers/symbols';

describe('buildSymbolMap', () => {
	it('lets config overrides win over book pairs for the same ISIN', () => {
		const map = buildSymbolMap([['BOOKSYM', 'IE00BZ163L38']], [], { IE00BZ163L38: 'CONFIGSYM' });
		expect(map.resolve({ isin: 'IE00BZ163L38' })).toBe('CONFIGSYM');
	});

	it('keeps book pairs for ISINs without an override', () => {
		const map = buildSymbolMap(
			[
				['A', 'ISIN_A'],
				['B', 'ISIN_B']
			],
			[],
			{ ISIN_A: 'X' }
		);
		expect(map.resolve({ isin: 'ISIN_B' })).toBe('B');
	});

	it('accepts SymbolEntry overrides, which also win per ISIN', () => {
		const map = buildSymbolMap([['BOOKSYM', 'IE00']], [['TICK', 'OVERRIDE', 'IE00']]);
		expect(map.resolve({ isin: 'IE00' })).toBe('OVERRIDE');
	});
});

describe('SymbolMap.candidates', () => {
	it('lists every symbol of a dual-listed ISIN, and resolve stays undefined', () => {
		const map = buildSymbolMap([
			['DGSE.MI', 'IE00BQZJBM26'],
			['WTED.DE', 'IE00BQZJBM26']
		]);
		expect(map.candidates({ isin: 'IE00BQZJBM26' })).toEqual(['DGSE.MI', 'WTED.DE']);
		expect(map.resolve({ isin: 'IE00BQZJBM26' })).toBeUndefined();
	});

	it('returns the ticker-verified candidate when the ticker ISIN agrees', () => {
		const map = new SymbolMap([
			['DGSE', 'DGSE.MI', 'IE00BQZJBM26'],
			['WTED.DE', 'IE00BQZJBM26']
		]);
		expect(map.candidates({ symbol: 'DGSE', isin: 'IE00BQZJBM26' })).toEqual(['DGSE.MI']);
		expect(map.resolve({ symbol: 'DGSE', isin: 'IE00BQZJBM26' })).toBe('DGSE.MI');
	});

	it('returns nothing for an unknown ISIN', () => {
		const map = buildSymbolMap([]);
		expect(map.candidates({ isin: 'XX0000000000' })).toEqual([]);
		expect(map.resolve({ isin: 'XX0000000000' })).toBeUndefined();
	});
});
