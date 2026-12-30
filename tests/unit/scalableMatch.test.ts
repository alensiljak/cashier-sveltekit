/*
    Tests for the Scalable duplicate detection (match.ts). The recorded-ledger
    lookups (importers/existing.ts) are mocked; their own filtering is covered
    in existingMatch.test.ts. These tests cover matchDistribution's own logic:
    the exact-id lookup first, the fallback's arguments, and the none cases.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	findRecordedByMeta: vi.fn(),
	findRecordedDistribution: vi.fn()
}));

vi.mock('#lib/importers/existing', () => ({
	findRecordedByMeta: mocks.findRecordedByMeta,
	findRecordedDistribution: mocks.findRecordedDistribution
}));

import { Xact } from '#lib/data/model';
import type { RecordedMatch } from '#lib/importers/existing';
import { matchDistribution } from '#lib/importers/scalable/match';
import type { ScTransactionDetails } from '#lib/importers/scalable/api';
import type { ScalableConfig } from '#lib/importers/scalable/config';

/** A settled distribution record, as the MCP returns it. */
const DETAILS: ScTransactionDetails = {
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
			description: 'Vanguard',
			taxDetails: null,
			sddiDetails: null
		}
	}
};

const CONFIG: ScalableConfig = {
	cashAccount: 'Assets:Investments:Scalable:Cash-{currency}',
	distributionAccount: 'Income:Investments:Dividend:Scalable:{symbol}'
};

/** A recorded match carrying `id`, as the mocked lookups return it. */
function recorded(id: number, meta: Record<string, string> = {}): RecordedMatch {
	const xact = new Xact();
	xact.id = id;
	xact.date = '2026-12-29';
	return { xact, meta };
}

describe('matchDistribution', () => {
	beforeEach(() => {
		mocks.findRecordedByMeta.mockReset().mockResolvedValue([]);
		mocks.findRecordedDistribution.mockReset().mockResolvedValue([]);
	});

	it('finds an exact match by the stamped Scalable id', async () => {
		mocks.findRecordedByMeta.mockResolvedValue([recorded(1)]);
		const result = await matchDistribution(DETAILS, CONFIG);
		expect(result.status).toBe('exact');
		if (result.status === 'exact') expect(result.match.xact.id).toBe(1);
		// The exact hit short-circuits: no fallback lookup runs.
		expect(mocks.findRecordedDistribution).not.toHaveBeenCalled();
	});

	it('searches the exact id over a wide date net', async () => {
		await matchDistribution(DETAILS, CONFIG);
		expect(mocks.findRecordedByMeta).toHaveBeenCalledWith(
			'scalable-id',
			'CASH_P1_1159354_P1_2026-12-29',
			'2025-12-28',
			'2027-12-30'
		);
	});

	it('falls back to ISIN + amount + date when the id is not recorded', async () => {
		mocks.findRecordedDistribution.mockResolvedValue([recorded(7)]);
		const result = await matchDistribution(DETAILS, CONFIG);
		expect(result.status).toBe('fallback');
		if (result.status === 'fallback') expect(result.match.xact.id).toBe(7);
	});

	it('queries the configured cash account in the fallback', async () => {
		await matchDistribution(DETAILS, CONFIG);
		expect(mocks.findRecordedDistribution).toHaveBeenCalledWith(
			expect.objectContaining({ account: 'Assets:Investments:Scalable:Cash-EUR' })
		);
	});

	it("passes the record's ISIN, amount, currency and date to the fallback lookup", async () => {
		await matchDistribution(DETAILS, CONFIG);
		// The lookup filters on these exact values (amount/ISIN mismatches are
		// rejected there, covered in existingMatch.test.ts).
		expect(mocks.findRecordedDistribution).toHaveBeenCalledWith(
			expect.objectContaining({
				isin: 'IE00BZ163L38',
				amount: 5.08,
				currency: 'EUR',
				date: '2026-12-29'
			})
		);
	});

	it('reports none when nothing is recorded', async () => {
		expect((await matchDistribution(DETAILS, CONFIG)).status).toBe('none');
	});

	it('skips the fallback when the record has no ISIN', async () => {
		const d = structuredClone(DETAILS);
		delete d.transaction!.security;
		// Exact misses; without an ISIN there is no fallback, so nothing is found.
		expect((await matchDistribution(d, CONFIG)).status).toBe('none');
		expect(mocks.findRecordedDistribution).not.toHaveBeenCalled();
	});

	it('passes the stamped Scalable id to the fallback, which skips other ids', async () => {
		await matchDistribution(DETAILS, CONFIG);
		// Candidates stamped with a different Scalable id are skipped inside the
		// lookup (covered in existingMatch.test.ts); matchDistribution supplies
		// the key and id it filters on.
		expect(mocks.findRecordedDistribution).toHaveBeenCalledWith(
			expect.objectContaining({
				providerIdKey: 'scalable-id',
				providerId: 'CASH_P1_1159354_P1_2026-12-29'
			})
		);
	});

	it('passes ids another row already claimed to the fallback', async () => {
		await matchDistribution(DETAILS, CONFIG, { excludeIds: new Set([7]) });
		expect(mocks.findRecordedDistribution).toHaveBeenCalledWith(
			expect.objectContaining({ excludeIds: new Set([7]) })
		);
	});

	it('reports none for a record without a transaction', async () => {
		expect((await matchDistribution({}, CONFIG)).status).toBe('none');
		expect(mocks.findRecordedByMeta).not.toHaveBeenCalled();
		expect(mocks.findRecordedDistribution).not.toHaveBeenCalled();
	});

	it('fills {broker} in the cash account the fallback matches on', async () => {
		const config: ScalableConfig = {
			brokerName: 'Scalable',
			cashAccount: 'Assets:Investments:{broker}:Cash-{currency}'
		};
		await matchDistribution(DETAILS, config);
		expect(mocks.findRecordedDistribution).toHaveBeenCalledWith(
			expect.objectContaining({ account: 'Assets:Investments:Scalable:Cash-EUR' })
		);
	});

	it('uses the built-in default cash account when the config sets none', async () => {
		await matchDistribution(DETAILS, { portfolioId: 'P1' });
		expect(mocks.findRecordedDistribution).toHaveBeenCalledWith(
			expect.objectContaining({ account: 'Assets:Investments:Scalable:Cash-EUR' })
		);
	});

	it('consults the common cash default in the fallback lookup', async () => {
		await matchDistribution(
			DETAILS,
			{ portfolioId: 'P1', brokerName: 'Scalable' },
			{
				commonDefaults: { cash: 'Assets:Cash:{broker}:{currency}' }
			}
		);
		// The common default beats the built-in, so dedup looks where booking goes.
		expect(mocks.findRecordedDistribution).toHaveBeenCalledWith(
			expect.objectContaining({ account: 'Assets:Cash:Scalable:EUR' })
		);
	});

	it('never leaves {broker} literal: an unfillable template falls through to the built-in', async () => {
		await matchDistribution(DETAILS, {
			cashAccount: 'Assets:Investments:{broker}:Cash-{currency}'
		});
		expect(mocks.findRecordedDistribution).toHaveBeenCalledWith(
			expect.objectContaining({ account: 'Assets:Investments:Scalable:Cash-EUR' })
		);
	});
});
