/*
    Account Transactions load: a working-set xact must not show twice.

    Regression cover for the duplicate-row bug: the working set is folded into
    the full ledger (in-memory include), so every device xact also comes back
    from the BQL query. BQL returns NULL for an absent payee, and the ledger
    rows must be normalized to '' before mergeUnifiedRows matches them against
    the device rows — a raw null never matches, and the one xact rendered as
    both a device row and a ledger row.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock, getDirectivesMock, getAssertionFailuresMock, listMock } = vi.hoisted(() => ({
	queryMock: vi.fn(),
	getDirectivesMock: vi.fn(),
	getAssertionFailuresMock: vi.fn(),
	listMock: vi.fn()
}));

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));
vi.mock('#lib/services/ledgerWorkerClient', () => ({
	default: {
		ensureLoaded: vi.fn(),
		getAccountWithBalances: vi.fn(async () => undefined),
		query: queryMock,
		getDirectives: getDirectivesMock,
		getAssertionFailures: getAssertionFailuresMock
	}
}));
vi.mock('#lib/storage/xactStoreRegistry', () => ({
	getXactStore: vi.fn(async () => ({ list: listMock }))
}));
vi.mock('#lib/utils/notifier', () => ({
	default: { error: vi.fn(), warning: vi.fn(), success: vi.fn() }
}));

import { load } from '../../src/routes/accounts/account-xacts/[accountName]/+page';
import type { UnifiedXact } from '#lib/utils/unifiedXacts';
import { makeXact } from '../helpers/factories';

const ACCOUNT = 'Assets:Accounts-Receivable:Zijo';
const COLUMNS = ['id', 'flag', 'date', 'payee', 'narration', 'number', 'currency'];

type LoadData = Exclude<Awaited<ReturnType<typeof load>>, void>;

function loadPage(): Promise<LoadData> {
	return load({
		params: { accountName: ACCOUNT }
	} as unknown as Parameters<typeof load>[0]) as Promise<LoadData>;
}

beforeEach(() => {
	queryMock.mockReset();
	getDirectivesMock.mockReset().mockResolvedValue([]);
	getAssertionFailuresMock.mockReset().mockResolvedValue([]);
	listMock.mockReset();
});

describe('account transactions load', () => {
	it('merges a payee-less device xact with its ledger copy instead of showing it twice', async () => {
		// The device xact has only a narration, no payee.
		listMock.mockResolvedValue([
			{
				xact: makeXact({
					date: '2026-12-30',
					note: 'Write-off',
					postings: [{ account: ACCOUNT, amount: -100, currency: 'EUR' }]
				}),
				id: 'dev-1'
			}
		]);
		// Its ledger copy comes back with a NULL payee, as BQL returns it.
		queryMock.mockResolvedValue({
			columns: COLUMNS,
			rows: [[7, '*', '2026-12-30', null, 'Write-off', '-100', 'EUR']],
			errors: []
		});

		const data = await loadPage();

		expect(data.unifiedRows).toHaveLength(1);
		expect(data.unifiedRows[0]).toMatchObject({
			rledgerId: 7,
			isDevice: true,
			id: 'dev-1',
			date: '2026-12-30',
			payee: '',
			narration: 'Write-off',
			amount: -100,
			currency: 'EUR'
		});
	});

	it('keeps a ledger row that genuinely differs from the device xact', async () => {
		listMock.mockResolvedValue([
			{
				xact: makeXact({
					date: '2026-12-30',
					note: 'Write-off',
					postings: [{ account: ACCOUNT, amount: -100, currency: 'EUR' }]
				}),
				id: 'dev-1'
			}
		]);
		queryMock.mockResolvedValue({
			columns: COLUMNS,
			rows: [
				[7, '*', '2026-12-30', null, 'Write-off', '-100', 'EUR'],
				[8, '*', '2026-12-30', null, 'Write-off', '-50', 'EUR']
			],
			errors: []
		});

		const data = await loadPage();

		expect(data.unifiedRows).toHaveLength(2);
		expect(data.unifiedRows.filter((r: UnifiedXact) => r.isDevice)).toHaveLength(1);
	});
});
