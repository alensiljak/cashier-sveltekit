import { describe, expect, it } from 'vitest';
import { PLACEHOLDER_ACCOUNT } from '../../src/lib/utils/xactUtils';
import {
	cashTransactions,
	groomDividendDescription
} from '../../src/lib/importers/ibkr/cashTransactions';
import type { IbkrConfig } from '../../src/lib/importers/ibkr/config';
import { ibkrBuiltInDefaults } from '../../src/lib/importers/ibkr/config';
import { parseFlexQuery } from '../../src/lib/importers/ibkr/flexXml';
import { SymbolMap, type SymbolEntry } from '../../src/lib/importers/symbols';
import { canonicalize, readExpected, readFixture } from '../helpers/beancountExpected';

/** The same book as the Python tests: [symbol, ISIN] pairs. */
const FUND_CODES: SymbolEntry[] = [
	['AMLP', 'US00162Q4525'],
	['DGSE.MI', 'IE00BQZJBM26'],
	['OPI', 'US67623C1099'],
	['PFXF', 'US92189F4292'],
	['SDIV', 'US37960A6698'],
	['SDIV.MI', 'IE00077FRP95'],
	['VACF.AX', 'AU00000VACF9'],
	['VAP.AX', 'AU000000VAP7'],
	['VGOV_F', 'IE00B42WWV65'],
	['VHY.AX', 'AU000000VHY4'],
	['WTED.DE', 'IE00BQZJBM26']
];

const CONFIG: IbkrConfig = {
	cashAccount: 'Assets:Investments:IB:Cash:{currency}',
	stockAccount: 'Assets:Investments:IB:Stocks:{symbol}',
	distributionAccount: 'Income:Investments:Dividend:IB:{currency}:{symbol}',
	distributionPayee: '{symbol} distribution',
	capitalGainAccount: 'Income:Investment:Capital-Gains:IB',
	brokerInterestAccount: 'Income:Investments:Interest:IB:Cash',
	feesAccount: 'Expenses:Financial:IB',
	withholdingTaxAccount: 'Expenses:Investments:IB:WithholdingTax',
	transferAccounts: { EUR: 'Assets:Bank-Accounts:EUR', AUD: 'Assets:Bank-Accounts:AUD' }
};

function run(xml: string, config = CONFIG) {
	const warnings: string[] = [];
	const [statement] = parseFlexQuery(xml);
	const imported = cashTransactions(statement.cashTransactions, {
		config,
		symbols: new SymbolMap(FUND_CODES),
		warnings
	});
	return { imported, warnings, canonical: canonicalize(imported.map((i) => i.xact)) };
}

/** Balance assertions are covered by their own tests; leave them out of the expected text. */
const withoutBalances = (lines: string[]) => lines.filter((l) => !l.includes(' balance '));

describe('IBKR cash transactions, against the fixtures', () => {
	const cases = [
		'deposits-withdrawals',
		'brk-int-recvd',
		'commission-adjustment',
		'div-tax',
		'div-interest',
		'simple-div',
		'simple-whtax',
		'tax-reversal',
		'tax-adjustment',
		'multiple-divs',
		'multiple-symbols-one-isin',
		'one-decimal'
	];

	for (const name of cases) {
		it(name, () => {
			const { canonical, warnings } = run(readFixture(`${name}.xml`));
			expect(canonical).toEqual(withoutBalances(readExpected(`${name}.xml`)));
			expect(warnings).toEqual([]);
		});
	}
});

