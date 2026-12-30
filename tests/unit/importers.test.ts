import { describe, expect, it } from 'vitest';
import { findDuplicates, matchWithExisting } from '../../src/lib/importers/dedup';
import { identifyImporter } from '../../src/lib/importers';
import { n26Importer } from '../../src/lib/importers/n26';
import { allRules, replaceRule, withRules, type RuleConfig } from '../../src/lib/importers/rules';
import { Posting, Xact } from '../../src/lib/data/model';
import { ibkrImporter } from '../../src/lib/importers/ibkr/ibkr';
import type { IbkrConfig } from '../../src/lib/importers/ibkr/config';
import { scalableImporter } from '../../src/lib/importers/scalable/scalable';

const HEADER =
	'"Booking Date","Value Date","Partner Name","Partner Iban",Type,"Payment Reference","Account Name","Amount (EUR)","Original Amount","Original Currency","Exchange Rate"';
const ACCOUNT = 'Assets:Bank:N26';

const csv = [
	HEADER,
	'2026-09-03,2026-09-02,"Lidl Oesterreich GmbH",,Presentment,,Card,-13.58,13.58,EUR,1',
	'2026-09-03,2026-09-03,"Equities Settlement account",DE36,"Credit Transfer","N26 cash dividend transaction - transaction ID x - ISIN IE00BZ163M45",Card,2.04,,,'
].join('\n');

function xact(date: string, amount: number, counter = 'Expenses:Food'): Xact {
	const x = new Xact();
	x.date = date;
	for (const [account, amt] of [
		[ACCOUNT, amount],
		[counter, -amount]
	] as const) {
		const p = new Posting();
		p.account = account;
		p.amount = amt;
		p.currency = 'EUR';
		x.postings.push(p);
	}
	return x;
}

