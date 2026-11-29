/*
    CrdtDocStore.writeRecords(): writing and removing records directly, as new local changes
    (doc/backup.md#partial-restore), not a merge. Against fake IndexedDB.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/utils/notifier', () => ({ default: { warning: vi.fn() } }));
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));

import { scheduleUpload } from '#lib/services/uploadQueue';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { Posting, ScheduledTransaction, Xact } from '#lib/data/model';
import { toRecord } from '#lib/storage/crdtScxRecord';

let counter = 0;
const newStore = () => new CrdtScxStore(`write-records-test-${++counter}`);

function scx(payee: string): ScheduledTransaction {
	const s = new ScheduledTransaction();
	s.nextDate = '2026-01-01';
	s.period = 'months';
	s.count = 1;
	const tx = new Xact();
	tx.date = '2026-01-01';
	tx.payee = payee;
	const p = new Posting();
	p.account = 'Expenses:Rent';
	p.amount = 100;
	p.currency = 'EUR';
	tx.postings = [p];
	s.transaction = tx;
	return s;
}

beforeEach(() => vi.mocked(scheduleUpload).mockClear());

describe('writeRecords', () => {
	it('writes the given records under their own IDs, and schedules an upload', async () => {
		const store = newStore();
		await store.initialize();

		await store.writeRecords(new Map([['r1', toRecord(scx('Rent'), 'r1')]]));

		expect((await store.list()).map((s) => s.transaction?.payee)).toEqual(['Rent']);
		expect(scheduleUpload).toHaveBeenCalled();
	});

	it('removes the given IDs', async () => {
		const store = newStore();
		await store.addMany([scx('Rent')]);
		const [id] = (await store.list()).map((s) => s.id);

		await store.writeRecords(new Map(), [id]);

		expect(await store.list()).toEqual([]);
	});

	it('upserts and deletes together, in one change', async () => {
		const store = newStore();
		await store.addMany([scx('Old')]);
		const [id] = (await store.list()).map((s) => s.id);

		await store.writeRecords(new Map([['new', toRecord(scx('New'), 'new')]]), [id]);

		expect((await store.list()).map((s) => s.transaction?.payee)).toEqual(['New']);
	});

	it('survives a flush: a store opened again sees the write', async () => {
		const dbName = `write-records-persist-${++counter}`;
		const store = new CrdtScxStore(dbName);
		await store.writeRecords(new Map([['r1', toRecord(scx('Rent'), 'r1')]]));

		const reopened = new CrdtScxStore(dbName);
		expect((await reopened.list()).map((s) => s.transaction?.payee)).toEqual(['Rent']);
	});
});
