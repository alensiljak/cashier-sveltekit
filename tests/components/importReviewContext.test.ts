/*
	ImportReview passes the book context to the importer: the extract ctx carries
	openPositions, commonDefaults and accountNames (task 9.1), and the same ctx
	reaches importer.account and dedup.isRelevant (task 9.18), so booking, account
	lookup and duplicate relevance all resolve through the same layers.
*/
import { cleanup, render, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	loadIsinSymbols: vi.fn(),
	loadSymbolIsins: vi.fn(),
	loadDistributionKinds: vi.fn(),
	loadOpenPositions: vi.fn(),
	loadOpenAccountNames: vi.fn(),
	loadExistingXacts: vi.fn(),
	loadExistingBankXacts: vi.fn(),
	loadFullXact: vi.fn(),
	loadCommonDefaults: vi.fn(),
	loadPendingImport: vi.fn(),
	saveSelection: vi.fn(),
	saveView: vi.fn(),
	clearPendingImport: vi.fn(),
	getXactStore: vi.fn(),
	warning: vi.fn(),
	goto: vi.fn()
}));

vi.mock('#lib/importers/existing', () => ({
	loadIsinSymbols: mocks.loadIsinSymbols,
	loadSymbolIsins: mocks.loadSymbolIsins,
	loadDistributionKinds: mocks.loadDistributionKinds,
	loadOpenPositions: mocks.loadOpenPositions,
	loadOpenAccountNames: mocks.loadOpenAccountNames,
	loadExistingXacts: mocks.loadExistingXacts,
	loadExistingBankXacts: mocks.loadExistingBankXacts,
	loadFullXact: mocks.loadFullXact
}));
vi.mock('#lib/accountResolution/defaults', () => ({
	loadCommonDefaults: mocks.loadCommonDefaults
}));
vi.mock('#lib/importers/pendingImport', () => ({
	loadPendingImport: mocks.loadPendingImport,
	saveSelection: mocks.saveSelection,
	saveView: mocks.saveView,
	clearPendingImport: mocks.clearPendingImport
}));
vi.mock('#lib/storage/xactStoreRegistry', () => ({
	getXactStore: mocks.getXactStore
}));
vi.mock('#lib/utils/notifier', () => ({
	default: { warning: mocks.warning, success: vi.fn(), info: vi.fn() }
}));
vi.mock('$app/navigation', () => ({ goto: mocks.goto }));

import { Posting, Xact } from '#lib/data/model';
import ImportReview from '#lib/importers/ImportReview.svelte';
import type { Importer, ImportContext } from '#lib/importers/types';

function xact(date: string, account: string): Xact {
	const x = new Xact();
	x.date = date;
	const p = new Posting();
	p.account = account;
	p.amount = 1;
	p.currency = 'EUR';
	x.postings = [p];
	return x;
}

afterEach(cleanup);

describe('ImportReview context inputs', () => {
	it('passes openPositions, commonDefaults and accountNames to extract, account and isRelevant', async () => {
		const positions = new Map([['VGEB', ['Assets:Investments:IB:VGEB']]]);
		const commonDefaults = { cash: 'Assets:Cash:{broker}:{currency}' };
		mocks.loadIsinSymbols.mockResolvedValue({});
		mocks.loadSymbolIsins.mockResolvedValue([['VGEB', 'IE00BH04GL39']]);
		mocks.loadDistributionKinds.mockResolvedValue({});
		mocks.loadOpenPositions.mockResolvedValue(positions);
		mocks.loadOpenAccountNames.mockResolvedValue(new Set(['Assets:Cash:IB:EUR']));
		mocks.loadCommonDefaults.mockResolvedValue(commonDefaults);
		mocks.loadPendingImport.mockReturnValue(null);
		const recorded = xact('2026-01-14', 'Assets:Cash:IB:EUR');
		mocks.loadExistingXacts.mockResolvedValue([recorded]);

		const candidate = xact('2026-01-15', 'Assets:Cash:IB:EUR');
		const extract = vi.fn((_text: string, _config: unknown, _ctx?: ImportContext) => [
			{ xact: candidate, details: [] as [string, string][], matchText: [] as string[] }
		]);
		const account = vi.fn((_config: unknown, _ctx?: ImportContext): string => 'Assets:Cash:IB:EUR');
		const isRelevant = vi.fn(
			(_config: unknown, _xact: Xact, _ctx?: ImportContext): boolean => true
		);
		const importer: Importer<Record<string, never>> = {
			id: 'fake',
			name: 'Fake',
			defaultConfig: {},
			account,
			identify: () => true,
			extract,
			dedup: {
				isRelevant,
				match: (candidates: Xact[]) => ({
					results: candidates.map((c) => ({ xact: c })),
					unmatchedExisting: []
				})
			}
		};

		render(ImportReview, {
			importer,
			config: {},
			fileName: 'fake.csv',
			text: 'fake',
			oncancel: vi.fn()
		});

		await waitFor(() => expect(extract).toHaveBeenCalled());
		const ctx = extract.mock.calls[0][2] as ImportContext;
		expect(ctx.openPositions).toBe(positions);
		expect(ctx.commonDefaults).toBe(commonDefaults);
		expect(ctx.accountNames).toEqual(['Assets:Cash:IB:EUR']);

		// The same ctx reaches the account lookup and the dedup relevance check.
		await waitFor(() => expect(account).toHaveBeenCalled());
		expect(account.mock.calls[0][1]).toBe(ctx);
		await waitFor(() => expect(isRelevant).toHaveBeenCalled());
		expect(isRelevant.mock.calls[0][0]).toEqual({});
		expect(isRelevant.mock.calls[0][1]).toBe(recorded);
		expect(isRelevant.mock.calls[0][2]).toBe(ctx);
	});
});
