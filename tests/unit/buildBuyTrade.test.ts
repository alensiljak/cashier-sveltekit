/*
    buildBuyTrade: the guided Buy form's draft builder (buy-trade-entry tasks
    4.1/4.2). Shape tests for the no-fee/with-fee drafts in both annotation
    styles, plus engine-level checks that each generated draft validates
    without a balance error and auto-balances the cash leg to
    -(qty × price + fee) in the annotation currency.
*/
import { beforeAll, describe, expect, it } from 'vitest';
import { createParsedLedger, ensureInitialized, validateSource } from '#lib/services/rustledger';
import { xactToBeancountText } from '#lib/utils/xactUtils';
import { Dec } from '#lib/utils/decimal';
import { buildBuyTrade, type BuyTradeInput } from '#lib/tradeEntry/buildBuyTrade';

const BASE: BuyTradeInput = {
	date: '2026-12-29',
	payee: 'Broker',
	note: 'Buy VGEB',
	securityAccount: 'Assets:Invest:ETF',
	commodity: 'VGEB.DE',
	cashAccount: 'Assets:Cash',
	quantity: 23,
	price: 21.323,
	priceCurrency: 'EUR',
	annotationStyle: '{'
};

describe('buildBuyTrade shapes', () => {
	it('no fee, @ annotation: shares leg with price, blank cash leg in EUR', () => {
		const tx = buildBuyTrade({ ...BASE, annotationStyle: '@' });

		expect(tx.date).toBe('2026-12-29');
		expect(tx.payee).toBe('Broker');
		expect(tx.note).toBe('Buy VGEB');
		expect(tx.postings).toHaveLength(2);

		const [shares, cash] = tx.postings;
		expect(shares.account).toBe('Assets:Invest:ETF');
		expect(shares.amount).toBe(23);
		expect(shares.currency).toBe('VGEB.DE');
		expect(shares.priceAmount).toBe(21.323);
		expect(shares.priceCurrency).toBe('EUR');
		expect(shares.costAmount).toBeUndefined();

		expect(cash.account).toBe('Assets:Cash');
		expect(cash.amount).toBeUndefined();
		expect(cash.currency).toBe('EUR');
	});

	it('no fee, {} annotation: shares leg with cost, blank cash leg in EUR', () => {
		const tx = buildBuyTrade({ ...BASE, annotationStyle: '{' });

		expect(tx.postings).toHaveLength(2);
		const [shares, cash] = tx.postings;
		expect(shares.costAmount).toBe(21.323);
		expect(shares.costCurrency).toBe('EUR');
		expect(shares.costDate).toBeUndefined();
		expect(shares.priceAmount).toBeUndefined();
		expect(cash.amount).toBeUndefined();
		expect(cash.currency).toBe('EUR');
	});

	it.each(['@', '{'] as const)(
		'with fee, %s annotation: positive fee leg, blank cash leg',
		(style) => {
			const tx = buildBuyTrade({
				...BASE,
				annotationStyle: style,
				fee: 1,
				feeAccount: 'Expenses:Fees'
			});

			expect(tx.postings).toHaveLength(3);
			const [shares, fee, cash] = tx.postings;
			expect(shares.account).toBe('Assets:Invest:ETF');
			expect(fee.account).toBe('Expenses:Fees');
			expect(fee.amount).toBe(1);
			expect(fee.currency).toBe('EUR');
			expect(cash.account).toBe('Assets:Cash');
			expect(cash.amount).toBeUndefined();
			expect(cash.currency).toBe('EUR');
		}
	);

	it('no fee leg when the fee is zero, undefined, or lacks an account', () => {
		expect(buildBuyTrade({ ...BASE, fee: 0, feeAccount: 'Expenses:Fees' }).postings).toHaveLength(
			2
		);
		expect(buildBuyTrade({ ...BASE, fee: undefined }).postings).toHaveLength(2);
		expect(buildBuyTrade({ ...BASE, fee: 1 }).postings).toHaveLength(2);
	});
});

describe('buildBuyTrade engine validation (task 4.2)', () => {
	beforeAll(async () => {
		await ensureInitialized();
	});

	/** Balance-related validation errors only — a lone transaction legitimately
	 *  carries ledger-context errors (accounts not opened, currency not declared). */
	function balanceErrors(source: string): string[] {
		return validateSource(source)
			.errors.filter((e) => /balanc/i.test(e.message))
			.map((e) => `${e.code}: ${e.message}`);
	}

	/** The cash leg's auto-balanced amount after the engine interpolates it. */
	function cashLegAmount(source: string): number {
		const ledger = createParsedLedger(source);
		expect(ledger).not.toBeNull();
		try {
			const directives = ledger!.getDirectives() as any[];
			const tx = directives.find((d) => d.type === 'transaction');
			const cash = tx.postings[tx.postings.length - 1];
			return parseFloat(cash.units.number);
		} finally {
			ledger!.free();
		}
	}

	it.each([
		{ style: '@' as const, fee: undefined, feeAccount: undefined },
		{ style: '{' as const, fee: undefined, feeAccount: undefined },
		{ style: '@' as const, fee: 1, feeAccount: 'Expenses:Fees' },
		{ style: '{' as const, fee: 1, feeAccount: 'Expenses:Fees' }
	])(
		'draft ($style, fee=$fee) validates and auto-balances the cash leg',
		({ style, fee, feeAccount }) => {
			const tx = buildBuyTrade({ ...BASE, annotationStyle: style, fee, feeAccount });
			const source = xactToBeancountText(tx, 'EUR');

			expect(balanceErrors(source)).toEqual([]);

			const expected = Dec.parse('23')
				.mul(Dec.parse('21.323'))
				.add(fee ? Dec.parse(String(fee)) : Dec.ZERO)
				.neg();
			expect(cashLegAmount(source)).toBeCloseTo(expected.toNumber(), 6);
		}
	);

	it('negative control: a wrong explicit cash amount is detected as a balance error', () => {
		const tx = buildBuyTrade({ ...BASE, annotationStyle: '@' });
		tx.postings[1].amount = -1; // wrong: should auto-balance to -490.429
		tx.postings[1].currency = 'EUR';
		const source = xactToBeancountText(tx, 'EUR');

		expect(balanceErrors(source).length).toBeGreaterThan(0);
	});
});
