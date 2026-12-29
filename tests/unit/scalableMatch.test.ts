/*
    Tests for the Scalable duplicate detection (match.ts). The ledger service is
    mocked; the two lookups issue different BQL, distinguished here by content.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	ensureLoaded: vi.fn(async () => {}),
	query: vi.fn(async (_bql: string) => ({
		columns: [] as string[],
		rows: [] as unknown[][],
		errors: []
	}))
}));
vi.mock('#lib/services/ledgerWorkerClient', () => ({
	default: { ensureLoaded: mocks.ensureLoaded, query: mocks.query }
}));

import type { ScTransactionDetails } from '#lib/importers/scalable/api';
import type { ScalableConfig } from '#lib/importers/scalable/config';
import { matchDistribution } from '#lib/importers/scalable/match';

const DETAILS: ScTransactionDetails = {
	transaction: {
		id: 'CASH_P1_1159354_P1_2026-12-29',
		kind: 'cash',
		currency: 'EUR',
		lastEventAt: '2026-12-29T00:00:00.000Z',
		isPending: false,
		isCancellation: false,
		security: { isin: 'IE00BZ163L38', name: 'Vanguard USD Emerging Markets Govt Bond (Dist)' },
		history: [{ state: 'SETTLED', timestamp: '2026-12-29T00:00:00' }],
		cash: { transactionType: 'DISTRIBUTION', amount: '5.08', taxDetails: null }
	}
};

const CONFIG: ScalableConfig = {
	cashAccount: 'Assets:Investments:Scalable:Cash-{currency}',
	distributionAccount: 'Income:Investments:Dividend:Scalable:{symbol}'
};

/** BQL of the exact lookup (scans entries) vs the fallback (filters one account). */
const isExactQuery = (bql: string) => !bql.includes('account =');

function exactRow(id = 1, scalableId = 'CASH_P1_1159354_P1_2026-12-29') {
	return [id, '2026-12-29', 'VEMT distribution', '', { meta: { 'scalable-id': scalableId } }];
}

function fallbackRow(
	over: { id?: number; amount?: number; isin?: string; scalableId?: string } = {}
) {
	const meta: Record<string, string> = { isin: over.isin ?? 'IE00BZ163L38' };
	if (over.scalableId) meta['scalable-id'] = over.scalableId;
	return [
		over.id ?? 7,
		'2026-12-29',
		'VEMT distribution',
		'',
		over.amount ?? 5.08,
		'EUR',
		{ meta }
	];
}

/** Answers the exact query with `exactRows`, the fallback query with `fallbackRows`. */
function answer(exactRows: unknown[][], fallbackRows: unknown[][]) {
	mocks.query.mockImplementation(async (bql: string) =>
		isExactQuery(bql)
			? { columns: ['id', 'date', 'payee', 'narration', 'entry'], rows: exactRows, errors: [] }
			: {
					columns: ['id', 'date', 'payee', 'narration', 'number', 'currency', 'entry'],
					rows: fallbackRows,
					errors: []
				}
	);
}

describe('matchDistribution', () => {
	beforeEach(() => {
		mocks.query.mockClear();
	});

	it('finds an exact match by the stamped Scalable id', async () => {
		answer([exactRow()], []);
		const result = await matchDistribution(DETAILS, CONFIG);
		expect(result.status).toBe('exact');
		if (result.status === 'exact') expect(result.match.xact.id).toBe(1);
	});

	it('searches the exact id over a wide date net', async () => {
		answer([], []);
		await matchDistribution(DETAILS, CONFIG);
		const exactBql = mocks.query.mock.calls.map((c) => c[0]).find(isExactQuery)!;
		expect(exactBql).toContain('date >= 2025-12-28');
		expect(exactBql).toContain('date <= 2027-12-30');
	});

	it('falls back to ISIN + amount + date when the id is not recorded', async () => {
		answer([], [fallbackRow()]);
		const result = await matchDistribution(DETAILS, CONFIG);
		expect(result.status).toBe('fallback');
		if (result.status === 'fallback') expect(result.match.xact.id).toBe(7);
	});

	it('queries the configured cash account in the fallback', async () => {
		answer([], []);
		await matchDistribution(DETAILS, CONFIG);
		const fallbackBql = mocks.query.mock.calls.map((c) => c[0]).find((b) => !isExactQuery(b))!;
		expect(fallbackBql).toContain("account = 'Assets:Investments:Scalable:Cash-EUR'");
	});

	it('reports none when the fallback amount differs', async () => {
		answer([], [fallbackRow({ amount: 4.83 })]);
		expect((await matchDistribution(DETAILS, CONFIG)).status).toBe('none');
	});

	it('reports none when the fallback ISIN differs', async () => {
		answer([], [fallbackRow({ isin: 'IE00BGC8W009' })]);
		expect((await matchDistribution(DETAILS, CONFIG)).status).toBe('none');
	});

	it('reports none when nothing is recorded', async () => {
		answer([], []);
		expect((await matchDistribution(DETAILS, CONFIG)).status).toBe('none');
	});

	it('skips the fallback when the record has no ISIN', async () => {
		const d = structuredClone(DETAILS);
		delete d.transaction!.security;
		answer([exactRow(1, 'nope')], [fallbackRow()]);
		// Exact misses; without an ISIN there is no fallback, so nothing is found
		// even though a fallback-shaped row exists.
		expect((await matchDistribution(d, CONFIG)).status).toBe('none');
		expect(mocks.query.mock.calls.filter((c) => !isExactQuery(c[0]))).toHaveLength(0);
	});

	it('fallback skips a candidate stamped with a different Scalable id', async () => {
		answer([], [fallbackRow({ id: 6, scalableId: 'CASH_OTHER' }), fallbackRow({ id: 7 })]);
		const result = await matchDistribution(DETAILS, CONFIG);
		expect(result.status).toBe('fallback');
		if (result.status === 'fallback') expect(result.match.xact.id).toBe(7);
	});

	it('fallback skips ids another row already claimed', async () => {
		answer([], [fallbackRow({ id: 7 })]);
		const result = await matchDistribution(DETAILS, CONFIG, { excludeIds: new Set([7]) });
		expect(result.status).toBe('none');
	});

	it('reports none for a record without a transaction', async () => {
		expect((await matchDistribution({}, CONFIG)).status).toBe('none');
		expect(mocks.query).not.toHaveBeenCalled();
	});
});
