/*
    user-flows "home overview" and "search and queries" data assertions (e2e:
    tests/e2e/user-flows.spec.ts), run against the real WASM engine over the
    demo book, loaded the way the ledger worker loads it (demoLedgerFiles:
    cashier-demo/* plus the device working set folded in via cashier.bean).

    Render-level assertions (canvas, card chrome) stay in the e2e smoke set
    (critical-journeys); these cover the data behind them.
*/
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/ledgerReload', async () =>
	(await import('../helpers/renderRoute')).ledgerReloadModule()
);
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));

import { ensureInitialized, queryMultiFile } from '#lib/services/rustledger';
import { demoLedgerFiles } from '../helpers/demoLedger';
import { seedDemoData, type SeededDemo } from '../helpers/seedDemo';
import { listScx } from '#lib/services/scxService';
import { XactAugmenter } from '#lib/utils/xactAugmenter';
import { bookXacts } from '#lib/utils/xactBooker';
import { formatCellValue } from '#lib/utils/queryValueFormatter';
import { bqlStringLiteralOrNeverMatch } from '#lib/utils/bql';
import { SettingKeys, settings } from '#lib/settings';
import type { CrdtXactStore } from '#lib/storage/crdtXactStore';

let seeded: SeededDemo;
let store: CrdtXactStore;
let files: Record<string, string>;
let entry: string;

function query(bql: string) {
	const result = queryMultiFile(files, entry, bql);
	expect(result.errors, bql).toEqual([]);
	return result;
}

/** The first day of the current month, as an ISO date (ExpensesCard's default range). */
function monthStart(): string {
	const now = new Date();
	return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}
function today(): string {
	return new Date().toISOString().slice(0, 10);
}

beforeAll(async () => {
	await ensureInitialized();
});

beforeEach(async () => {
	seeded = await seedDemoData();
	store = seeded.store;
	const workingSet = await store.toBeancount();
	({ files, entry } = demoLedgerFiles(workingSet));
});

describe('home overview data (demo book)', () => {
	it('favourite accounts show real non-zero EUR balances', async () => {
		const favourites = await settings.get<string[]>(SettingKeys.favouriteAccounts);
		expect(favourites).toEqual(['Assets:Bank:Checking', 'Liabilities:CreditCard']);

		// the FavouritesCard query
		const quoted = favourites!.map((a) => `"${a}"`).join(', ');
		const result = query(`SELECT account, sum(position) AS balance WHERE account IN (${quoted})`);
		const byAccount = new Map(
			(result.rows as unknown[][]).map((r) => [
				String(r[0]),
				r[1] as { positions: { units: { number: string; currency: string } }[] }
			])
		);
		for (const account of favourites!) {
			const balance = byAccount.get(account)!;
			expect(balance, account).toBeTruthy();
			const eur = balance.positions.find((p) => p.units.currency === 'EUR');
			expect(eur, `${account} has an EUR position`).toBeTruthy();
			expect(parseFloat(eur!.units.number)).not.toBe(0);
		}
	});

	it('the device journal card lists the seeded demo entries', async () => {
		const payees = (await store.list()).map((s) => s.xact.payee);
		expect(payees).toContain('Supermarket');
		expect(payees).toContain('Corner Cafe');
	});

	it('the upcoming scheduled card lists the demo schedules with amounts', async () => {
		const scxs = await listScx();
		const payees = scxs.map((s) => s.transaction?.payee);
		expect(payees).toEqual(expect.arrayContaining(['Landlord', 'Fitness Club', 'Savings Deposit']));

		// the ScheduledXactsCard amount computation
		await bookXacts(scxs.map((s) => s.transaction!));
		const landlord = scxs.find((s) => s.transaction?.payee === 'Landlord')!;
		const amount = XactAugmenter.calculateXactAmount(landlord.transaction!);
		expect(amount.quantity).toBe(-900);
		expect(amount.currency).toBe('EUR');
	});

	it('the expenses card query returns the current month’s expenses, Groceries included', async () => {
		// the ExpensesCard query for the current month
		const bql = `SELECT account, NUMBER(CONVERT(units(position), "EUR")) AS number WHERE account ~ "^Expenses" AND date >= ${monthStart()} AND date <= ${today()}`;
		const result = query(bql);
		const rows = result.rows as [string, number][];
		const groceries = rows.filter((r) => r[0] === 'Expenses:Groceries');
		expect(groceries.length, 'Expenses:Groceries rows for this month').toBeGreaterThan(0);
		// the demo seeds several Groceries entries at day offsets that can cross month
		// boundaries, so compare against the seeded in-month postings, not a constant
		const expected = (await store.list())
			.filter((s) => s.xact.date! >= monthStart() && s.xact.date! <= today())
			.flatMap((s) => s.xact.postings)
			.filter((p) => p.account === 'Expenses:Groceries')
			.reduce((sum, p) => sum + (p.amount ?? 0), 0);
		const actual = groceries.reduce((sum, r) => sum + Number(r[1]), 0);
		expect(actual).toBeCloseTo(expected, 2);
	});

	it('the forecast card has accounts selected (no empty-state)', async () => {
		const forecastAccounts = await settings.get<string[]>(SettingKeys.forecastAccounts);
		expect(forecastAccounts).toEqual(['Assets:Cash:Wallet']);
	});
});

describe('search and queries (demo book)', () => {
	it('the query page’s BQL returns expense rows rendered as readable text', () => {
		// the exact query from the e2e /reports/query flow
		const bql = "SELECT account, sum(position) WHERE account ~ '^Expenses' GROUP BY account";
		const result = query(bql);
		const accounts = (result.rows as unknown[][]).map((r) => String(r[0]));
		expect(accounts).toContain('Expenses:Groceries');
		expect(accounts).toContain('Expenses:Rent');

		// cells render via formatCellValue: readable "1,234.56 EUR" text, never raw JSON
		const cells = (result.rows as unknown[][]).map((row) => formatCellValue(row[1]));
		expect(cells.some((c) => /\d{1,3}(,\d{3})*\.\d\d EUR/.test(c))).toBe(true);
		for (const cell of cells) {
			expect(cell).not.toContain('"positions"');
			expect(cell).not.toContain('"units"');
		}
	});

	it('transaction search filters by payee (the /reports/tx-search two-step query)', () => {
		// step 1, as buildQuery() in tx-search constructs it for the term "Acme"
		const lit = bqlStringLiteralOrNeverMatch('Acme');
		const idResult = query(
			`SELECT id WHERE (payee ~ ${lit} OR narration ~ ${lit}) ORDER BY date DESC`
		);
		const ids = [...new Set((idResult.rows as unknown[][]).map((r) => Number(r[0])))];
		expect(ids.length).toBeGreaterThan(0);

		// step 2 fetches the full postings
		const idClause = ids.map((id) => `id = ${id}`).join(' OR ');
		const full = query(
			`SELECT id, date, flag, payee, narration, account, number, currency WHERE ${idClause} ORDER BY date DESC`
		);
		const payees = new Set((full.rows as unknown[][]).map((r) => r[full.columns.indexOf('payee')]));
		const narrations = new Set(
			(full.rows as unknown[][]).map((r) => r[full.columns.indexOf('narration')])
		);
		expect(payees).toContain('Acme Corp');
		expect(narrations).toContain('Monthly salary');
	});

	it('the payees page query lists Acme Corp', () => {
		const result = query(
			'SELECT DISTINCT COALESCE(payee, narration) as payee FROM transactions ORDER BY payee'
		);
		const payees = (result.rows as unknown[][]).map((r) => String(r[0]));
		expect(payees).toContain('Acme Corp');
	});
});
