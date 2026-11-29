/*
    Opening a source (doc/backup.md#the-browser): a saved file and a snapshot. Opening a remote
    channel's or a peer's current data needs a fully set up folder or peer connection and is
    exercised through the existing `historyCopies.test.ts`/`settingsSync.test.ts`-style suites
    instead; this file covers what `source.ts` itself adds on top of `backup/index.ts` and
    `history.ts`, which those do not.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/sync/ydocDevices', async (orig) => ({
	...(await orig<typeof import('#lib/sync/ydocDevices')>()),
	getDeviceId: vi.fn(async () => 'this-device')
}));

import { createBackup } from '#lib/services/backup';
import { saveSnapshotNow, setHistoryFiles } from '#lib/services/history/history';
import { openFileSource, openSnapshotSource } from '#lib/services/source';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';
import * as Y from 'yjs';

const scx = (payee: string) => ({
	nextDate: '2026-01-01',
	period: 'months',
	count: 1,
	endDate: null,
	transaction: { date: '2026-01-01', payee, postings: [], meta: {} }
});

let counter = 0;
let settingsStore: CrdtSettingsStore;
let scxStore: CrdtScxStore;

const payeesOf = (state: Uint8Array) => {
	const doc = new Y.Doc();
	Y.applyUpdate(doc, state);
	return [...doc.getMap<{ transaction?: { payee?: string } }>('scx').values()].map(
		(r) => r.transaction?.payee
	);
};

beforeEach(() => {
	counter++;
	settingsStore = new CrdtSettingsStore(`source-test-settings-${counter}`);
	setSettingsStore(settingsStore);
	setXactStore(new CrdtXactStore(`source-test-xacts-${counter}`, async () => 'this-device'));
	scxStore = new CrdtScxStore(`source-test-scx-${counter}`);
	setScxStore(scxStore);
});

describe('openFileSource', () => {
	it('carries the three sections as raw state, and the full data for This device/credentials', async () => {
		await scxStore.addMany([scx('Rent')]);
		const content = await createBackup({ sections: ['scx'] });

		const source = await openFileSource('my-backup.json.gz', content);

		expect(source.kind).toBe('file');
		expect(source.label).toBe('my-backup.json.gz');
		expect(source.states.scx && payeesOf(source.states.scx)).toEqual(['Rent']);
		expect(source.states.workingSet).toBeUndefined();
		expect(source.full?.version).toBeDefined();
	});

	it('an unsigned file has no origin to trust, and no scx list of its own (format 3)', async () => {
		const content = await createBackup({ sections: ['scx'] });
		const source = await openFileSource('x.json.gz', content);
		expect(source.origin).toEqual({ kind: 'unsigned' });
		expect(source.scxList).toBeUndefined();
	});
});

describe('openSnapshotSource', () => {
	it('opens this device’s own history snapshot as a source', async () => {
		setHistoryFiles(new MemoryRemoteStore());
		await scxStore.addMany([scx('Gym')]);
		const name = (await saveSnapshotNow(new Date('2026-01-01T00:00:00Z')))!;

		const source = await openSnapshotSource(name);

		expect(source.kind).toBe('snapshot');
		expect(source.states.scx && payeesOf(source.states.scx)).toEqual(['Gym']);
		// Unsigned in this test (the device ID is not a derived one): no date to show, so the
		// label falls back to the snapshot's own name.
		expect(source.label).toBe(name);
	});
});