describe('IBKR cash transactions, other cases', () => {
	const statement = (rows: string) =>
		`<FlexQueryResponse><FlexStatements><FlexStatement accountId="A0001111" fromDate="2025-01-01" toDate="2025-01-31" whenGenerated="2025-02-01 00:00:00"><CashTransactions>${rows}</CashTransactions></FlexStatement></FlexStatements></FlexQueryResponse>`;

	it('books a payment in lieu of dividends, and its reversal, separately', () => {
		// Real shape: the reversal comes on a later report date, so it is not merged with the payment.
		const { canonical, warnings } = run(
			statement(
				`<CashTransaction currency="EUR" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" dateTime="2025-01-16 11:20:00" amount="1.35" type="Payment In Lieu Of Dividends" description="OPI(US67623C1099) PAYMENT IN LIEU OF DIVIDEND (Mixed Income)" />` +
					`<CashTransaction currency="EUR" symbol="OPI" isin="US67623C1099" reportDate="2025-01-20" dateTime="2025-01-16 11:20:00" amount="-1.35" type="Payment In Lieu Of Dividends" description="OPI(US67623C1099) PAYMENT IN LIEU OF DIVIDEND - REVERSAL (Mixed Income)" />`
			)
		);
		expect(warnings).toEqual([]);
		expect(canonical).toEqual(
			[
				'2025-01-15 * "OPI distribution" "(Mixed Income)"\n  isin: US67623C1099\n  Assets:Investments:IB:Cash:EUR 1.35 EUR\n  Income:Investments:Dividend:IB:EUR:OPI -1.35 EUR',
				'2025-01-20 * "OPI distribution" "- REVERSAL (Mixed Income)"\n  isin: US67623C1099\n  Assets:Investments:IB:Cash:EUR -1.35 EUR\n  Income:Investments:Dividend:IB:EUR:OPI 1.35 EUR'
			].sort()
		);
	});

	it('does not merge withholding tax into a payment in lieu', () => {
		const { imported } = run(
			statement(
				`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="1" type="Payment In Lieu Of Dividends" />` +
					`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="-0.15" type="Withholding Tax" />`
			)
		);
		expect(imported).toHaveLength(2);
	});

	it('books broker interest paid on the same account as received', () => {
		const { canonical } = run(
			statement(
				`<CashTransaction currency="EUR" reportDate="2025-05-05" amount="-0.5" type="Broker Interest Paid" description="EUR DEBIT INT FOR APR-2025" />`
			)
		);
		expect(canonical).toEqual([
			'2025-05-05 * "Interactive Brokers" "EUR DEBIT INT FOR APR-2025"\n  Assets:Investments:IB:Cash:EUR -0.5 EUR\n  Income:Investments:Interest:IB:Cash 0.5 EUR'
		]);
	});

	it('names a fee by its month', () => {
		const { canonical } = run(
			statement(
				`<CashTransaction currency="EUR" reportDate="2025-05-05" amount="-1" type="Other Fees" description="Market data for Apr 2025" />`
			)
		);
		expect(canonical[0]).toContain('"IB Commission Adjustment" "Fee EUR Apr 2025"');
	});

	it('sums exactly, without floating-point noise', () => {
		const { imported } = run(
			statement(
				`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="0.3" type="Dividends" description="X CASH DIVIDEND USD 1 PER SHARE" />` +
					`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="-0.1" type="Withholding Tax" description="X CASH DIVIDEND USD 1 PER SHARE - US TAX" />` +
					`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="-0.2" type="Withholding Tax" description="X CASH DIVIDEND USD 1 PER SHARE - US TAX" />`
			)
		);
		expect(imported).toHaveLength(1);
		// cash: 0.3 - 0.1 - 0.2 is 5.55e-17 in floats
		expect(imported[0].xact.postings[0].amount).toBe(0);
	});

	it('warns and creates nothing for a row type it does not know', () => {
		const { imported, warnings } = run(
			statement(
				`<CashTransaction currency="USD" reportDate="2025-01-15" amount="5" type="Bond Interest Received" />`
			)
		);
		expect(imported).toHaveLength(0);
		expect(warnings).toEqual([
			'Cash transaction type "Bond Interest Received" is not supported yet; skipped 5 USD on 2025-01-15.'
		]);
	});

	it('falls back to the ISIN for an unknown security, flags it and warns', () => {
		const { imported, warnings } = run(
			statement(
				`<CashTransaction currency="USD" symbol="ZZZ" isin="US0000000000" reportDate="2025-01-15" amount="2" type="Dividends" description="ZZZ(US0000000000) CASH DIVIDEND USD 1 PER SHARE" />`
			)
		);
		expect(imported[0].xact.payee).toBe('US0000000000 distribution');
		expect(imported[0].xact.flag).toBe('!');
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain('US0000000000');
	});

	it('leaves a deposit on the placeholder account when no transfer account is configured', () => {
		const { imported, warnings } = run(
			statement(
				`<CashTransaction currency="GBP" reportDate="2025-01-15" amount="10" type="Deposits/Withdrawals" />`
			)
		);
		expect(imported[0].xact.flag).toBe('!');
		expect(imported[0].xact.postings[1].account).toBe(PLACEHOLDER_ACCOUNT);
		expect(warnings[0]).toContain('No transfer account is configured for GBP');
	});

	it('records where a row came from, for the review screen', () => {
		const { imported } = run(readFixture('simple-div.xml'));
		expect(imported[0].details).toEqual([
			['Value date', '2025-02-21'],
			['ISIN', 'US67623C1099']
		]);
		expect(imported[0].matchText).toEqual(['OPI', 'OPI distribution']);
	});
});

