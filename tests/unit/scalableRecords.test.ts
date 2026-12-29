/*
    Tests for the Scalable distribution mapping (records.ts). Pure functions:
    the observed MCP payload is the input, no client or ledger involved.
*/
import { describe, expect, it } from 'vitest';
import { buildSymbolMap } from '#lib/importers/symbols';
import type { ScTransactionDetails } from '#lib/importers/scalable/api';
import type { ScalableConfig } from '#lib/importers/scalable/config';
import {
	brokerAccountRoot,
	isImportableDistribution,
	mapDistribution,
	META_SCALABLE_ID,
	scalableSymbolMap,
	type ScalableMappingEnv
} from '#lib/importers/scalable/records';

/** The observed payload of a settled Vanguard distribution. */
const DISTRIBUTION: ScTransactionDetails = {
	portfolioId: 'P1',
	transaction: {
		id: 'CASH_P1_1159354_P1_2026-12-29',
		kind: 'cash',
		category: 'CASH_TRANSACTION',
		currency: 'EUR',
		lastEventAt: '2026-12-29T00:00:00.000Z',
		isPending: false,
		isCancellation: false,
		security: {
			isin: 'IE00BZ163L38',
			name: 'Vanguard USD Emerging Markets Govt Bond (Dist)',
			securityType: 'ETF'
		},
		history: [{ state: 'SETTLED', timestamp: '2026-12-29T00:00:00' }],
		cash: {
			transactionType: 'DISTRIBUTION',
			amount: '5.08',
			description: 'Vanguard USD Emerging Markets Govt Bond (Dist)',
			taxDetails: null,
			sddiDetails: null
		}
	}
};

const CONFIG: ScalableConfig = {
	cashAccount: 'Assets:Investments:Scalable:Cash-{currency}',
	distributionAccount: 'Income:Investments:Dividend:Scalable:{symbol}',
	distributionPayee: '{symbol} distribution'
};

function env(
	config: ScalableConfig = CONFIG,
	kinds: Record<string, string> = {},
	positions?: Map<string, string[]>,
	accountRoot?: string
) {
	const warnings: string[] = [];
	const e: ScalableMappingEnv = {
		config,
		symbols: scalableSymbolMap([['VEMT', 'IE00BZ163L38']], config),
		distributionKinds: kinds,
		openPositions: positions,
		accountRoot,
		warnings
	};
	return { env: e, warnings };
}

/** A dual-listed ISIN: the same security under two book symbols. */
const DUAL_PAIRS: [string, string][] = [
	['VEMT.MI', 'IE00BZ163L38'],
	['VEMT.DE', 'IE00BZ163L38']
];

describe('isImportableDistribution', () => {
	it('accepts the observed settled distribution', () => {
		expect(isImportableDistribution(DISTRIBUTION)).toBe(true);
	});

	it('rejects a pending distribution', () => {
		const d = structuredClone(DISTRIBUTION);
		d.transaction!.isPending = true;
		expect(isImportableDistribution(d)).toBe(false);
	});

	it('rejects a cancellation', () => {
		const d = structuredClone(DISTRIBUTION);
		d.transaction!.isCancellation = true;
		expect(isImportableDistribution(d)).toBe(false);
	});

	it('rejects a trade', () => {
		const d = structuredClone(DISTRIBUTION);
		d.transaction!.kind = 'security';
		expect(isImportableDistribution(d)).toBe(false);
	});

	it('rejects a non-distribution cash transaction', () => {
		const d = structuredClone(DISTRIBUTION);
		d.transaction!.cash!.transactionType = 'DEPOSIT';
		expect(isImportableDistribution(d)).toBe(false);
	});

	it('rejects a distribution without a SETTLED history entry', () => {
		const d = structuredClone(DISTRIBUTION);
		d.transaction!.history = [{ state: 'OPEN', timestamp: '2026-12-29T00:00:00' }];
		expect(isImportableDistribution(d)).toBe(false);
	});
});

