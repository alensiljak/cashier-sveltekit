/*
    Clone fidelity for quick-entry's "start from a past transaction" flow
    (buy-trade-entry tasks 2.1/2.2). Pure-mapping tests plus one integration
    test running the actual clone fetch query against the WASM ledger engine.
*/
import { beforeAll, describe, expect, it } from 'vitest';
import {
	createParsedLedger,
	ensureInitialized,
	queryMultiFile,
	validateSource
} from '#lib/services/rustledger';
import { xactToBeancountText } from '#lib/utils/xactUtils';
import { Posting, Xact } from '#lib/data/model';
import {
	buildClone,
	cloneFetchQuery,
	elideLastPlainAmount,
	mapCloneRows,
	resolveClonePostings
} from '#lib/utils/xactClone';

const COLUMNS = [
	'account',
	'number',
	'currency',
	'price',
	'cost_number',
	'cost_currency',
	'cost_date',
	'lineno'
];

function posting(partial: Partial<Posting>): Posting {
	return Object.assign(new Posting(), partial);
}

describe('mapCloneRows', () => {
	it('preserves a @ price annotation (amount and currency)', () => {
		const rows = [
			[
				'Assets:Invest:ETF',
				'23',
				'VGEB.DE',
				{ number: '21.323', currency: 'EUR' },
				null,
				null,
				null,
				11
			],
			['Assets:Cash', '-490.429', 'EUR', null, null, null, null, 12]
		];
		const postings = mapCloneRows(COLUMNS, rows);

		expect(postings[0].priceAmount).toBe(21.323);
		expect(postings[0].priceCurrency).toBe('EUR');
		expect(postings[0].totalPrice).toBeUndefined();
		expect(postings[1].priceAmount).toBeUndefined();
	});

	it('clones a @@ total price as the per-unit @ price', () => {
		// The engine reads `3 VGEB.DE @@ 99 EUR` back as price 33 with no total flag.
		const rows = [
			[
				'Assets:Invest:ETF',
				'3',
				'VGEB.DE',
				{ number: '33', currency: 'EUR' },
				null,
				null,
				null,
				16
			],
			['Assets:Cash', '-99', 'EUR', null, null, null, null, 17]
		];
		const postings = mapCloneRows(COLUMNS, rows);

		expect(postings[0].priceAmount).toBe(33);
		expect(postings[0].priceCurrency).toBe('EUR');
		expect(postings[0].totalPrice).toBeFalsy();
	});

	it('preserves cost amount/currency but drops the cost date', () => {
		const rows = [
			['Assets:Invest:ETF', '10', 'VGEB.DE', null, '21.5', 'EUR', '2026-01-07', 21],
			['Assets:Cash', '-215', 'EUR', null, null, null, null, 22]
		];
		const postings = mapCloneRows(COLUMNS, rows);

		expect(postings[0].costAmount).toBe(21.5);
		expect(postings[0].costCurrency).toBe('EUR');
		expect(postings[0].costDate).toBeUndefined();
	});

	it('keeps per-posting currencies on a mixed-currency transaction', () => {
		const rows = [
			[
				'Assets:Invest:ETF',
				'23',
				'VGEB.DE',
				{ number: '21.323', currency: 'EUR' },
				null,
				null,
				null,
				11
			],
			['Assets:Cash', '-490.429', 'EUR', null, null, null, null, 12]
		];
		const postings = mapCloneRows(COLUMNS, rows);

		expect(postings[0].currency).toBe('VGEB.DE');
		expect(postings[1].currency).toBe('EUR');
	});

	it('preserves posting order (rows arrive in lineno order)', () => {
		const rows = [
			['Assets:Cash', '-100', 'EUR', null, null, null, null, 5],
			['Assets:Invest:ETF', '5', 'VGEB.DE', { number: '20', currency: 'EUR' }, null, null, null, 6]
		];
		const postings = mapCloneRows(COLUMNS, rows);

		expect(postings.map((p) => p.account)).toEqual(['Assets:Cash', 'Assets:Invest:ETF']);
	});

	it('parses string and number cells alike', () => {
		const rows = [['Expenses:Fees', 1, 'EUR', null, null, null, null, 32]];
		const postings = mapCloneRows(COLUMNS, rows);
		expect(postings[0].amount).toBe(1);
	});

	it('collapses rows sharing a lineno (a split elided leg) into one blank posting', () => {
		// One elided source leg absorbing EUR and USD interpolates into two rows
		// with the same lineno; the clone keeps a single blank posting for it.
		const rows = [
			['Assets:A', '10', 'EUR', null, null, null, null, 9],
			['Assets:B', '5', 'USD', null, null, null, null, 10],
			['Equity:Conversion', '-10', 'EUR', null, null, null, null, 11],
			['Equity:Conversion', '-5', 'USD', null, null, null, null, 11]
		];
		const postings = mapCloneRows(COLUMNS, rows);

		expect(postings).toHaveLength(3);
		expect(postings.map((p) => p.account)).toEqual(['Assets:A', 'Assets:B', 'Equity:Conversion']);
		expect(postings[2].amount).toBeUndefined();
		expect(postings[2].currency).toBe('');
	});
});

