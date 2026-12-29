/*
    Tests for the shared distribution decisions (distribution.ts): the holdings
    heuristic that resolves a dual-listed ISIN to the listing actually held.
*/
import { describe, expect, it } from 'vitest';
import {
	resolveBookSymbol,
	resolveHeldSymbol,
	type DistributionEnv
} from '#lib/importers/distribution';
import { buildSymbolMap } from '#lib/importers/symbols';

/** A dual-listed ISIN: the same security under two book symbols. */
const PAIRS: [string, string][] = [
	['VGEB.DE', 'IE00BKM4GZ66'],
	['VETY.AS', 'IE00BKM4GZ66']
];
const CANDIDATES = ['VGEB.DE', 'VETY.AS'];

function env(positions?: Map<string, string[]>, accountRoot?: string): DistributionEnv {
	return { symbols: buildSymbolMap(PAIRS), openPositions: positions, accountRoot };
}

describe('resolveHeldSymbol', () => {
	it('picks the listing held under the broker root', () => {
		const e = env(
			new Map([
				['VGEB.DE', ['Assets:Investments:Scalable:Shares:VGEB-DE']],
				['VETY.AS', ['Assets:Investments:Degiro:Shares:VETY-AS']]
			]),
			'Assets:Investments:Scalable'
		);
		expect(resolveHeldSymbol(CANDIDATES, e)).toBe('VGEB.DE');
	});

	it('scopes the root by account leg, not string prefix (Scalable vs Scalable-Capital)', () => {
		const e = env(
			new Map([
				['VGEB.DE', ['Assets:Investments:Scalable:ETF']],
				['VETY.AS', ['Assets:Investments:Scalable-Capital:ETF']]
			]),
			'Assets:Investments:Scalable'
		);
		expect(resolveHeldSymbol(CANDIDATES, e)).toBe('VGEB.DE');
	});

	it('picks the listing held in an account named after the symbol', () => {
		const e = env(
			new Map([
				['VGEB.DE', ['Assets:Investments:Scalable:Shares:VGEB-DE']],
				['VETY.AS', ['Assets:Other:Stuff']]
			])
		);
		expect(resolveHeldSymbol(CANDIDATES, e)).toBe('VGEB.DE');
	});

	it('matches the account leg against the sanitized symbol (VGEB-DE for VGEB.DE)', () => {
		const e = env(
			new Map([
				['VGEB.DE', ['Assets:Investments:Scalable:Shares:VGEB-DE']],
				['VETY.AS', ['Assets:Investments:Degiro:Shares:VETY-AS']]
			])
		);
		// Both accounts are named after their symbol: no unique pick, undefined.
		expect(resolveHeldSymbol(CANDIDATES, e)).toBeUndefined();
	});

	it('falls back to the only held listing', () => {
		const e = env(new Map([['VETY.AS', ['Assets:Other:Stuff']]]));
		expect(resolveHeldSymbol(CANDIDATES, e)).toBe('VETY.AS');
	});

	it('stays undecided when both listings are held with nothing distinguishing them', () => {
		const e = env(
			new Map([
				['VGEB.DE', ['Assets:Other:A']],
				['VETY.AS', ['Assets:Other:B']]
			])
		);
		expect(resolveHeldSymbol(CANDIDATES, e)).toBeUndefined();
	});

	it('stays undecided when nothing is held', () => {
		expect(resolveHeldSymbol(CANDIDATES, env(new Map()))).toBeUndefined();
	});

	it('stays undecided without positions in the env', () => {
		expect(resolveHeldSymbol(CANDIDATES, env())).toBeUndefined();
	});

	it('does nothing for a single candidate', () => {
		const e = env(new Map([['VGEB.DE', ['Assets:Other:A']]]));
		expect(resolveHeldSymbol(['VGEB.DE'], e)).toBeUndefined();
	});
});

describe('resolveBookSymbol', () => {
	it('resolves a unique ISIN without the heuristic', () => {
		const e = env();
		e.symbols = buildSymbolMap([['VGEB.DE', 'IE00BKM4GZ66']]);
		expect(resolveBookSymbol({ isin: 'IE00BKM4GZ66' }, e)).toBe('VGEB.DE');
	});

	it('leaves a dual-listed ISIN undefined without positions', () => {
		expect(resolveBookSymbol({ isin: 'IE00BKM4GZ66' }, env())).toBeUndefined();
	});

	it('resolves a dual-listed ISIN via the holdings heuristic', () => {
		const e = env(new Map([['VGEB.DE', ['Assets:Investments:Scalable:Shares:VGEB-DE']]]));
		expect(resolveBookSymbol({ isin: 'IE00BKM4GZ66' }, e)).toBe('VGEB.DE');
	});

	it('prefers a ticker-verified candidate over the holdings heuristic', () => {
		const e = env(new Map([['VGEB.DE', ['Assets:Investments:Scalable:Shares:VGEB-DE']]]));
		// The row names VETY.AS and its ISIN agrees: the ticker wins, even
		// though the book holds VGEB.DE.
		expect(resolveBookSymbol({ isin: 'IE00BKM4GZ66', symbol: 'VETY.AS' }, e)).toBe('VETY.AS');
	});

	it('returns undefined for an unknown ISIN', () => {
		expect(resolveBookSymbol({ isin: 'US0000000000' }, env())).toBeUndefined();
	});
});