describe('n26 importer', () => {
	it('identifies the file by its header', () => {
		expect(identifyImporter(csv)?.id).toBe('n26');
		expect(identifyImporter('a,b,c')).toBeUndefined();
	});

	it('extracts plain transactions and keeps the extra facts in details only', () => {
		const [purchase, dividend] = n26Importer.extract(csv, {
			account: ACCOUNT,
			isinToSymbol: { IE00BZ163M45: 'VWRL' },
			rules: [{ match: '^lidl', payee: 'Lidl', account: 'Expenses:Groceries' }]
		});
		expect(purchase.xact.payee).toBe('Lidl');
		expect(purchase.xact.meta).toEqual({});
		// The receiving (positive) posting comes first.
		expect(purchase.xact.postings.map((p) => [p.account, p.amount])).toEqual([
			['Expenses:Groceries', 13.58],
			[ACCOUNT, -13.58]
		]);
		expect(Object.fromEntries(purchase.details)).toMatchObject({
			'Original payee': 'Lidl Oesterreich GmbH',
			'Value date': '2026-09-02'
		});
		expect(dividend.xact.payee).toBe('VWRL distribution');
		// Distributions are the exception: reports link them to a security by ISIN.
		expect(dividend.xact.meta).toEqual({ isin: 'IE00BZ163M45' });
		expect(dividend.xact.postings.map((p) => p.account)).toEqual([
			ACCOUNT,
			'Income:Dividends:VWRL'
		]);
	});

	it('flags a dual-listed security as ambiguous, books the first candidate and warns', () => {
		const warnings: string[] = [];
		const [, dividend] = n26Importer.extract(
			csv,
			{ account: ACCOUNT },
			{
				symbolIsins: [
					['VWRL', 'IE00BZ163M45'],
					['VWRL.DE', 'IE00BZ163M45']
				],
				warnings
			}
		);
		expect(dividend.xact.payee).toBe('VWRL distribution');
		expect(dividend.xact.flag).toBe('!');
		expect(dividend.xact.postings.map((p) => p.account)).toEqual([
			ACCOUNT,
			'Income:Dividends:VWRL'
		]);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('VWRL');
		expect(warnings[0]).toContain('VWRL.DE');
	});

	it('reads the older payeeRenames / categories lists as rules', () => {
		const [purchase] = n26Importer.extract(csv, {
			account: ACCOUNT,
			payeeRenames: [['^lidl', 'Lidl']],
			categories: [['^lidl', 'Expenses:Groceries']]
		});
		expect(purchase.xact.payee).toBe('Lidl');
		expect(purchase.xact.postings[0].account).toBe('Expenses:Groceries');
	});

	it('takes each field from the first enabled matching rule that sets it', () => {
		const [purchase] = n26Importer.extract(csv, {
			account: ACCOUNT,
			rules: [
				{ match: 'oesterreich', payee: 'Skipped', disabled: true },
				{ match: 'oesterreich', account: 'Expenses:Electricity' },
				{ match: '^lidl', payee: 'Lidl', account: 'Expenses:Groceries' }
			]
		});
		expect(purchase.xact.payee).toBe('Lidl');
		expect(purchase.xact.postings[0].account).toBe('Expenses:Electricity');
	});

	it('flags transactions still on the placeholder account with !', () => {
		const plain = n26Importer.extract(csv, { account: ACCOUNT })[0];
		expect(plain.xact.flag).toBe('!');
		const categorised = n26Importer.extract(csv, {
			account: ACCOUNT,
			rules: [{ match: '^lidl', account: 'Expenses:Groceries' }]
		})[0];
		expect(categorised.xact.flag).toBe('*');
	});

	it('applies rules to distributions too, e.g. a bond fund to an interest account', () => {
		const [, dividend] = n26Importer.extract(csv, {
			account: ACCOUNT,
			isinToSymbol: { IE00BZ163M45: 'VUCP.AS' },
			rules: [{ match: 'VUCP\\.AS', account: 'Income:Interest:N26' }]
		});
		expect(dividend.xact.postings.map((p) => p.account)).toEqual([ACCOUNT, 'Income:Interest:N26']);
		expect(dividend.xact.flag).toBe('*');
		// The symbol is the first thing a new rule is prefilled with.
		expect(dividend.matchText[0]).toBe('VUCP.AS');
	});

	it('reports which rules changed a row, and edits or deletes them by position', () => {
		const config = {
			account: ACCOUNT,
			rules: [
				{ match: 'nomatch', payee: 'X' },
				{ match: '^lidl', payee: 'Lidl' },
				{ match: 'oesterreich', account: 'Expenses:Groceries' }
			]
		};
		const [purchase] = n26Importer.extract(csv, config);
		expect(purchase.appliedRules).toEqual([1, 2]);

		const edited = replaceRule(config, 1, { match: '^lidl', payee: 'Lidl AT' });
		expect(edited.rules[1].payee).toBe('Lidl AT');
		expect(replaceRule(config, 0, null).rules.map((r) => r.match)).toEqual([
			'^lidl',
			'oesterreich'
		]);
		// Older-format lists are folded in, with the same positions.
		const older: RuleConfig = {
			payeeRenames: [
				['a', 'A'],
				['b', 'B']
			]
		};
		const legacy = replaceRule(older, 1, null);
		expect(legacy.rules?.map((r) => r.match)).toEqual(['a']);
		expect(legacy.payeeRenames).toBeUndefined();
	});

	it('saves a reordered list, dropping the older-format lists', () => {
		const older: RuleConfig = { payeeRenames: [['a', 'A']], categories: [['b', 'Expenses:B']] };
		const reordered = allRules(older).reverse();
		const next = withRules(older, reordered);
		expect(next.rules?.map((r) => r.match)).toEqual(['b', 'a']);
		expect(next.payeeRenames).toBeUndefined();
		expect(next.categories).toBeUndefined();
	});

	it('shows the raw records when rules are muted', () => {
		const [purchase] = n26Importer.extract(
			csv,
			{ account: ACCOUNT, rules: [{ match: '^lidl', payee: 'Lidl' }] },
			{ applyRules: false }
		);
		expect(purchase.xact.payee).toBe('Lidl Oesterreich GmbH');
	});
});