describe('elideLastPlainAmount', () => {
	it('blanks the last plain posting and keeps annotated amounts', () => {
		const postings = [
			posting({
				account: 'Assets:Invest:ETF',
				amount: 23,
				currency: 'VGEB.DE',
				priceAmount: 21.323,
				priceCurrency: 'EUR'
			}),
			posting({ account: 'Assets:Cash', amount: -490.429, currency: 'EUR' })
		];
		const result = elideLastPlainAmount(postings);

		expect(result[0].amount).toBe(23);
		expect(result[1].amount).toBeUndefined();
		// Originals untouched.
		expect(postings[1].amount).toBe(-490.429);
	});

	it('skips an annotated last posting and elides an earlier plain one', () => {
		const postings = [
			posting({ account: 'Expenses:Fees', amount: 1, currency: 'EUR' }),
			posting({
				account: 'Assets:Invest:ETF',
				amount: 23,
				currency: 'VGEB.DE',
				costAmount: 21.323,
				costCurrency: 'EUR'
			})
		];
		const result = elideLastPlainAmount(postings);

		expect(result[0].amount).toBeUndefined();
		expect(result[1].amount).toBe(23);
	});

	it('elides nothing when every posting is annotated', () => {
		const postings = [
			posting({
				account: 'Assets:Invest:ETF',
				amount: 23,
				currency: 'VGEB.DE',
				priceAmount: 21.323,
				priceCurrency: 'EUR'
			}),
			posting({
				account: 'Assets:Cash',
				amount: -490.429,
				currency: 'EUR',
				priceAmount: 1,
				priceCurrency: 'EUR'
			})
		];
		const result = elideLastPlainAmount(postings);

		expect(result[0].amount).toBe(23);
		expect(result[1].amount).toBe(-490.429);
	});

	it('changes nothing when a posting is already blank (source elision preserved)', () => {
		const postings = [
			posting({ account: 'Assets:A', amount: 10, currency: 'EUR' }),
			posting({ account: 'Equity:Conversion', currency: '' })
		];
		const result = elideLastPlainAmount(postings);

		expect(result[0].amount).toBe(10);
		expect(result[1].amount).toBeUndefined();
	});
});

describe('resolveClonePostings', () => {
	const searchPostings = [posting({ account: 'Assets:Cash', amount: -10, currency: 'EUR' })];

	it('uses the mapped fetch rows when the fetch succeeded', () => {
		const { postings, usedFallback } = resolveClonePostings(
			{
				columns: COLUMNS,
				rows: [['Assets:Cash', '-10', 'EUR', null, null, null, null, 12]],
				errors: []
			},
			searchPostings
		);
		expect(usedFallback).toBe(false);
		expect(postings).toHaveLength(1);
		expect(postings[0].account).toBe('Assets:Cash');
	});

	it('falls back to the search-result postings when the fetch fails', () => {
		for (const fetchResult of [
			null,
			{ columns: COLUMNS, rows: [], errors: [] },
			{
				columns: COLUMNS,
				rows: [['Assets:Cash', '-10', 'EUR', null, null, null, null, 12]],
				errors: [{ message: 'boom' }]
			}
		]) {
			const { postings, usedFallback } = resolveClonePostings(fetchResult, searchPostings);
			expect(usedFallback).toBe(true);
			expect(postings).toBe(searchPostings);
		}
	});

	it('ignores ledger-wide validation errors that carry a source file', () => {
		// An unrelated E1001 elsewhere in the book rides along in every result;
		// the rows are still correct and must be used.
		const ledgerError = {
			code: 'E1001',
			file: 'cashier.bean',
			line: 43,
			phase: 'validate',
			severity: 'error',
			message: 'Account Assets:Nope was never opened'
		};
		const { postings, usedFallback } = resolveClonePostings(
			{
				columns: COLUMNS,
				rows: [['Assets:Cash', '-10', 'EUR', null, null, null, null, 12]],
				errors: [ledgerError]
			},
			searchPostings
		);
		expect(usedFallback).toBe(false);
		expect(postings).toHaveLength(1);
		expect(postings[0].account).toBe('Assets:Cash');
	});
});

describe('buildClone', () => {
	it('copies payee/note/flag with today’s date and elides the plain cash leg', () => {
		const template = new Xact();
		template.payee = 'Broker';
		template.note = 'Buy VGEB';
		template.flag = '!';
		const postings = [
			posting({
				account: 'Assets:Invest:ETF',
				amount: 23,
				currency: 'VGEB.DE',
				priceAmount: 21.323,
				priceCurrency: 'EUR'
			}),
			posting({ account: 'Assets:Cash', amount: -490.429, currency: 'EUR' })
		];

		const clone = buildClone(template, postings, '2026-12-29');

		expect(clone.date).toBe('2026-12-29');
		expect(clone.payee).toBe('Broker');
		expect(clone.note).toBe('Buy VGEB');
		expect(clone.flag).toBe('!');
		expect(clone.postings[0].priceAmount).toBe(21.323);
		expect(clone.postings[1].amount).toBeUndefined();
		expect(clone.postings[1].currency).toBe('EUR');
	});
});

