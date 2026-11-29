/*
    user-flows "persistence" (e2e: tests/e2e/user-flows.spec.ts): a "reload"
    is a fresh store instance over the same IndexedDB, plus the demo book
    files still in OPFS — the e2e reloads the page, which re-opens all of them.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/ledgerReload', async () =>
	(await import('../helpers/renderRoute')).ledgerReloadModule()
);
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));

import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { USER_BOOK_FILENAME } from '#lib/constants';
import { settings } from '#lib/settings';
import { opfsRoot } from '../helpers/fakeOpfs';
import { seedDemoData, type SeededDemo } from '../helpers/seedDemo';

let seeded: SeededDemo;

beforeEach(async () => {
	seeded = await seedDemoData();
});

describe('persistence across a reload (fresh store instances, same IndexedDB)', () => {
	it('device transactions survive a reload', async () => {
		const note = `Persisted ${Date.now()}`;
		await seeded.store.append(
			`${new Date().toISOString().slice(0, 10)} * "Test" "${note}"\n  Expenses:Groceries   12.50 EUR\n  Assets:Bank:Checking\n`
		);

		// reload: a brand-new store over the same database
		const reloaded = new CrdtXactStore(seeded.xactDbName, async () => 'test-device');
		setXactStore(reloaded);
		const payees = (await reloaded.list()).map((s) => s.xact.payee);
		expect(payees).toContain('Supermarket');
		const notes = (await reloaded.list()).map((s) => s.xact.note);
		expect(notes).toContain(note);
	});

	it('the demo book and scheduled transactions survive a reload', async () => {
		// the demo book is still linked and present in OPFS
		expect(await settings.get<string>(USER_BOOK_FILENAME)).toBe('cashier-demo/book.bean');
		const demoDir = opfsRoot().children.get('cashier-demo');
		expect(demoDir?.kind).toBe('directory');
		if (demoDir?.kind === 'directory') {
			expect(demoDir.children.has('book.bean')).toBe(true);
			expect(demoDir.children.has('prices.bean')).toBe(true);
		}

		// scheduled transactions re-read from the same database
		const reloadedScx = new CrdtScxStore(seeded.scxDbName);
		setScxStore(reloadedScx);
		const payees = (await reloadedScx.list()).map((s) => s.transaction?.payee);
		expect(payees).toEqual(expect.arrayContaining(['Landlord', 'Fitness Club', 'Savings Deposit']));

		// and the device journal too
		const reloadedXacts = new CrdtXactStore(seeded.xactDbName, async () => 'test-device');
		const xactPayees = (await reloadedXacts.list()).map((s) => s.xact.payee);
		expect(xactPayees).toEqual(expect.arrayContaining(['Corner Cafe', 'Supermarket']));
	});
});
