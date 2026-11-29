/*
    reconcile.spec.ts (e2e) as a Vitest integration test over the real WASM
    engine: the demo book has no balance assertions for Checking ("Never
    reconciled"), the book-balance BQL drives the reconcile page's
    agree/disagree decision, saving the matching statement balance writes a
    `balance` assertion into the working set, and a ledger rebuilt with that
    working set then reports "Last reconciled on <date>". The ticked-postings
    draft persists in localStorage across leaving the page.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/ledgerReload', async () =>
	(await import('../helpers/renderRoute')).ledgerReloadModule()
);
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));

import { beforeAll } from 'vitest';
import { createLedger, ensureInitialized, queryMultiFile } from '#lib/services/rustledger';
import { demoLedgerFiles } from '../helpers/demoLedger';
import { seedDemoData, type SeededDemo } from '../helpers/seedDemo';
import { saveBalanceAssertion } from '#lib/reconciliation/saveAssertion';
import {
	assertionDateFor,
	isReconciled,
	lastAssertionDate,
	reconciliationDifference
} from '#lib/reconciliation/reconciliation';
import { loadDraft, postingKeys, restoreTicks, saveDraft } from '#lib/reconciliation/draft';

const ACCOUNT = 'Assets:Bank:Checking';

let seeded: SeededDemo;
let files: Record<string, string>;
let entry: string;

function today(): string {
	return new Date().toISOString().slice(0, 10);
}

/** Directives of the full ledger (demo book + working set), like the worker's getDirectives. */
function directives(): unknown[] {
	const ledger = createLedger(files, entry);
	try {
		return ledger.getDirectives() as unknown[];
	} finally {
		ledger.free();
	}
}

/** The reconcile page's book-balance query (loadBookBalance's BQL). */
function bookBalance(asOf: string): number {
	const bql = `SELECT sum(number) AS balance WHERE account = '${ACCOUNT}' AND currency = 'EUR' AND date <= ${asOf}`;
	const result = queryMultiFile(files, entry, bql);
	expect(result.errors, bql).toEqual([]);
	const value = (result.rows as unknown[][])[0]?.[0];
	return value == null || value === '' ? 0 : parseFloat(String(value));
}

beforeAll(async () => {
	await ensureInitialized();
});

beforeEach(async () => {
	seeded = await seedDemoData();
	const workingSet = await seeded.store.toBeancount();
	({ files, entry } = demoLedgerFiles(workingSet));
	localStorage.clear();
});

describe('reconciliation flow (demo book)', () => {
	it('the demo book starts never reconciled', () => {
		expect(lastAssertionDate(directives(), ACCOUNT)).toBeUndefined();
	});

	it('a wrong statement balance disagrees (no save), the book balance agrees and saves an assertion', async () => {
		const asOf = today();
		const book = bookBalance(asOf);
		expect(book).not.toBe(0);

		// the reconcile page's decision logic
		expect(isReconciled(book, book + 10)).toBe(false);
		expect(reconciliationDifference(book, book + 10)).not.toBe(0);
		expect(isReconciled(book, book)).toBe(true);
		expect(reconciliationDifference(book, book)).toBe(0);

		// saving the matching statement balance (the page's onSave)
		const assertionDate = assertionDateFor(asOf);
		await saveBalanceAssertion({
			account: ACCOUNT,
			date: assertionDate,
			amount: book,
			currency: 'EUR'
		});

		// the assertion landed in the working set as a balance directive
		const workingSet = await seeded.store.toBeancount();
		expect(workingSet).toContain('balance');

		// a reloaded ledger now reports the account as reconciled on that date
		({ files, entry } = demoLedgerFiles(workingSet));
		expect(lastAssertionDate(directives(), ACCOUNT)).toBe(assertionDate);
	});

	it('ticked transactions survive leaving the page (localStorage draft)', async () => {
		const asOf = today();
		// the reconcile page's posting list (loadAccountPostings' BQL)
		const bql = `SELECT id, date, payee, narration, flag, number WHERE account = '${ACCOUNT}' AND currency = 'EUR' AND date <= ${asOf} ORDER BY date`;
		const result = queryMultiFile(files, entry, bql);
		expect(result.errors, bql).toEqual([]);
		const idx = (name: string) => result.columns.indexOf(name);
		const postings = (result.rows as unknown[][]).map((row) => ({
			date: String(row[idx('date')]),
			payee: (row[idx('payee')] as string | null) ?? '',
			narration: (row[idx('narration')] as string | null) ?? '',
			amount: parseFloat(String(row[idx('number')]))
		}));
		expect(postings.length).toBeGreaterThan(0);

		// tick the first posting and save the draft
		const keys = postingKeys(postings);
		saveDraft({
			account: ACCOUNT,
			statementDate: asOf,
			statementBalance: String(bookBalance(asOf)),
			currency: 'EUR',
			tickedKeys: [keys[0]]
		});

		// leave the page and come back: the draft is reloaded and ticks restored
		const draft = loadDraft(ACCOUNT);
		expect(draft).toBeTruthy();
		const ticked = restoreTicks(keys, draft!.tickedKeys);
		expect(ticked[0]).toBe(true);
		expect(ticked.slice(1)).toEqual(keys.slice(1).map(() => false));
		expect(ticked.filter(Boolean)).toHaveLength(1); // "(1/N ticked)"
	});
});