describe('groomDividendDescription', () => {
	it('drops everything up to DIVIDEND', () => {
		expect(
			groomDividendDescription('VGOV(IE00B42WWV65) CASH DIVIDEND GBP 0.05 PER SHARE (Mixed Income)')
		).toBe('GBP 0.05 PER SHARE (Mixed Income)');
		expect(groomDividendDescription('EXH9(X) PAYMENT IN LIEU OF DIVIDEND (Mixed Income)')).toBe(
			'(Mixed Income)'
		);
	});

	it('keeps text without DIVIDEND, and tolerates no text', () => {
		expect(groomDividendDescription('SOMETHING ELSE')).toBe('SOMETHING ELSE');
		expect(groomDividendDescription(undefined)).toBe('');
	});
});

describe('SymbolMap', () => {
	const map = new SymbolMap(FUND_CODES);

	it('resolves a ticker that matches the book symbol and ISIN', () => {
		expect(map.resolve({ symbol: 'OPI', isin: 'US67623C1099' })).toBe('OPI');
	});

	it('finds the book symbol by ISIN when the ticker differs', () => {
		expect(map.resolve({ symbol: 'VGOV', isin: 'IE00B42WWV65' })).toBe('VGOV_F');
	});

	it('picks the right listing of a dual-listed ISIN by the ticker', () => {
		expect(map.resolve({ symbol: 'DGSE', isin: 'IE00BQZJBM26' })).toBe('DGSE.MI');
		expect(map.resolve({ symbol: 'WTED', isin: 'IE00BQZJBM26' })).toBe('WTED.DE');
		expect(map.resolve({ symbol: 'NOPE', isin: 'IE00BQZJBM26' })).toBeUndefined();
	});

	it('does not trust a ticker whose ISIN differs (same ticker, two listings)', () => {
		expect(map.resolve({ symbol: 'SDIV', isin: 'US37960A6698' })).toBe('SDIV');
		expect(map.resolve({ symbol: 'SDIV', isin: 'IE00077FRP95' })).toBe('SDIV.MI');
	});

	it('returns undefined for an unknown ISIN or no ISIN', () => {
		expect(map.resolve({ symbol: 'ZZZ', isin: 'US0000000000' })).toBeUndefined();
		expect(map.resolve({ symbol: 'OPI' })).toBeUndefined();
	});

	it('supports a three-part entry and ignores a pair registered twice', () => {
		const m = new SymbolMap([
			...FUND_CODES,
			['VGOV', 'VGOV.F', 'IE00B42WWV65'],
			['OPI', 'US67623C1099']
		]);
		expect(m.resolve({ symbol: 'VGOV', isin: 'IE00B42WWV65' })).toBe('VGOV.F');
		expect(m.resolve({ symbol: 'OPI', isin: 'US67623C1099' })).toBe('OPI');
	});
});

