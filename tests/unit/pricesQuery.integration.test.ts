/*
	Integration: the /ledger/prices page flow (fetchPricesPage) against the real
	ledger engine (WASM), with a book that has two prices for the same security
	on the same day — the case the cursor's duplicate handling exists for.
*/
import { beforeAll, describe, expect, it } from 'vitest';
import { ensureInitialized, queryMultiFile } from '#lib/services/rustledger';
import {
	fetchPricesPage,
	type PriceRow,
	type PricesCursor,
	type PricesFilter,
	type QueryFn
} from '#lib/services/prices/pricesQuery';

const BOOK = `
2020-01-01 open Assets:Cash

2026-01-01 price VTI 100.00 USD
2026-01-01 price VTI 101.00 USD
2026-01-02 price VTI 102.50 USD
2026-01-03 price BND 70.00 EUR
2026-01-03 price RING 32.00 AUD
2026-01-04 price VTI 103.00 USD
`;

const queryFn: QueryFn = async (query) => {
	const result = queryMultiFile({ 'book.bean': BOOK }, 'book.bean', query);
	return {
		columns: result.columns,
		rows: result.rows as unknown[][],
		errors: result.errors
	};
};

/** Pages through the whole result set the way the page's Load more does. */
async function loadAll(filter: PricesFilter, pageSize: number): Promise<PriceRow[]> {
	const all: PriceRow[] = [];
	let cursor: PricesCursor | null = null;
	let more = true;
	for (let guard = 0; more && guard < 20; guard++) {
		const { page, more: hasMore } = await fetchPricesPage(queryFn, filter, all, cursor, pageSize);
		all.push(...page);
		more = hasMore && page.length > 0;
		const last = page[page.length - 1];
		cursor = last ? { date: last.date, security: last.security } : null;
	}
	return all;
}

const keys = (rows: PriceRow[]) =>
	rows.map((r) => `${r.date}|${r.security}|${r.amount}|${r.currency}`);

beforeAll(async () => {
	await ensureInitialized();
});

describe('prices page against the WASM engine', () => {
	it('pages through all prices newest-first, without skipping or repeating rows', async () => {
		const all = await loadAll({}, 2);
		expect(keys(all)).toEqual([
			'2026-01-04|VTI|103|USD',
			'2026-01-03|RING|32|AUD',
			'2026-01-03|BND|70|EUR',
			'2026-01-02|VTI|102.5|USD',
			'2026-01-01|VTI|101|USD',
			'2026-01-01|VTI|100|USD'
		]);
	});

	it('keeps same-day duplicate prices across a page boundary', async () => {
		// pageSize 4 puts the boundary inside the two 2026-01-01 VTI rows.
		const all = await loadAll({}, 4);
		expect(keys(all).filter((k) => k.startsWith('2026-01-01'))).toEqual([
			'2026-01-01|VTI|101|USD',
			'2026-01-01|VTI|100|USD'
		]);
		expect(new Set(keys(all)).size).toBe(all.length);
	});

	it('filters by exact date', async () => {
		const all = await loadAll({ date: '2026-01-01' }, 30);
		expect(all.map((r) => r.date)).toEqual(['2026-01-01', '2026-01-01']);
	});

	it('filters security case-insensitively as a substring', async () => {
		const all = await loadAll({ security: 'vti' }, 30);
		expect(all.every((r) => r.security === 'VTI')).toBe(true);
		expect(all).toHaveLength(4);
	});

	it('filters the quote currency via currency(amount)', async () => {
		const all = await loadAll({ currency: 'aud' }, 30);
		expect(keys(all)).toEqual(['2026-01-03|RING|32|AUD']);
	});

	it('combines filters', async () => {
		const all = await loadAll({ security: 'v', currency: 'usd' }, 30);
		expect(all).toHaveLength(4);
		expect(all.every((r) => r.currency === 'USD')).toBe(true);
	});

	it('surfaces engine errors instead of swallowing them', async () => {
		await expect(
			fetchPricesPage(
				() =>
					Promise.resolve({
						columns: [],
						rows: [],
						errors: [{ message: 'boom' }]
					}),
				{},
				[],
				null,
				30
			)
		).rejects.toThrow('boom');
	});
});