describe('findDuplicates', () => {
	it('matches within the date window regardless of the counter-account', () => {
		const [r] = findDuplicates(
			[xact('2026-09-03', -13.58, 'Expenses:Uncategorized')],
			[xact('2026-09-01', -13.58)],
			ACCOUNT
		);
		expect(r.duplicateOf).toBeDefined();
	});

	it('does not match outside the window or on a different amount', () => {
		const existing = [xact('2026-08-20', -13.58), xact('2026-09-03', -13.59)];
		const [r] = findDuplicates([xact('2026-09-03', -13.58)], existing, ACCOUNT);
		expect(r.duplicateOf).toBeUndefined();
	});

	it('pairs by closest date, not by processing order', () => {
		// The 09-11 booking exists; the 09-09 one (earlier in the file) is new.
		const results = findDuplicates(
			[xact('2026-09-09', -7.15), xact('2026-09-11', -7.15)],
			[xact('2026-09-11', -7.15)],
			ACCOUNT
		);
		expect(results.map((r) => !!r.duplicateOf)).toEqual([false, true]);
	});

	it('takes the ISIN symbol from the book context', () => {
		const [, dividend] = n26Importer.extract(
			csv,
			{ account: ACCOUNT },
			{ isinToSymbol: { IE00BZ163M45: 'VUCP.AS' } }
		);
		expect(dividend.xact.payee).toBe('VUCP.AS distribution');
	});

	it('matches one-to-one', () => {
		const results = findDuplicates(
			[xact('2026-09-08', -7.15), xact('2026-09-08', -7.15)],
			[xact('2026-09-08', -7.15)],
			ACCOUNT
		);
		expect(results.map((r) => !!r.duplicateOf)).toEqual([true, false]);
	});
});

describe('matchWithExisting', () => {
	it('returns the same matches as findDuplicates', () => {
		const candidates = [xact('2026-09-09', -7.15), xact('2026-09-11', -7.15)];
		const existing = [xact('2026-09-11', -7.15)];
		const { results } = matchWithExisting(candidates, existing, ACCOUNT);
		expect(results.map((r) => !!r.duplicateOf)).toEqual(
			findDuplicates(candidates, existing, ACCOUNT).map((r) => !!r.duplicateOf)
		);
	});

	it('reports recorded transactions that no row matched, inside the file range', () => {
		const stray = xact('2026-09-05', -20);
		const { unmatchedExisting } = matchWithExisting(
			[xact('2026-09-03', -13.58), xact('2026-09-10', -4)],
			[xact('2026-09-03', -13.58), stray, xact('2026-09-10', -4)],
			ACCOUNT
		);
		expect(unmatchedExisting).toEqual([stray]);
	});

	it('ignores unmatched recorded transactions outside the file range', () => {
		// Loaded with date-window padding so edge rows can match; the padding is not reported.
		const { unmatchedExisting } = matchWithExisting(
			[xact('2026-09-03', -13.58), xact('2026-09-10', -4)],
			[xact('2026-09-01', -50), xact('2026-09-12', -60)],
			ACCOUNT
		);
		expect(unmatchedExisting).toEqual([]);
	});

	it('does not report an existing transaction that absorbed a row', () => {
		const { unmatchedExisting } = matchWithExisting(
			[xact('2026-09-08', -7.15), xact('2026-09-08', -7.15)],
			[xact('2026-09-08', -7.15), xact('2026-09-08', -7.15)],
			ACCOUNT
		);
		expect(unmatchedExisting).toEqual([]);
	});

	it('handles an empty file', () => {
		expect(matchWithExisting([], [xact('2026-09-08', -7)], ACCOUNT)).toEqual({
			results: [],
			unmatchedExisting: []
		});
	});
});