describe('IBKR distributions tagged as interest', () => {
	const xml = `<FlexQueryResponse><FlexStatements><FlexStatement accountId="A0001111" fromDate="2025-01-01" toDate="2025-01-31" whenGenerated="2025-02-01 00:00:00"><CashTransactions><CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="10" type="Dividends" description="OPI(US67623C1099) CASH DIVIDEND USD 0.1 PER SHARE" /><CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="-1.5" type="Withholding Tax" description="OPI(US67623C1099) CASH DIVIDEND USD 0.1 PER SHARE - US TAX" /></CashTransactions></FlexStatement></FlexStatements></FlexQueryResponse>`;
	const interestConfig = { ...CONFIG, interestAccount: 'Income:Interest:IB:{symbol}' };

	function accounts(config: IbkrConfig, kinds: Record<string, string>, warnings: string[] = []) {
		const [statement] = parseFlexQuery(xml);
		const [imported] = cashTransactions(statement.cashTransactions, {
			config,
			symbols: new SymbolMap(FUND_CODES),
			distributionKinds: kinds,
			warnings
		});
		return imported.xact.postings.map((p) => p.account);
	}

	it('books a tagged security on the interest account, tax stays on the tax account', () => {
		expect(accounts(interestConfig, { OPI: 'interest' })).toEqual([
			'Assets:Investments:IB:Cash:USD',
			'Income:Interest:IB:OPI',
			'Expenses:Investments:IB:WithholdingTax'
		]);
	});

	it('ignores other tags and untagged securities', () => {
		expect(accounts(interestConfig, { OPI: 'dividend' })).toContain(
			'Income:Investments:Dividend:IB:USD:OPI'
		);
		expect(accounts(interestConfig, {})).toContain('Income:Investments:Dividend:IB:USD:OPI');
	});

	it('falls back to the distribution account, once-warned, without an interest account', () => {
		const warnings: string[] = [];
		expect(accounts(CONFIG, { OPI: 'interest' }, warnings)).toContain(
			'Income:Investments:Dividend:IB:USD:OPI'
		);
		expect(warnings).toHaveLength(1);
	});
});

