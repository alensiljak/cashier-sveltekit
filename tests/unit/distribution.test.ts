/*
    Tests for the shared distribution decisions (distribution.ts): the holdings
    heuristic that resolves a dual-listed ISIN to the listing actually held.
*/
import { describe, expect, it } from 'vitest';
import { PLACEHOLDER_ACCOUNT } from '#lib/utils/xactUtils';
import {
	brokerAccountRoot,
	resolveBookSymbol,
	resolveDistribution,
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

describe('brokerAccountRoot', () => {
	it('derives the root from the broker name first', () => {
		expect(brokerAccountRoot('IB')).toBe('Assets:Investments:IB');
		expect(brokerAccountRoot('IB', 'Assets:Investments:IB:Cash:{currency}')).toBe(
			'Assets:Investments:IB'
		);
	});

	it('drops the currency leg (and the Cash leg) of a cash template without a broker name', () => {
		expect(brokerAccountRoot(undefined, 'Assets:Investments:Scalable:Cash:{currency}')).toBe(
			'Assets:Investments:Scalable'
		);
		// The legacy single-leg form needs only the one drop.
		expect(brokerAccountRoot(undefined, 'Assets:Investments:Scalable:Cash-EUR')).toBe(
			'Assets:Investments:Scalable'
		);
	});

	it('yields no root for a bare or missing template', () => {
		expect(brokerAccountRoot(undefined, 'Assets:Cash')).toBeUndefined();
		expect(brokerAccountRoot(undefined, undefined)).toBeUndefined();
		expect(brokerAccountRoot(undefined, 'Assets:Bank-Accounts:N26')).toBeUndefined();
	});

	it('yields no root while the template still holds an unfilled placeholder', () => {
		expect(
			brokerAccountRoot(undefined, 'Assets:Investments:{broker}:Cash:{currency}')
		).toBeUndefined();
	});
});

describe('resolveDistribution', () => {
	const PAIRS: [string, string][] = [['VGEB.DE', 'IE00BKM4GZ66']];
	const ACCOUNTS = [
		'Assets:Investments:IB:Cash:EUR',
		'Income:Investments:Dividend:IB:VGEB-DE',
		'Income:Investments:Interest:IB:VGEB-DE',
		'Expenses:Investments:WithholdingTax:IB:VGEB-DE'
	];

	function distEnv(partial: Partial<DistributionEnv> = {}): DistributionEnv {
		return {
			symbols: buildSymbolMap(PAIRS),
			accountNames: ACCOUNTS,
			accountRoot: 'Assets:Investments:IB',
			...partial
		};
	}

	const ROW = {
		isin: 'IE00BKM4GZ66',
		amount: 100,
		currency: 'EUR',
		date: '2026-12-29'
	};

	it('maps a resolved distribution: cash and income postings, payee, isin metadata', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			ROW,
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:{broker}:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:{broker}:{symbol}'
			},
			distEnv(),
			warnings
		);
		expect(warnings).toEqual([]);
		expect(r.symbol).toBe('VGEB.DE');
		expect(r.unknown).toBe(false);
		expect(r.ambiguous).toBe(false);
		expect(r.xact.flag).toBe('*');
		expect(r.xact.payee).toBe('VGEB.DE distribution');
		expect(r.xact.meta['isin']).toBe('IE00BKM4GZ66');
		expect(r.xact.postings.map((p) => [p.account, p.amount, p.currency])).toEqual([
			['Assets:Investments:IB:Cash:EUR', 100, 'EUR'],
			['Income:Investments:Dividend:IB:VGEB-DE', -100, 'EUR']
		]);
	});

	it('falls back to common defaults when the config sets no templates', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			ROW,
			{ brokerName: 'IB' },
			distEnv({
				commonDefaults: {
					cash: 'Assets:Investments:{broker}:Cash:{currency}',
					distribution: 'Income:Investments:Dividend:{broker}:{symbol}'
				}
			}),
			warnings
		);
		expect(warnings).toEqual([]);
		expect(r.xact.postings[0].account).toBe('Assets:Investments:IB:Cash:EUR');
		expect(r.xact.postings[1].account).toBe('Income:Investments:Dividend:IB:VGEB-DE');
	});

	it('provider overrides win over common defaults', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			ROW,
			{ brokerName: 'IB', cashAccount: 'Assets:Bank:N26' },
			distEnv({
				commonDefaults: { cash: 'Assets:Investments:{broker}:Cash:{currency}' }
			}),
			warnings
		);
		expect(r.xact.postings[0].account).toBe('Assets:Bank:N26');
	});

	it('unknown ISIN: ISIN fallback, flag !, warning naming the ISIN', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			{ ...ROW, isin: 'IE00XXXXXX99' },
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}'
			},
			distEnv(),
			warnings
		);
		expect(r.unknown).toBe(true);
		expect(r.symbol).toBe('IE00XXXXXX99');
		expect(r.xact.flag).toBe('!');
		expect(warnings.length).toBe(1);
		expect(warnings[0]).toContain('IE00XXXXXX99');
	});

	it('ambiguous dual listing: first candidate, flag !, warning naming the candidates', () => {
		const warnings: string[] = [];
		const e = distEnv({
			symbols: buildSymbolMap([
				['VGEB.DE', 'IE00BKM4GZ66'],
				['VETY.AS', 'IE00BKM4GZ66']
			])
		});
		const r = resolveDistribution(
			ROW,
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}'
			},
			e,
			warnings
		);
		expect(r.ambiguous).toBe(true);
		expect(r.symbol).toBe('VGEB.DE');
		expect(r.xact.flag).toBe('!');
		expect(warnings[0]).toContain('VGEB.DE');
		expect(warnings[0]).toContain('VETY.AS');
	});

	it('dual listing resolved by the holdings heuristic produces no warning', () => {
		const warnings: string[] = [];
		const e = distEnv({
			symbols: buildSymbolMap([
				['VGEB.DE', 'IE00BKM4GZ66'],
				['VETY.AS', 'IE00BKM4GZ66']
			]),
			openPositions: new Map([['VGEB.DE', ['Assets:Investments:IB:VGEB-DE']]])
		});
		const r = resolveDistribution(
			ROW,
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}'
			},
			e,
			warnings
		);
		expect(r.symbol).toBe('VGEB.DE');
		expect(r.ambiguous).toBe(false);
		expect(warnings).toEqual([]);
	});

	it('routes interest-tagged securities to the interest account', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			ROW,
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}',
				interestAccount: 'Income:Investments:Interest:IB:{symbol}'
			},
			distEnv({ distributionKinds: { 'VGEB.DE': 'interest' } }),
			warnings
		);
		expect(r.xact.postings[1].account).toBe('Income:Investments:Interest:IB:VGEB-DE');
		expect(warnings).toEqual([]);
	});

	it('interest-tagged without an interest account: distribution account plus a warning', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			ROW,
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}'
			},
			distEnv({ distributionKinds: { 'VGEB.DE': 'interest' } }),
			warnings
		);
		expect(r.xact.postings[1].account).toBe('Income:Investments:Dividend:IB:VGEB-DE');
		expect(warnings.length).toBe(1);
		expect(warnings[0]).toContain('interest');
	});

	it('unresolvable accounts land on the placeholder, flagged and warned', () => {
		const warnings: string[] = [];
		// No book facts: no heuristic can resolve an account either.
		const r = resolveDistribution(
			ROW,
			{ brokerName: 'IB' },
			distEnv({ accountNames: undefined, accountRoot: undefined }),
			warnings
		);
		expect(r.xact.flag).toBe('!');
		expect(r.xact.postings[0].account).toBe(PLACEHOLDER_ACCOUNT);
		expect(r.xact.postings[1].account).toBe(PLACEHOLDER_ACCOUNT);
		expect(warnings.length).toBe(2);
	});

	it('books a reported withholding tax as a third posting when an account resolves', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			{ ...ROW, amount: 85, taxAmount: 15 },
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}',
				withholdingTaxAccount: 'Expenses:Investments:WithholdingTax:{broker}:{symbol}'
			},
			distEnv(),
			warnings
		);
		expect(warnings).toEqual([]);
		expect(r.xact.postings.map((p) => [p.account, p.amount])).toEqual([
			['Assets:Investments:IB:Cash:EUR', 85],
			['Income:Investments:Dividend:IB:VGEB-DE', -100],
			['Expenses:Investments:WithholdingTax:IB:VGEB-DE', 15]
		]);
	});

	it('warns and drops the tax when no withholding tax account resolves', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			{ ...ROW, amount: 85, taxAmount: 15 },
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}'
			},
			distEnv(),
			warnings
		);
		expect(r.xact.postings.length).toBe(2);
		expect(r.xact.postings[1].amount).toBe(-85);
		expect(r.xact.flag).toBe('!');
		expect(warnings.length).toBe(1);
		expect(warnings[0]).toContain('tax');
	});

	it('sums the gross in exact decimal arithmetic, without float noise', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			{ ...ROW, amount: 0.1, taxAmount: 0.2 },
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}',
				withholdingTaxAccount: 'Expenses:Investments:WithholdingTax:{broker}:{symbol}'
			},
			distEnv(),
			warnings
		);
		// 0.1 + 0.2 is 0.30000000000000004 in floats; the gross must be exactly 0.3.
		expect(r.xact.postings[1].amount).toBe(-0.3);
		expect(r.xact.postings[2].amount).toBe(0.2);
	});

	it('books a negative tax (a refund) instead of ignoring it', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			{ ...ROW, amount: 100, taxAmount: -15 },
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}',
				withholdingTaxAccount: 'Expenses:Investments:WithholdingTax:{broker}:{symbol}'
			},
			distEnv(),
			warnings
		);
		expect(warnings).toEqual([]);
		expect(r.xact.postings.map((p) => [p.account, p.amount])).toEqual([
			['Assets:Investments:IB:Cash:EUR', 100],
			['Income:Investments:Dividend:IB:VGEB-DE', -85],
			['Expenses:Investments:WithholdingTax:IB:VGEB-DE', -15]
		]);
	});

	it('warns and flags a negative tax when no withholding tax account resolves', () => {
		const warnings: string[] = [];
		const r = resolveDistribution(
			{ ...ROW, amount: 100, taxAmount: -15 },
			{
				brokerName: 'IB',
				cashAccount: 'Assets:Investments:IB:Cash:{currency}',
				distributionAccount: 'Income:Investments:Dividend:IB:{symbol}'
			},
			distEnv(),
			warnings
		);
		expect(r.xact.flag).toBe('!');
		expect(r.xact.postings.length).toBe(2);
		expect(warnings.length).toBe(1);
	});

	it('applies the built-in defaults below the common defaults', () => {
		const warnings: string[] = [];
		const builtInDefaults = {
			cash: 'Assets:Investments:IB:Cash:{currency}',
			distribution: 'Income:Investments:Dividend:IB:{symbol}'
		};
		// No override, no common default: the built-in defaults produce the accounts.
		const r = resolveDistribution(
			ROW,
			{ brokerName: 'IB' },
			distEnv({ builtInDefaults }),
			warnings
		);
		expect(warnings).toEqual([]);
		expect(r.xact.postings.map((p) => p.account)).toEqual([
			'Assets:Investments:IB:Cash:EUR',
			'Income:Investments:Dividend:IB:VGEB-DE'
		]);
		// A common default wins over the built-in default (different accounts, so the
		// precedence is visible).
		const withCommon = resolveDistribution(
			ROW,
			{ brokerName: 'IB' },
			distEnv({
				builtInDefaults: { cash: 'Assets:Broker:Cash:{currency}' },
				commonDefaults: { cash: 'Assets:Investments:{broker}:Cash:{currency}' }
			}),
			warnings
		);
		expect(withCommon.xact.postings[0].account).toBe('Assets:Investments:IB:Cash:EUR');
	});
});