describe('n26 importer, review fixes (section 9)', () => {
	const DIVIDEND_CSV = [
		HEADER,
		'2026-09-03,2026-09-03,"Equities Settlement account",DE36,"Credit Transfer","N26 cash dividend transaction - transaction ID x - ISIN IE00BZ163M45",Card,2.04,,,'
	].join('\n');

	it('resolves a dual-listed ISIN through the holdings heuristic', () => {
		const warnings: string[] = [];
		const [dividend] = n26Importer.extract(
			DIVIDEND_CSV,
			{ account: ACCOUNT, brokerName: 'N26' },
			{
				symbolIsins: [
					['VWRL', 'IE00BZ163M45'],
					['VWRL.DE', 'IE00BZ163M45']
				],
				openPositions: new Map([['VWRL.DE', ['Assets:Investments:N26:VWRL-DE']]]),
				warnings
			}
		);
		expect(dividend.xact.payee).toBe('VWRL.DE distribution');
		expect(dividend.xact.flag).toBe('*');
		expect(warnings).toEqual([]);
	});

	it('routes an interest-tagged security to the interest account', () => {
		const [dividend] = n26Importer.extract(
			DIVIDEND_CSV,
			{ account: ACCOUNT, interestAccount: 'Income:Interest:N26:{symbol}' },
			{
				isinToSymbol: { IE00BZ163M45: 'VWRL' },
				distributionKinds: { VWRL: 'interest' }
			}
		);
		expect(dividend.xact.postings.map((p) => p.account)).toEqual([
			ACCOUNT,
			'Income:Interest:N26:VWRL'
		]);
	});

	it('books the cash leg on the bank account even when cashAccount is set (dedup stays consistent)', () => {
		const config = {
			account: ACCOUNT,
			cashAccount: 'Assets:Other:Cash',
			isinToSymbol: { IE00BZ163M45: 'VWRL' }
		};
		const [dividend] = n26Importer.extract(DIVIDEND_CSV, config);
		expect(dividend.xact.postings[0].account).toBe(ACCOUNT);
		// Duplicate detection matches on the same account the rows book on.
		expect(n26Importer.account(config)).toBe(ACCOUNT);
	});

	it('still honors the legacy dividendAccount as an override', () => {
		const [dividend] = n26Importer.extract(DIVIDEND_CSV, {
			account: ACCOUNT,
			dividendAccount: 'Income:Legacy:{symbol}',
			isinToSymbol: { IE00BZ163M45: 'VWRL' }
		});
		expect(dividend.xact.postings.map((p) => p.account)).toEqual([ACCOUNT, 'Income:Legacy:VWRL']);
	});

	it('applies the common defaults at import, over the built-in default', () => {
		const [dividend] = n26Importer.extract(
			DIVIDEND_CSV,
			{ account: ACCOUNT, isinToSymbol: { IE00BZ163M45: 'VWRL' } },
			{ commonDefaults: { distribution: 'Income:Common:{symbol}' } }
		);
		expect(dividend.xact.postings.map((p) => p.account)).toEqual([ACCOUNT, 'Income:Common:VWRL']);
	});

	it('falls back to the built-in distribution default when nothing else applies', () => {
		const [dividend] = n26Importer.extract(DIVIDEND_CSV, {
			account: ACCOUNT,
			isinToSymbol: { IE00BZ163M45: 'VWRL' }
		});
		expect(dividend.xact.postings.map((p) => p.account)).toEqual([
			ACCOUNT,
			'Income:Dividends:VWRL'
		]);
	});
});

describe('default configs seed no built-in templates (re-review N3 / task 9.19)', () => {
	const SHARED_ROLE_FIELDS = [
		'cashAccount',
		'distributionAccount',
		'interestAccount',
		'withholdingTaxAccount',
		'distributionPayee'
	] as const;

	it('the IBKR defaultConfig holds no shared-role templates', () => {
		const config = ibkrImporter.defaultConfig as unknown as Record<string, unknown>;
		for (const field of SHARED_ROLE_FIELDS) {
			expect(config[field], field).toBeUndefined();
		}
		// The provider-specific fields keep their shipped defaults.
		expect(config.stockAccount).toBe('Assets:Investments:IB:Stocks:{symbol}');
		expect(config.feesAccount).toBe('Expenses:Investments:IB:Fees');
	});

	it('the Scalable defaultConfig holds no shared-role templates', () => {
		const config = scalableImporter.defaultConfig as unknown as Record<string, unknown>;
		for (const field of SHARED_ROLE_FIELDS) {
			expect(config[field], field).toBeUndefined();
		}
	});
});

