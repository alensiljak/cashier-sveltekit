/*
    Tests for the recorded-ledger lookups in existing.ts: the meta-keyed
    recorded-transaction lookups and the open-account existence check.
    The ledger service is mocked; the BQL strings and result shapes are what
    fullLedgerService.query returns.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	ensureLoaded: vi.fn(async () => {}),
	query: vi.fn(async (_bql: string) => ({
		columns: [] as string[],
		rows: [] as unknown[][],
		errors: []
	})),
	getAllAccounts: vi.fn(async () => [] as { name: string; currencies: string[] }[])
}));
vi.mock('#lib/services/ledgerWorkerClient', () => ({
	default: {
		ensureLoaded: mocks.ensureLoaded,
		query: mocks.query,
		getAllAccounts: mocks.getAllAccounts
	}
}));

import { Posting, Xact } from '#lib/data/model';
import {
	findRecordedByMeta,
	findRecordedDistribution,
	loadOpenAccountNames,
	missingAccounts
} from '#lib/importers/existing';

function lastQuery(): string {
	return mocks.query.mock.calls.at(-1)?.[0] ?? '';
}

describe('findRecordedByMeta', () => {
	beforeEach(() => {
		mocks.query.mockClear();
	});

	const COLUMNS = ['id', 'date', 'payee', 'narration', 'entry'];

	it('finds the recorded transaction carrying the metadata key', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [
				[1, '2026-12-29', 'VEMT distribution', '', { meta: { 'scalable-id': 'CASH_1' } }],
				[2, '2026-12-29', 'Other', '', { meta: { 'scalable-id': 'CASH_2' } }]
			],
			errors: []
		});
		const found = await findRecordedByMeta('scalable-id', 'CASH_1', '2026-12-01', '2026-12-31');
		expect(found).toHaveLength(1);
		expect(found[0].xact.id).toBe(1);
		expect(found[0].xact.date).toBe('2026-12-29');
		expect(found[0].xact.payee).toBe('VEMT distribution');
		expect(found[0].meta['scalable-id']).toBe('CASH_1');
	});

	it('counts an entry once even when BQL returns one row per posting', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [
				[1, '2026-12-29', 'VEMT distribution', '', { meta: { 'scalable-id': 'CASH_1' } }],
				[1, '2026-12-29', 'VEMT distribution', '', { meta: { 'scalable-id': 'CASH_1' } }]
			],
			errors: []
		});
		const found = await findRecordedByMeta('scalable-id', 'CASH_1', '2026-12-01', '2026-12-31');
		expect(found).toHaveLength(1);
	});

	it('passes the date range into the query', async () => {
		await findRecordedByMeta('scalable-id', 'CASH_1', '2026-12-01', '2026-12-31');
		expect(lastQuery()).toContain('date >= 2026-12-01');
		expect(lastQuery()).toContain('date <= 2026-12-31');
	});

	it('returns nothing when no entry carries the key', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [[1, '2026-12-29', 'VEMT distribution', '', { meta: { isin: 'IE00BZ163L38' } }]],
			errors: []
		});
		const found = await findRecordedByMeta('scalable-id', 'CASH_1', '2026-12-01', '2026-12-31');
		expect(found).toEqual([]);
	});
});

describe('findRecordedDistribution', () => {
	beforeEach(() => {
		mocks.query.mockClear();
	});

	const COLUMNS = ['id', 'date', 'payee', 'narration', 'number', 'currency', 'entry'];
	const MATCH = {
		isin: 'IE00BZ163L38',
		account: 'Assets:Investments:Scalable:Cash-EUR',
		amount: 5.08,
		currency: 'EUR',
		date: '2026-12-29'
	};

	function row(over: { id?: number; amount?: number; currency?: string; isin?: string } = {}) {
		return [
			over.id ?? 7,
			'2026-12-29',
			'VEMT distribution',
			'',
			over.amount ?? 5.08,
			over.currency ?? 'EUR',
			{ meta: { isin: over.isin ?? 'IE00BZ163L38' } }
		];
	}

	it('matches the same ISIN, amount and currency on the account', async () => {
		mocks.query.mockResolvedValueOnce({ columns: COLUMNS, rows: [row()], errors: [] });
		const found = await findRecordedDistribution(MATCH);
		expect(found).toHaveLength(1);
		expect(found[0].xact.id).toBe(7);
		expect(found[0].meta.isin).toBe('IE00BZ163L38');
	});

	it('queries the account within a 3-day window by default', async () => {
		await findRecordedDistribution(MATCH);
		const bql = lastQuery();
		expect(bql).toContain("account = 'Assets:Investments:Scalable:Cash-EUR'");
		expect(bql).toContain('date >= 2026-12-26');
		// 2026-12-29 + 3 days rolls over into January.
		expect(bql).toContain('date <= 2027-01-01');
	});

	it('respects a custom window', async () => {
		await findRecordedDistribution({ ...MATCH, windowDays: 0 });
		expect(lastQuery()).toContain('date >= 2026-12-29');
		expect(lastQuery()).toContain('date <= 2026-12-29');
	});

	it('ignores the same ISIN with a different amount', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [row({ amount: 4.83 })],
			errors: []
		});
		expect(await findRecordedDistribution(MATCH)).toEqual([]);
	});

	it('ignores a different ISIN', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [row({ isin: 'IE00BGC8W009' })],
			errors: []
		});
		expect(await findRecordedDistribution(MATCH)).toEqual([]);
	});

	it('ignores a different currency', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [row({ currency: 'USD' })],
			errors: []
		});
		expect(await findRecordedDistribution(MATCH)).toEqual([]);
	});

	it('skips candidates stamped with a different provider id', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [
				[
					7,
					'2026-12-29',
					'VEMT distribution',
					'',
					5.08,
					'EUR',
					{ meta: { isin: 'IE00BZ163L38', 'scalable-id': 'CASH_OTHER' } }
				],
				row({ id: 8 })
			],
			errors: []
		});
		const found = await findRecordedDistribution({
			...MATCH,
			providerIdKey: 'scalable-id',
			providerId: 'CASH_MINE'
		});
		expect(found).toHaveLength(1);
		expect(found[0].xact.id).toBe(8);
	});

	it('keeps a candidate stamped with the same provider id', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [
				[
					7,
					'2026-12-29',
					'VEMT distribution',
					'',
					5.08,
					'EUR',
					{ meta: { isin: 'IE00BZ163L38', 'scalable-id': 'CASH_MINE' } }
				]
			],
			errors: []
		});
		const found = await findRecordedDistribution({
			...MATCH,
			providerIdKey: 'scalable-id',
			providerId: 'CASH_MINE'
		});
		expect(found).toHaveLength(1);
	});

	it('skips ids another row already claimed', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [row({ id: 7 }), row({ id: 8 })],
			errors: []
		});
		const found = await findRecordedDistribution({ ...MATCH, excludeIds: new Set([7]) });
		expect(found).toHaveLength(1);
		expect(found[0].xact.id).toBe(8);
	});

	it('ignores entries without ISIN metadata', async () => {
		mocks.query.mockResolvedValueOnce({
			columns: COLUMNS,
			rows: [[7, '2026-12-29', 'VEMT distribution', '', 5.08, 'EUR', { meta: {} }]],
			errors: []
		});
		expect(await findRecordedDistribution(MATCH)).toEqual([]);
	});
});

describe('loadOpenAccountNames', () => {
	it('returns the names of the accounts open in the book', async () => {
		mocks.getAllAccounts.mockResolvedValueOnce([
			{ name: 'Assets:Cash', currencies: ['EUR'] },
			{ name: 'Income:Dividends', currencies: [] }
		]);
		const names = await loadOpenAccountNames();
		expect([...names].sort()).toEqual(['Assets:Cash', 'Income:Dividends']);
		expect(mocks.ensureLoaded).toHaveBeenCalled();
	});
});

describe('missingAccounts', () => {
	function xactWith(...accounts: string[]): Xact {
		const xact = new Xact();
		xact.postings = accounts.map((account) => {
			const p = new Posting();
			p.account = account;
			return p;
		});
		return xact;
	}

	it('lists the posting accounts that are not open, each once', () => {
		const xact = xactWith('Assets:Cash', 'Income:Nope', 'Income:Nope');
		expect(missingAccounts(xact, new Set(['Assets:Cash']))).toEqual(['Income:Nope']);
	});

	it('returns nothing when every posting account is open', () => {
		const xact = xactWith('Assets:Cash', 'Income:Dividends');
		expect(missingAccounts(xact, new Set(['Assets:Cash', 'Income:Dividends']))).toEqual([]);
	});

	it('ignores postings without an account', () => {
		const xact = xactWith('Assets:Cash', '');
		expect(missingAccounts(xact, new Set(['Assets:Cash']))).toEqual([]);
	});
});