describe('integration: cloning a past Buy trade through the real engine', () => {
	const BOOK = `
option "operating_currency" "EUR"

2020-01-01 open Assets:Cash
2020-01-01 open Assets:Invest:ETF
2020-01-01 commodity VGEB.DE

2026-01-05 * "Broker" "Buy VGEB"
  Assets:Invest:ETF   23 VGEB.DE @ 21.323 EUR
  Assets:Cash
`;

	beforeAll(async () => {
		await ensureInitialized();
	});

	it('yields a draft whose shares leg keeps @ price, in order, cash leg blank', () => {
		const idResult = queryMultiFile(
			{ 'book.bean': BOOK },
			'book.bean',
			'SELECT id WHERE narration ~ "Buy VGEB"'
		);
		expect(idResult.errors).toEqual([]);
		const id = (idResult.rows as unknown[][])[0][0];

		const fetchResult = queryMultiFile(
			{ 'book.bean': BOOK },
			'book.bean',
			cloneFetchQuery(Number(id))
		);
		expect(fetchResult.errors).toEqual([]);

		const template = new Xact();
		template.id = Number(id);
		template.payee = 'Broker';
		template.note = 'Buy VGEB';
		const { postings, usedFallback } = resolveClonePostings(
			{
				columns: fetchResult.columns,
				rows: fetchResult.rows as unknown[][],
				errors: fetchResult.errors
			},
			[]
		);
		expect(usedFallback).toBe(false);

		const clone = buildClone(template, postings, '2026-12-29');

		expect(clone.postings.map((p) => p.account)).toEqual(['Assets:Invest:ETF', 'Assets:Cash']);
		expect(clone.postings[0].amount).toBe(23);
		expect(clone.postings[0].currency).toBe('VGEB.DE');
		expect(clone.postings[0].priceAmount).toBe(21.323);
		expect(clone.postings[0].priceCurrency).toBe('EUR');
		expect(clone.postings[1].amount).toBeUndefined();
		expect(clone.postings[1].currency).toBe('EUR');
	});
});

describe('integration: cloning a split elided leg through the real engine', () => {
	// One elided source leg absorbing two currencies interpolates into two rows
	// sharing its lineno; the clone must collapse them back into one blank
	// posting whose text re-parses to the original rows.
	const BOOK = `
option "operating_currency" "EUR"

2020-01-01 open Assets:A
2020-01-01 open Assets:B
2020-01-01 open Equity:Conversion

2026-01-05 * "Convert"
  Assets:A            10 EUR
  Assets:B             5 USD
  Equity:Conversion
`;

	beforeAll(async () => {
		await ensureInitialized();
	});

	it('collapses the split leg and round-trips to the original rows', () => {
		const files = { 'book.bean': BOOK };
		const idResult = queryMultiFile(files, 'book.bean', 'SELECT id WHERE narration ~ "Convert"');
		const id = Number((idResult.rows as unknown[][])[0][0]);

		const fetchResult = queryMultiFile(files, 'book.bean', cloneFetchQuery(id));
		expect(fetchResult.errors).toEqual([]);
		// The engine splits the elided leg into two rows sharing a lineno.
		expect(fetchResult.rows).toHaveLength(4);

		const postings = mapCloneRows(fetchResult.columns, fetchResult.rows as unknown[][]);
		expect(postings).toHaveLength(3);
		expect(postings[2].account).toBe('Equity:Conversion');
		expect(postings[2].amount).toBeUndefined();

		const template = new Xact();
		template.id = id;
		const clone = buildClone(template, postings, '2026-12-29');
		// The source's own elision is preserved; nothing further is blanked.
		expect(clone.postings[0].amount).toBe(10);
		expect(clone.postings[2].amount).toBeUndefined();

		const text = xactToBeancountText(clone, 'EUR');
		// No balance error — only ledger-context errors (accounts not opened in
		// the isolated text), which the editor filters out.
		const balanceErrors = validateSource(text).errors.filter((e) => /balanc/i.test(e.message));
		expect(balanceErrors).toEqual([]);

		// Re-parsing the clone text reproduces the original engine rows.
		const ledger = createParsedLedger(text);
		expect(ledger).not.toBeNull();
		try {
			const directives = ledger!.getDirectives() as any[];
			const tx = directives.find((d) => d.type === 'transaction');
			const reparsed = tx.postings.map((p: any) => ({
				account: p.account,
				number: p.units?.number,
				currency: p.units?.currency
			}));
			expect(reparsed).toEqual([
				{ account: 'Assets:A', number: '10', currency: 'EUR' },
				{ account: 'Assets:B', number: '5', currency: 'USD' },
				{ account: 'Equity:Conversion', number: '-10', currency: 'EUR' },
				{ account: 'Equity:Conversion', number: '-5', currency: 'USD' }
			]);
		} finally {
			ledger!.free();
		}
	});
});
