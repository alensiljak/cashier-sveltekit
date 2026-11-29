/*
    The history (doc/backup.md#history): when snapshots are made, what they hold, and which are
    removed. The stores are real, against fake IndexedDB; the history's folder is in memory.
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/sync/ydocDevices', async (orig) => ({
	...(await orig<typeof import('#lib/sync/ydocDevices')>()),
	getDeviceId: vi.fn(async () => 'this-device')
}));

import db from '#lib/data/db';
import { Setting } from '#lib/data/model';
import { decodeBackup, restoreBackup } from '#lib/services/backup';
import {
	checkHistory,
	listSnapshots,
	safetySnapshot,
	saveSnapshotNow,
	setHistoryFiles,
	setKeep
} from '#lib/services/history/history';
import { setHistoryOption } from '#lib/services/history/options';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setSafetyHook } from '#lib/storage/safetyHook';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { destroyLocalStore } from '#lib/sync/deltaSyncRegistry';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';

let counter = 0;
let files: MemoryRemoteStore;
let settingsStore: CrdtSettingsStore;
let scxStore: CrdtScxStore;
let xactStore: CrdtXactStore;

const scx = (payee: string) => ({
	nextDate: '2026-01-01',
	period: 'months',
	count: 1,
	endDate: null,
	transaction: { date: '2026-01-01', payee, postings: [], meta: {} }
});

const addScx = (n: number, from = 0) =>
	scxStore.addMany(Array.from({ length: n }, (_, i) => scx(`Payee ${from + i}`)));

const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(Date.UTC(2026, 0, 1) + days * DAY);
const reasons = async () => (await listSnapshots()).map((s) => s.reason);
const snapshotNames = async () => (await listSnapshots()).map((s) => s.name);

beforeEach(async () => {
	await db.deviceSettings.clear();
	counter++;
	files = new MemoryRemoteStore();
	setHistoryFiles(files);
	settingsStore = new CrdtSettingsStore(`history-test-settings-${counter}`);
	scxStore = new CrdtScxStore(`history-test-scx-${counter}`);
	xactStore = new CrdtXactStore(`history-test-xacts-${counter}`, async () => 'this-device');
	setSettingsStore(settingsStore);
	setScxStore(scxStore);
	setXactStore(xactStore);
	await settingsStore.initialize();
});

afterEach(() => {
	setSafetyHook(undefined);
	settingsStore.close();
});

describe('automatic snapshots', () => {
	it('are not made without data, and looking sets no store up', async () => {
		expect(await checkHistory(at(0))).toBeNull();
		expect(await checkHistory(at(100))).toBeNull();
		expect(await xactStore.isInitialized()).toBe(false);
		expect(await scxStore.isInitialized()).toBe(false);
	});

	it('are made after 30 changed records', async () => {
		await addScx(29);
		expect(await checkHistory(at(0))).toBeNull();
		await addScx(1, 29);
		expect(await checkHistory(at(0))).not.toBeNull();
		expect(await reasons()).toEqual(['changes']);
	});

	it('count added, edited and deleted records since the latest one', async () => {
		await setHistoryOption('changes', 3);
		const ids = await addScx(3);
		// The setting above is a changed record too.
		await saveSnapshotNow(at(0));

		await scxStore.save({ ...scx('Edited'), id: ids[0] });
		await scxStore.remove(ids[1]);
		expect(await checkHistory(at(1))).toBeNull();
		await addScx(1, 10);
		expect(await checkHistory(at(1))).not.toBeNull();
	});

	it('count a record that was edited twice once, and one changed back not at all', async () => {
		await setHistoryOption('changes', 2);
		const [id] = await addScx(1);
		await saveSnapshotNow(at(0));

		await scxStore.save({ ...scx('Once'), id });
		await scxStore.save({ ...scx('Twice'), id });
		expect(await checkHistory(at(1))).toBeNull();
		await scxStore.save({ ...scx('Payee 0'), id });
		expect(await checkHistory(at(100))).toBeNull();
	});

	it('are made after any change once the latest is 7 days old', async () => {
		await addScx(1);
		await saveSnapshotNow(at(0));
		expect(await checkHistory(at(30))).toBeNull();

		await addScx(1, 1);
		expect(await checkHistory(at(6.9))).toBeNull();
		expect(await checkHistory(at(7))).not.toBeNull();
		expect((await reasons())[0]).toBe('age');
	});

	it('count the days from the first data when there is no snapshot yet', async () => {
		await addScx(1);
		expect(await checkHistory(at(0))).toBeNull();
		expect(await checkHistory(at(6))).toBeNull();
		expect(await checkHistory(at(7))).not.toBeNull();
	});

	it('can be turned off', async () => {
		await setHistoryOption('automatic', false);
		await addScx(50);
		expect(await checkHistory(at(100))).toBeNull();
	});
});

describe('a snapshot', () => {
	it('holds the three stores, says what it holds, and is a file that can be restored', async () => {
		await settingsStore.put([new Setting('currency', '"EUR"')]);
		await addScx(2);
		await xactStore.initialize();
		await db.deviceSettings.put(new Setting('peerName', '"Phone"'));
		await db.deviceSettings.put(new Setting('speech.mistral.api-key', '"secret-key"'));
		const name = (await saveSnapshotNow(at(0)))!;

		const [snapshot] = await listSnapshots();
		expect(snapshot).toMatchObject({
			name,
			reason: 'manual',
			device: 'this-device',
			createdAt: at(0).toISOString(),
			counts: { settings: 1, workingSet: 0, scx: 2 },
			own: true,
			keep: true
		});

		const { content, encrypted } = await decodeBackup(
			(await files.get(name)) as Uint8Array<ArrayBuffer>
		);
		expect(encrypted).toBe(false);
		expect(content).not.toContain('secret-key');
		const file = JSON.parse(content);
		expect(file.device).toBeUndefined();
		expect(file.peers).toBeUndefined();
		expect(file.credentials).toBeUndefined();

		await scxStore.clear();
		const result = await restoreBackup(content);
		expect(result.restored).toContain('scx');
	});

	it('is saved by hand only when there is data, also if nothing changed', async () => {
		expect(await saveSnapshotNow(at(0))).toBeNull();
		await addScx(1);
		await saveSnapshotNow(at(1));
		// In the same millisecond: both are saved.
		await saveSnapshotNow(at(1));
		expect(await snapshotNames()).toHaveLength(2);
	});

	it('that was not saved completely is reported', async () => {
		await addScx(1);
		vi.spyOn(files, 'put').mockResolvedValue(true);
		await expect(saveSnapshotNow(at(0))).rejects.toThrow();
	});
});

describe('safety snapshots', () => {
	const hook = () => setSafetyHook(async (operation) => void (await safetySnapshot(operation)));

	it('are made before Delete All, a destroy and a restore', async () => {
		hook();
		await addScx(2);
		await scxStore.clear();
		expect(await reasons()).toEqual(['delete-all']);
		expect((await listSnapshots())[0].counts.scx).toBe(2);

		await addScx(1, 5);
		await destroyLocalStore('scx', scxStore);
		expect((await reasons())[0]).toBe('destroy');

		await addScx(1, 6);
		const { content } = await decodeBackup(
			(await files.get((await snapshotNames())[0])) as Uint8Array<ArrayBuffer>
		);
		await restoreBackup(content);
		expect((await reasons())[0]).toBe('restore');
	});

	it('are made before a reset', async () => {
		hook();
		await settingsStore.put([new Setting('currency', '"EUR"')]);
		await scxStore.initialize();
		await scxStore.reset();
		expect(await reasons()).toEqual(['reset']);
	});

	it('are left out when the latest snapshot holds the same, or there is nothing', async () => {
		expect(await safetySnapshot('destroy', at(0))).toBeNull();
		await addScx(1);
		await saveSnapshotNow(at(0));
		expect(await safetySnapshot('destroy', at(1))).toBeNull();
	});

	it('stop the operation when they cannot be saved, unless turned off', async () => {
		hook();
		await addScx(2);
		vi.spyOn(files, 'put').mockRejectedValue(new Error('no space'));

		await expect(scxStore.clear()).rejects.toThrow('nothing was changed');
		await expect(destroyLocalStore('scx', scxStore)).rejects.toThrow('no space');
		expect(await scxStore.count()).toBe(2);
		// The destroy was not marked, so the saved sync progress stays.
		expect(await db.deviceSettings.get('delta-sync-epoch:scx')).toBeUndefined();

		await setHistoryOption('safety', false);
		await scxStore.clear();
		expect(await scxStore.count()).toBe(0);
	});

	it('stay when the store they came before is destroyed', async () => {
		hook();
		await addScx(2);
		await saveSnapshotNow(at(0));
		await destroyLocalStore('scx', scxStore);
		expect(await snapshotNames()).toHaveLength(1);
	});
});

describe('removal and Keep', () => {
	const saveMany = async (n: number, from = 0) => {
		for (let i = 0; i < n; i++) await saveSnapshotNow(at(from + i));
	};
	/** Saves a snapshot that Keep is off for, as it is for the automatic ones. */
	const saveUnkept = async (day: number) => {
		const name = (await saveSnapshotNow(at(day)))!;
		await setKeep(name, false);
		return name;
	};

	it('keeps those saved by hand, until Keep is turned off', async () => {
		await setHistoryOption('limit', 2);
		await addScx(1);
		await saveMany(4);
		expect(await snapshotNames()).toHaveLength(4);
	});

	it('keeps the newest of the others, up to the limit', async () => {
		await setHistoryOption('limit', 2);
		await setHistoryOption('changes', 1);
		const made: string[] = [];
		for (let i = 0; i < 4; i++) {
			await addScx(1, i);
			made.push((await checkHistory(at(i)))!);
		}
		expect(await snapshotNames()).toEqual([made[3], made[2]]);
	});

	it('does not count the kept ones, and remembers Keep', async () => {
		await setHistoryOption('limit', 1);
		await addScx(1);
		const first = await saveUnkept(0);
		await setKeep(first, true);
		await saveUnkept(1);
		await saveSnapshotNow(at(2));
		const list = await listSnapshots();
		expect(list.map((s) => s.name)).toContain(first);
		expect(list.find((s) => s.name === first)!.keep).toBe(true);
	});

	it('never removes another device’s snapshots', async () => {
		await setHistoryOption('limit', 1);
		await setHistoryOption('changes', 1);
		await addScx(1);
		const mine = (await checkHistory(at(0)))!;
		const other = mine.replace('this-device', 'other-device').replace('2026', '2025');
		const { content } = await decodeBackup((await files.get(mine)) as Uint8Array<ArrayBuffer>);
		const file = JSON.parse(content);
		file.snapshot.device = 'other-device';
		const { compressBackup } = await import('#lib/services/backup');
		await files.put(other, await compressBackup(JSON.stringify(file)));

		await addScx(1, 1);
		await checkHistory(at(1));
		const list = await listSnapshots();
		expect(list.map((s) => s.name)).toContain(other);
		expect(list.filter((s) => s.own)).toHaveLength(1);
	});

	it('removes nothing while the list of kept ones is damaged', async () => {
		await setHistoryOption('limit', 1);
		await setHistoryOption('changes', 1);
		await addScx(1);
		await checkHistory(at(0));
		await files.put('keep.json', new TextEncoder().encode('not JSON'));
		await addScx(1, 1);
		await checkHistory(at(1));
		expect(await snapshotNames()).toHaveLength(2);
	});
});