describe('ibkr importer, layered cash resolution (round-3 test gaps, task 10.4)', () => {
	/** A config with no shared-role templates: only the provider-specific fields. */
	const baseConfig = (over: Partial<IbkrConfig> = {}): IbkrConfig => ({
		stockAccount: 'Assets:Investments:IB:Stocks:{symbol}',
		capitalGainAccount: 'Income:Investments:CapitalGain:IB',
		brokerInterestAccount: 'Income:Investments:Interest:IB',
		feesAccount: 'Expenses:Investments:IB:Fees',
		transferAccounts: { EUR: 'Assets:Bank-Accounts:N26' },
		...over
	});

	const xactOn = (account: string): Xact => {
		const x = new Xact();
		x.date = '2025-01-15';
		const p = new Posting();
		p.account = account;
		p.amount = 1;
		p.currency = 'EUR';
		x.postings.push(p);
		return x;
	};

	it('account() resolves the cash account through the common defaults', () => {
		// No config cashAccount: the common default wins over the built-in one.
		expect(
			ibkrImporter.account(baseConfig({ brokerName: 'IB' }), {
				commonDefaults: { cash: 'Assets:Cash:{broker}:{currency}' }
			})
		).toBe('Assets:Cash:IB:EUR');
	});

	it('account() falls through to the built-in default when the broker name is unset', () => {
		// The common default's {broker} cannot be filled; no literal placeholder.
		expect(
			ibkrImporter.account(baseConfig(), {
				commonDefaults: { cash: 'Assets:Cash:{broker}:{currency}' }
			})
		).toBe('Assets:Investments:IB:Cash-EUR');
	});

	it('isRelevant follows the common cash default', () => {
		const config = baseConfig({ brokerName: 'IB' });
		const ctx = { commonDefaults: { cash: 'Assets:Cash:{broker}:{currency}' } };
		expect(ibkrImporter.dedup!.isRelevant(config, xactOn('Assets:Cash:IB:EUR'), ctx)).toBe(true);
		// The built-in cash account is no longer relevant: booking moved.
		expect(
			ibkrImporter.dedup!.isRelevant(config, xactOn('Assets:Investments:IB:Cash-EUR'), ctx)
		).toBe(false);
	});

	it('isRelevant falls back to the built-in cash template when the broker name is unset', () => {
		const config = baseConfig();
		const ctx = { commonDefaults: { cash: 'Assets:Cash:{broker}:{currency}' } };
		expect(
			ibkrImporter.dedup!.isRelevant(config, xactOn('Assets:Investments:IB:Cash-EUR'), ctx)
		).toBe(true);
		expect(ibkrImporter.dedup!.isRelevant(config, xactOn('Assets:Cash:IB:EUR'), ctx)).toBe(false);
		// No literal {broker} prefix and no empty prefix that would match everything.
		expect(ibkrImporter.dedup!.isRelevant(config, xactOn('Assets:Other:Whatever'), ctx)).toBe(
			false
		);
	});

	it('books trades and balance assertions on the common cash default, same as the cash rows', () => {
		// Through the importer's extract path: the layers must reach trades and
		// balances too, or they book and assert on a different account than the
		// cash rows (re-review N2 / task 9.18).
		const xml =
			`<FlexQueryResponse><FlexStatements><FlexStatement accountId="A0001111" fromDate="2025-01-01" toDate="2025-01-31" whenGenerated="2025-02-01 00:00:00">` +
			`<Trades><Trade currency="USD" symbol="PFXF" isin="US92189F4292" dateTime="2025-06-06 10:00:00" transactionType="ExchTrade" quantity="1" tradePrice="10" netCash="-10" buySell="BUY" openCloseIndicator="O" /></Trades>` +
			`<CashReport><CashReportCurrency currency="USD" toDate="2025-01-31" startingCash="0" startingCashSec="0" startingCashCom="0" endingCash="100" endingCashSec="100" endingCashCom="0" slbNetCash="100" slbNetCashSec="100" slbNetCashCom="0" /></CashReport>` +
			`</FlexStatement></FlexStatements></FlexQueryResponse>`;
		const warnings: string[] = [];
		const imported = ibkrImporter.extract(xml, baseConfig({ brokerName: 'IB' }), {
			symbolIsins: [['PFXF', 'US92189F4292']],
			commonDefaults: { cash: 'Assets:Cash:{broker}:{currency}' },
			warnings
		});
		const buy = imported.find((i) => i.xact.payee === 'Buy PFXF');
		expect(buy).toBeDefined();
		expect(buy!.xact.postings.map((p) => p.account)).toContain('Assets:Cash:IB:USD');
		const assertion = imported.find((i) => i.xact.balanceAssertion);
		expect(assertion?.xact.balanceAssertion?.account).toBe('Assets:Cash:IB:USD');
		expect(warnings).toEqual([]);
	});
});
