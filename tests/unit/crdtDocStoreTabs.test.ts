/*
    Tabs of one device each hold a document of their own: changes and resets made in one reach the
    others through a BroadcastChannel, and are written to IndexedDB once.
*/
import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/utils/notifier', () => ({ default: { warning: vi.fn() } }));
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));

import { CrdtXactStore } from '#lib/storage/crdtXactStore';

let counter = 0;
const names = () => `test-tabs-${++counter}`;
const newTab = (name: string) => new CrdtXactStore(name, async () => 'A');

const xact = (payee: string) => `2025-01-01 * "${payee}" "Food"
  Expenses:Groceries   10.00 EUR
  Assets:Bank:Checking
`;

const payees = async (s: CrdtXactStore) => (await s.list()).map((x) => x.xact.payee).sort();

/** Waits for the store's pending writes (protected in the store). */
const flush = (s: CrdtXactStore) => (s as unknown as { flush(): Promise<void> }).flush();

/** How many updates the database holds. */
function storedUpdates(name: string): Promise<number> {
	return new Promise((resolve, reject) => {
		const open = indexedDB.open(name);
		open.onerror = () => reject(open.error);
		open.onsuccess = () => {
			const db = open.result;
			const req = db.transaction('updates', 'readonly').objectStore('updates').count();
			req.onsuccess = () => {
				db.close();
				resolve(req.result);
			};
			req.onerror = () => reject(req.error);
		};
	});
}

describe('another tab', () => {
	it('shows a record added here', async () => {
		const name = names();
		const a = newTab(name);
		const b = newTab(name);
		await a.initialize();
		await b.initialize();

		await a.append(xact('Shop'));

		await vi.waitFor(async () => expect(await payees(b)).toEqual(['Shop']));
		a.close();
		b.close();
	});

	it('writes a relayed change to the database once', async () => {
		const name = names();
		const a = newTab(name);
		const b = newTab(name);
		await a.initialize();
		await b.initialize();
		const before = await storedUpdates(name);

		await a.append(xact('Shop'));
		await vi.waitFor(async () => expect(await payees(b)).toEqual(['Shop']));
		await flush(a);
		await flush(b);

		// One write for one change, not one for each tab.
		expect(await storedUpdates(name)).toBe(before + 1);

		// A tab opened later gets the state from the database.
		const c = newTab(name);
		expect(await payees(c)).toEqual(['Shop']);
		for (const s of [a, b, c]) s.close();
	});

	it('still persists its own changes after relaying one', async () => {
		const name = names();
		const a = newTab(name);
		const b = newTab(name);
		await a.initialize();
		await b.initialize();
		const before = await storedUpdates(name);

		await a.append(xact('First'));
		await vi.waitFor(async () => expect(await payees(b)).toEqual(['First']));
		await b.append(xact('Second'));
		await vi.waitFor(async () => expect(await payees(a)).toEqual(['First', 'Second']));
		await flush(a);
		await flush(b);

		expect(await storedUpdates(name)).toBe(before + 2);
		const c = newTab(name);
		expect(await payees(c)).toEqual(['First', 'Second']);
		for (const s of [a, b, c]) s.close();
	});
	it('follows a reset made here', async () => {
		const name = names();
		const a = newTab(name);
		const b = newTab(name);
		await a.initialize();
		await b.initialize();
		await a.append(xact('Shop'));
		await vi.waitFor(async () => expect(await payees(b)).toEqual(['Shop']));
		for (const { id } of await a.list()) await a.remove(id);
		await vi.waitFor(async () => expect(await payees(b)).toEqual([]));

		const changed = vi.fn();
		const replaced = vi.fn();
		b.subscribe(changed);
		b.onReplaced(replaced);

		await a.reset();

		await vi.waitFor(() => expect(replaced).toHaveBeenCalledWith('tab'));
		expect(changed).toHaveBeenCalled();
		expect(await payees(b)).toEqual([]);
		expect((await b.exportState()).length).toBe((await a.exportState()).length);

		// The new generation works in both directions, and nothing old comes back.
		await b.append(xact('From B'));
		await vi.waitFor(async () => expect(await payees(a)).toEqual(['From B']));
		await flush(a);
		await flush(b);
		expect(await payees(newTab(name))).toEqual(['From B']);
		a.close();
		b.close();
	});

	it('follows a destroy made here, without bringing records back', async () => {
		const name = names();
		const a = newTab(name);
		const b = newTab(name);
		await a.initialize();
		await b.initialize();
		await a.append(xact('Shop'));
		await vi.waitFor(async () => expect(await payees(b)).toEqual(['Shop']));

		await a.destroy();

		await vi.waitFor(async () => expect(await payees(b)).toEqual([]));
		expect(await b.hasHistory()).toBe(false);
		expect(await payees(newTab(name))).toEqual([]);
		a.close();
		b.close();
	});

	it('shows a clear made here', async () => {
		const name = names();
		const a = newTab(name);
		const b = newTab(name);
		await a.initialize();
		await b.initialize();
		await a.append(xact('Shop'));
		await vi.waitFor(async () => expect(await payees(b)).toEqual(['Shop']));

		await a.clear();

		await vi.waitFor(async () => expect(await payees(b)).toEqual([]));
		a.close();
		b.close();
	});

	it('is not told anything after close()', async () => {
		const name = names();
		const a = newTab(name);
		const b = newTab(name);
		await a.initialize();
		await b.initialize();
		b.close();

		await a.append(xact('Shop'));
		await new Promise((r) => setTimeout(r, 50));

		expect(await payees(b)).toEqual([]);
		a.close();
	});
});