describe('mapDistribution', () => {
	it('maps the observed distribution to cash and income postings with metadata', () => {
		const { env: e, warnings } = env();
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(warnings).toEqual([]);
		expect(xact.date).toBe('2026-12-29');
		expect(xact.payee).toBe('VEMT distribution');
		expect(xact.flag).toBe('*');
		expect(xact.meta).toEqual({
			isin: 'IE00BZ163L38',
			[META_SCALABLE_ID]: 'CASH_P1_1159354_P1_2026-12-29'
		});
		expect(xact.postings.map((p) => [p.account, p.amount, p.currency])).toEqual([
			['Assets:Investments:Scalable:Cash-EUR', 5.08, 'EUR'],
			['Income:Investments:Dividend:Scalable:VEMT', -5.08, 'EUR']
		]);
	});

	it('falls back to the defaults for a config that holds only portfolioId', () => {
		const { env: e } = env({ portfolioId: 'P1' });
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.postings[0].account).toBe('Assets:Investments:Scalable:Cash-EUR');
		expect(xact.postings[1].account).toBe('Income:Investments:Dividend:Scalable:VEMT');
	});

	it('flags an unknown ISIN, falls back to it as symbol, and warns', () => {
		const { env: e, warnings } = env();
		e.symbols = buildSymbolMap([]);
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.flag).toBe('!');
		expect(xact.payee).toBe('IE00BZ163L38 distribution');
		expect(xact.postings[1].account).toBe('Income:Investments:Dividend:Scalable:IE00BZ163L38');
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('IE00BZ163L38');
	});

	it('routes a commodity tagged distribution: interest to the interest account', () => {
		const { env: e } = env(
			{ ...CONFIG, interestAccount: 'Income:Investments:Interest:Scalable:{symbol}' },
			{ VEMT: 'interest' }
		);
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.postings[1].account).toBe('Income:Investments:Interest:Scalable:VEMT');
	});

	it('keeps the distribution account for a tagged commodity without an interest account', () => {
		const { env: e } = env(CONFIG, { VEMT: 'interest' });
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.postings[1].account).toBe('Income:Investments:Dividend:Scalable:VEMT');
	});

	it('warns when tax details are present instead of booking them silently', () => {
		const { env: e, warnings } = env();
		const d = structuredClone(DISTRIBUTION);
		d.transaction!.cash!.taxDetails = { withheld: '1.00' };
		mapDistribution(d, e);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('Tax details');
	});

	it('returns undefined for a record that is not an importable distribution', () => {
		const { env: e, warnings } = env();
		const d = structuredClone(DISTRIBUTION);
		d.transaction!.isPending = true;
		expect(mapDistribution(d, e)).toBeUndefined();
		expect(warnings).toEqual([]);
	});

	it('flags a dual-listed ISIN as ambiguous, books the first candidate and warns', () => {
		const { env: e, warnings } = env();
		e.symbols = buildSymbolMap(DUAL_PAIRS);
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.flag).toBe('!');
		expect(xact.postings[1].account).toBe('Income:Investments:Dividend:Scalable:VEMT-MI');
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('several symbols');
	});

	it('resolves a dual-listed ISIN to the listing held at the broker', () => {
		const { env: e, warnings } = env(
			CONFIG,
			{},
			new Map([
				['VEMT.DE', ['Assets:Investments:Scalable:Shares:VEMT-DE']],
				['VEMT.MI', ['Assets:Investments:Degiro:Shares:VEMT-MI']]
			]),
			'Assets:Investments:Scalable'
		);
		e.symbols = buildSymbolMap(DUAL_PAIRS);
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.flag).toBe('*');
		expect(xact.payee).toBe('VEMT.DE distribution');
		expect(xact.postings[1].account).toBe('Income:Investments:Dividend:Scalable:VEMT-DE');
		expect(warnings).toEqual([]);
	});

	it('resolves via the account named after the symbol when no broker root is known', () => {
		const { env: e, warnings } = env(
			CONFIG,
			{},
			new Map([
				['VEMT.DE', ['Assets:Investments:Scalable:Shares:VEMT-DE']],
				['VEMT.MI', ['Assets:Other:Stuff']]
			])
		);
		e.symbols = buildSymbolMap(DUAL_PAIRS);
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.postings[1].account).toBe('Income:Investments:Dividend:Scalable:VEMT-DE');
		expect(warnings).toEqual([]);
	});

	it('falls back to the only held listing', () => {
		const { env: e, warnings } = env(CONFIG, {}, new Map([['VEMT.MI', ['Assets:Other:Stuff']]]));
		e.symbols = buildSymbolMap(DUAL_PAIRS);
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.flag).toBe('*');
		expect(xact.postings[1].account).toBe('Income:Investments:Dividend:Scalable:VEMT-MI');
		expect(warnings).toEqual([]);
	});

	it('stays ambiguous when both listings are held with nothing distinguishing them', () => {
		const { env: e, warnings } = env(
			CONFIG,
			{},
			new Map([
				['VEMT.DE', ['Assets:Other:A']],
				['VEMT.MI', ['Assets:Other:B']]
			])
		);
		e.symbols = buildSymbolMap(DUAL_PAIRS);
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.flag).toBe('!');
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('several symbols');
	});

	it('skips a record without an ISIN, with a warning', () => {
		const { env: e, warnings } = env();
		const d = structuredClone(DISTRIBUTION);
		delete d.transaction!.security;
		expect(mapDistribution(d, e)).toBeUndefined();
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('no ISIN');
	});

	it('skips a record without a currency, with a warning', () => {
		const { env: e, warnings } = env();
		const d = structuredClone(DISTRIBUTION);
		delete d.transaction!.currency;
		expect(mapDistribution(d, e)).toBeUndefined();
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('no currency');
	});

	it('skips a record with an unreadable amount, with a warning', () => {
		const { env: e, warnings } = env();
		const d = structuredClone(DISTRIBUTION);
		d.transaction!.cash!.amount = 'not-a-number';
		expect(mapDistribution(d, e)).toBeUndefined();
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('unreadable amount');
	});

	it('renders the symbol into account names with dots and underscores as dashes', () => {
		const { env: e } = env();
		e.symbols = buildSymbolMap([['VEMT.MI', 'IE00BZ163L38']]);
		const xact = mapDistribution(DISTRIBUTION, e)!;
		expect(xact.postings[1].account).toBe('Income:Investments:Dividend:Scalable:VEMT-MI');
		expect(xact.payee).toBe('VEMT.MI distribution');
	});
});

describe('brokerAccountRoot', () => {
	it('drops the last leg of the cash account template', () => {
		expect(brokerAccountRoot(CONFIG)).toBe('Assets:Investments:Scalable');
	});

	it('falls back to the default template for a config that holds only portfolioId', () => {
		expect(brokerAccountRoot({ portfolioId: 'P1' })).toBe('Assets:Investments:Scalable');
	});

	it('yields no root for a bare two-leg template', () => {
		expect(brokerAccountRoot({ cashAccount: 'Assets:Cash-{currency}' })).toBeUndefined();
	});
});