describe('IBKR review fixes (section 9)', () => {
	const statement = (rows: string) =>
		`<FlexQueryResponse><FlexStatements><FlexStatement accountId="A0001111" fromDate="2025-01-01" toDate="2025-01-31" whenGenerated="2025-02-01 00:00:00"><CashTransactions>${rows}</CashTransactions></FlexStatement></FlexStatements></FlexQueryResponse>`;

	it('fills {broker} in deposits, fees and interest outside the resolver', () => {
		const config: IbkrConfig = {
			...CONFIG,
			brokerName: 'IB',
			cashAccount: 'Assets:Investments:{broker}:Cash:{currency}',
			feesAccount: 'Expenses:{broker}:Fees',
			brokerInterestAccount: 'Income:{broker}:Interest'
		};
		const { imported, warnings } = run(
			statement(
				`<CashTransaction currency="EUR" reportDate="2025-01-15" amount="10" type="Deposits/Withdrawals" />` +
					`<CashTransaction currency="EUR" reportDate="2025-01-16" amount="-1" type="Other Fees" description="Market data Apr 2025" />` +
					`<CashTransaction currency="EUR" reportDate="2025-01-17" amount="0.5" type="Broker Interest Received" description="EUR CREDIT INT" />`
			),
			config
		);
		expect(warnings).toEqual([]);
		expect(imported[0].xact.postings[0].account).toBe('Assets:Investments:IB:Cash:EUR');
		expect(imported[1].xact.postings.map((p) => p.account)).toEqual([
			'Expenses:IB:Fees',
			'Assets:Investments:IB:Cash:EUR'
		]);
		expect(imported[2].xact.postings.map((p) => p.account)).toEqual([
			'Assets:Investments:IB:Cash:EUR',
			'Income:IB:Interest'
		]);
	});

	it('resolves a dual-listed ISIN through the holdings heuristic', () => {
		// DGSE.MI and WTED.DE share IE00BQZJBM26; the row's ticker verifies neither.
		const row = `<CashTransaction currency="EUR" symbol="VWO" isin="IE00BQZJBM26" reportDate="2025-01-15" amount="2" type="Dividends" description="VWO(IE00BQZJBM26) CASH DIVIDEND EUR 1 PER SHARE" />`;
		const [stmt] = parseFlexQuery(statement(row));
		const warnings: string[] = [];
		const [imported] = cashTransactions(stmt.cashTransactions, {
			config: CONFIG,
			symbols: new SymbolMap(FUND_CODES),
			openPositions: new Map([['WTED.DE', ['Assets:Investments:IB:Stocks:WTED-DE']]]),
			accountRoot: 'Assets:Investments:IB',
			warnings
		});
		expect(imported.xact.flag).toBe('*');
		expect(imported.xact.payee).toBe('WTED.DE distribution');
		expect(warnings).toEqual([]);
	});

	it('stays ambiguous for a dual-listed ISIN without position information', () => {
		const row = `<CashTransaction currency="EUR" symbol="VWO" isin="IE00BQZJBM26" reportDate="2025-01-15" amount="2" type="Dividends" description="VWO(IE00BQZJBM26) CASH DIVIDEND EUR 1 PER SHARE" />`;
		const { imported, warnings } = run(statement(row));
		expect(imported[0].xact.flag).toBe('!');
		expect(imported[0].xact.payee).toBe('DGSE.MI distribution');
		expect(warnings[0]).toContain('DGSE.MI');
		expect(warnings[0]).toContain('WTED.DE');
	});

	it('keeps the ! flag when a merged tax row has no resolving account', () => {
		// No withholdingTaxAccount and no lower layer provides one.
		const config: IbkrConfig = { ...CONFIG, withholdingTaxAccount: undefined };
		const { imported, warnings } = run(
			statement(
				`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="1" type="Dividends" description="OPI(US67623C1099) CASH DIVIDEND USD 1 PER SHARE" />` +
					`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="-0.15" type="Withholding Tax" description="OPI(US67623C1099) CASH DIVIDEND USD 1 PER SHARE - US TAX" />`
			),
			config
		);
		expect(imported).toHaveLength(1);
		expect(imported[0].xact.flag).toBe('!');
		expect(imported[0].xact.postings.some((p) => p.account === PLACEHOLDER_ACCOUNT)).toBe(true);
		expect(warnings.some((w) => w.includes('withholding tax'))).toBe(true);
	});

	it('applies the common defaults at import when the config sets no templates', () => {
		const config: IbkrConfig = {
			...CONFIG,
			brokerName: 'IB',
			cashAccount: undefined,
			distributionAccount: undefined
		};
		const [stmt] = parseFlexQuery(
			statement(
				`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="2" type="Dividends" description="OPI(US67623C1099) CASH DIVIDEND USD 1 PER SHARE" />`
			)
		);
		const warnings: string[] = [];
		const [imported] = cashTransactions(stmt.cashTransactions, {
			config,
			symbols: new SymbolMap(FUND_CODES),
			commonDefaults: {
				cash: 'Assets:Investments:{broker}:Cash:{currency}',
				distribution: 'Income:Dividends:{broker}:{symbol}'
			},
			builtInDefaults: {
				cash: 'Assets:Broker:Cash:{currency}',
				distribution: 'Income:Broker:{symbol}'
			},
			warnings
		});
		// The common defaults win over the built-in defaults.
		expect(imported.xact.postings.map((p) => p.account)).toEqual([
			'Assets:Investments:IB:Cash:USD',
			'Income:Dividends:IB:OPI'
		]);
		expect(warnings).toEqual([]);
	});

	it('falls back to the built-in defaults when no override or common default exists', () => {
		const config: IbkrConfig = {
			...CONFIG,
			cashAccount: undefined,
			distributionAccount: undefined
		};
		const [stmt] = parseFlexQuery(
			statement(
				`<CashTransaction currency="USD" symbol="OPI" isin="US67623C1099" reportDate="2025-01-15" amount="2" type="Dividends" description="OPI(US67623C1099) CASH DIVIDEND USD 1 PER SHARE" />`
			)
		);
		const warnings: string[] = [];
		const [imported] = cashTransactions(stmt.cashTransactions, {
			config: { ...config, brokerName: 'IB' },
			symbols: new SymbolMap(FUND_CODES),
			builtInDefaults: {
				cash: 'Assets:Investments:IB:Cash:{currency}',
				distribution: 'Income:Investments:Dividend:IB:{symbol}'
			},
			warnings
		});
		expect(imported.xact.postings.map((p) => p.account)).toEqual([
			'Assets:Investments:IB:Cash:USD',
			'Income:Investments:Dividend:IB:OPI'
		]);
	});

	it('books non-distribution rows on the common cash default, same as distributions', () => {
		// Re-review N2 / task 9.18: with a common cash default and no config
		// cashAccount, deposits, fees, interest and distributions must all book
		// on the same account (balance assertions keep passing).
		const config: IbkrConfig = { ...CONFIG, cashAccount: undefined, brokerName: 'IB' };
		const [stmt] = parseFlexQuery(
			statement(
				`<CashTransaction currency="EUR" reportDate="2025-01-15" amount="10" type="Deposits/Withdrawals" />` +
					`<CashTransaction currency="EUR" reportDate="2025-01-16" amount="-1" type="Other Fees" description="Market data Apr 2025" />` +
					`<CashTransaction currency="EUR" reportDate="2025-01-17" amount="0.5" type="Broker Interest Received" description="EUR CREDIT INT" />` +
					`<CashTransaction currency="EUR" symbol="OPI" isin="US67623C1099" reportDate="2025-01-18" amount="2" type="Dividends" description="OPI(US67623C1099) CASH DIVIDEND EUR 1 PER SHARE" />`
			)
		);
		const warnings: string[] = [];
		const imported = cashTransactions(stmt.cashTransactions, {
			config,
			symbols: new SymbolMap(FUND_CODES),
			commonDefaults: { cash: 'Assets:Cash:{broker}:{currency}' },
			builtInDefaults: ibkrBuiltInDefaults,
			warnings
		});
		expect(warnings).toEqual([]);
		expect(imported).toHaveLength(4);
		for (const i of imported) {
			expect(i.xact.postings.some((p) => p.account === 'Assets:Cash:IB:EUR')).toBe(true);
		}
	});

	it('never leaves {broker} literal outside the resolver: unfillable templates fall back', () => {
		// Re-review N4 / task 9.20: without a broker name, a {broker} template
		// falls through to the next layer (cash) or the shipped default (fees,
		// interest) instead of booking a literal placeholder.
		const config: IbkrConfig = {
			...CONFIG,
			cashAccount: 'Assets:Investments:{broker}:Cash:{currency}',
			feesAccount: 'Expenses:{broker}:Fees',
			brokerInterestAccount: 'Income:{broker}:Interest'
		};
		const { imported, warnings } = run(
			statement(
				`<CashTransaction currency="EUR" reportDate="2025-01-15" amount="10" type="Deposits/Withdrawals" />` +
					`<CashTransaction currency="EUR" reportDate="2025-01-16" amount="-1" type="Other Fees" description="Market data Apr 2025" />` +
					`<CashTransaction currency="EUR" reportDate="2025-01-17" amount="0.5" type="Broker Interest Received" description="EUR CREDIT INT" />`
			),
			config
		);
		expect(warnings).toEqual([]);
		for (const i of imported) {
			for (const p of i.xact.postings) {
				expect(p.account).not.toContain('{');
			}
		}
		// The cash leg falls through to the built-in default.
		expect(imported[0].xact.postings[0].account).toBe('Assets:Investments:IB:Cash:EUR');
		// The explicit fields fall back to their shipped defaults.
		expect(imported[1].xact.postings[0].account).toBe('Expenses:Investments:IB:Fees');
		expect(imported[2].xact.postings[1].account).toBe('Income:Investments:Interest:IB');
	});
});
