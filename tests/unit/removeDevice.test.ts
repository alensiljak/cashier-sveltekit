/*
    Removing a device keeps sync complete (doc/backup.md, "Keeping sync complete"): its objects
    are deleted without merging them, and each remaining device uploads what the storage then
    lacks of what it holds.
    Runs through the registry and the saved progress in the device settings, as the app does.

    X is the removed device, A removes it, B and C remain, N is new.
*/
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ulid } from 'ulid';

vi.mock('#lib/utils/notifier', () => ({ default: { warning: vi.fn() } }));
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/services/syncOptions.svelte', () => ({ isSyncOptionEnabled: async () => false }));

import db from '#lib/data/db';
import { Revocation, TrustedPeer } from '#lib/data/model';
import { setAdoptConfirm } from '#lib/storage/crdtDocStore';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import {
	decodeSnapshot,
	deltaKey,
	encodeSnapshot,
	parseKey,
	snapshotKey
} from '#lib/sync/deltaSync';
import {
	destroyLocalStore,
	getDeltaSync,
	resetDeltaSyncRegistry
} from '#lib/sync/deltaSyncRegistry';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';

let counter = 0;
let remote: MemoryRemoteStore;
let bucket = 0;

const xact = (payee: string) => `2025-01-01 * "${payee}" "Food"
  Expenses:Groceries   10.00 EUR
  Assets:Bank:Checking
`;

interface Device {
	id: string;
	dbName: string;
	store: CrdtXactStore;
}

async function device(id: string, dbName = `test-remove-${++counter}`): Promise<Device> {
	const store = new CrdtXactStore(dbName, async () => id);
	await store.initialize();
	return { id, dbName, store };
}

/**
 * The devices share the device settings in a test, so each names the same bucket in its own way,
 * which keeps their saved progress apart. A is "this device".
 */
const syncOf = (d: Device) =>
	getDeltaSync({
		kind: 'xacts',
		deviceId: d.id,
		store: d.store,
		remote,
		remoteId: d.id === 'A' ? `bucket-${bucket}` : `bucket-${bucket}|${d.id}`
	});

const upload = async (d: Device) => (await syncOf(d)).upload();
const download = async (d: Device) => (await syncOf(d)).download();

/** Forgets what lives in memory only, and opens the device's store again. */
async function restart(d: Device): Promise<Device> {
	resetDeltaSyncRegistry();
	return device(d.id, d.dbName);
}

const payees = async (d: Device) => (await d.store.list()).map((x) => x.xact.payee).sort();

async function rename(d: Device, from: string, to: string) {
	const found = (await d.store.list()).find((x) => x.xact.payee === from)!;
	await d.store.update(found.id, xact(to));
}

const objectsOf = (id: string) =>
	[...remote.objects.keys()].filter((key) => {
		const parsed = parseKey('xacts', key);
		return !!parsed && parsed.type !== 'snapshot' && parsed.deviceId === id;
	});

const snapshotKeys = () =>
	[...remote.objects.keys()].filter((k) => parseKey('xacts', k)?.type === 'snapshot').sort();

/** What the current eviction does besides the bucket: trust is dropped and the removal is known. */
async function learnRemoval(id: string, sig = `sig-${id}`) {
	await db.peers.delete(id);
	await db.revocations.put(
		Object.assign(new Revocation(), {
			id,
			status: 'evicted',
			record: { v: 1, revoked: id, by: 'A', at: Date.now(), sig }
		})
	);
}

async function removeByA(a: Device, id: string) {
	const result = await (await syncOf(a)).removeDevice(id);
	await learnRemoval(id);
	return result;
}

/**
 * X uploads a record. B merges it, edits it, adds another and uploads. A has merged neither when
 * it removes X, so B's upload builds on changes that are gone from the bucket.
 */
async function dependsOnRemoved() {
	const a = await device('A');
	const b = await device('B');
	const x = await device('X');
	await x.store.append(xact('From X'));
	await upload(x);
	await download(b);
	await rename(b, 'From X', 'Edited by B');
	await b.store.append(xact('Later by B'));
	await upload(b);
	await removeByA(a, 'X');
	return { a, b, x };
}

const complete = ['Edited by B', 'Later by B'];

beforeEach(async () => {
	resetDeltaSyncRegistry();
	setAdoptConfirm(undefined);
	remote = new MemoryRemoteStore();
	bucket++;
	await db.deviceSettings.clear();
	await db.revocations.clear();
	await db.peers.clear();
	for (const id of ['A', 'B', 'C', 'X']) {
		const peer = new TrustedPeer();
		peer.id = id;
		await db.peers.put(peer);
	}
});

describe('removing a device', () => {
	it("deletes the device's objects without merging them, after publishing a snapshot", async () => {
		const a = await device('A');
		const x = await device('X');
		await a.store.append(xact('Mine'));
		await x.store.append(xact('Never merged'));
		await upload(x);

		const result = await (await syncOf(a)).removeDevice('X');

		expect(result.deleted).toBe(1);
		expect(objectsOf('X')).toEqual([]);
		expect(await payees(a)).toEqual(['Mine']);
		expect(snapshotKeys()).toHaveLength(1);
		const n = await device('N');
		await download(n);
		expect(await payees(n)).toEqual(['Mine']);
	});

	it('keeps what an earlier snapshot holds, also what this device had not read yet', async () => {
		const a = await device('A');
		const b = await device('B');
		await b.store.append(xact('Compacted'));
		await (await syncOf(b)).compact({});
		expect(objectsOf('B')).toEqual([]);

		await removeByA(a, 'X');

		const n = await device('N');
		await download(n);
		expect(await payees(n)).toEqual(['Compacted']);
	});

	it('removes nothing when the newest snapshot cannot be merged', async () => {
		const a = await device('A');
		const x = await device('X');
		await x.store.append(xact('From X'));
		await upload(x);
		await remote.put(snapshotKey('xacts', ulid()), new Uint8Array([1, 2]));
		const before = [...remote.objects.keys()];

		await expect((await syncOf(a)).removeDevice('X')).rejects.toThrow(/newest snapshot/);

		expect([...remote.objects.keys()]).toEqual(before);
	});

	it('refuses to remove this device', async () => {
		const a = await device('A');
		await expect((await syncOf(a)).removeDevice('A')).rejects.toThrow(/itself/);
	});

	it('names its snapshot after one made by a device whose clock is ahead', async () => {
		const a = await device('A');
		const b = await device('B');
		await b.store.append(xact('Old'));
		const ahead = ulid(Date.now() + 24 * 3600 * 1000);
		await remote.put(
			snapshotKey('xacts', ahead),
			encodeSnapshot({ coverage: {}, update: await b.store.exportState() })
		);
		await a.store.append(xact('Mine'));

		await removeByA(a, 'X');

		const newest = snapshotKeys().at(-1)!;
		expect(newest > snapshotKey('xacts', ahead)).toBe(true);
		const content = decodeSnapshot((await remote.get(newest))!);
		const n = await device('N');
		await n.store.importState(content.update);
		expect(await payees(n)).toEqual(['Mine', 'Old']);
	});
});

describe('what a removal would lose', () => {
	const unmerged = async (d: Device, ids = ['X']) => (await syncOf(d)).unmergedBy(ids);

	it('is each record of the device that is not merged here, and nothing is merged', async () => {
		const a = await device('A');
		const x = await device('X');
		await x.store.append(xact('One'));
		await upload(x);
		await x.store.append(xact('Two'));
		await rename(x, 'One', 'One, edited');
		await upload(x);
		const before = [...remote.objects.keys()];

		expect(await unmerged(a)).toHaveLength(2);

		expect(await payees(a)).toEqual([]);
		expect([...remote.objects.keys()]).toEqual(before);
	});

	it('is nothing once everything is merged', async () => {
		const a = await device('A');
		const x = await device('X');
		await x.store.append(xact('From X'));
		await upload(x);
		await download(a);

		expect(await unmerged(a)).toEqual([]);
	});

	it('leaves out what only other devices changed', async () => {
		const a = await device('A');
		const b = await device('B');
		const x = await device('X');
		await b.store.append(xact('From B'));
		await upload(b);
		await x.store.append(xact('From X'));
		await upload(x);

		expect(await unmerged(a)).toHaveLength(1);
	});

	it('counts a change that builds on one of another device not merged yet', async () => {
		const a = await device('A');
		const b = await device('B');
		const x = await device('X');
		await b.store.append(xact('From B'));
		await upload(b);
		await download(x);
		await rename(x, 'From B', 'Edited by X');
		await upload(x);

		expect(await unmerged(a)).toHaveLength(1);
	});

	it('cannot be told when a file of the device is missing', async () => {
		const a = await device('A');
		const x = await device('X');
		await x.store.append(xact('One'));
		await upload(x);
		await x.store.append(xact('Two'));
		await upload(x);
		await remote.delete(objectsOf('X').sort()[0]);

		await expect(unmerged(a)).rejects.toThrow('missing');
	});
});

describe('after a removal', () => {
	it('uploads what the storage lacks, once', async () => {
		const { b } = await dependsOnRemoved();
		const sync = await syncOf(b);
		expect(await sync.hasUpload()).toBe(true);
		expect((await sync.status()).upload).toBe(true);
		expect((await sync.review()).upload).toBe(true);

		const first = await sync.upload();

		expect(first.seq).toBe(2);
		expect(objectsOf('B')).toContain(deltaKey('xacts', 'B', 2, true));
		expect((await sync.upload()).seq).toBeNull();
		expect(await sync.hasUpload()).toBe(false);
		// The same device, removed again: the storage lacks nothing this time.
		await learnRemoval('X', 'sig-again');
		expect((await sync.upload()).seq).toBeNull();
		expect(await sync.hasUpload()).toBe(false);
	});

	it('uploads nothing when the snapshot of the removal has everything', async () => {
		const a = await device('A');
		const b = await device('B');
		const x = await device('X');
		await x.store.append(xact('From X'));
		await upload(x);
		await download(a);
		await download(b);
		await removeByA(a, 'X');

		await download(b);
		expect((await upload(b)).seq).toBeNull();
		expect((await upload(a)).seq).toBeNull();
		expect(objectsOf('B')).toEqual([]);
	});

	it('does so once also across a restart', async () => {
		const { b } = await dependsOnRemoved();
		await upload(b);

		const reopened = await restart(b);

		expect((await upload(reopened)).seq).toBeNull();
	});

	it('still owes it after a restart, and after an upload that failed', async () => {
		const { b } = await dependsOnRemoved();
		const reopened = await restart(b);
		const put = vi.spyOn(remote, 'put').mockRejectedValueOnce(new Error('Offline'));
		await expect(upload(reopened)).rejects.toThrow('Offline');
		put.mockRestore();

		expect((await upload(await restart(reopened))).seq).toBe(2);
	});

	it('does it for each remote', async () => {
		const { b } = await dependsOnRemoved();
		await upload(b);
		const other = new MemoryRemoteStore();
		const sync = await getDeltaSync({
			kind: 'xacts',
			deviceId: 'B',
			store: b.store,
			remote: other,
			remoteId: `other-${bucket}|B`
		});

		expect((await sync.upload()).seq).toBe(1);
	});

	it('does not upload for a removal of itself, nor from an empty store', async () => {
		const a = await device('A');
		const b = await device('B');
		await a.store.append(xact('Mine'));
		await upload(a);
		await learnRemoval('A');

		expect((await upload(a)).seq).toBeNull();
		expect((await upload(b)).seq).toBeNull();
		expect(await (await syncOf(b)).hasUpload()).toBe(false);
	});

	it('gives a new device everything a remaining device had merged', async () => {
		const { b } = await dependsOnRemoved();
		const n = await device('N');
		await download(n);
		// B's upload waits for the change of X it builds on.
		expect(await payees(n)).toEqual([]);

		await upload(b);
		await download(n);

		expect(await payees(n)).toEqual(complete);
		// And what B changes from here on.
		await b.store.append(xact('After the removal'));
		await upload(b);
		await download(n);
		expect(await payees(n)).toEqual(['After the removal', ...complete]);
	});

	it('ends complete for a new device that downloaded too early and restarted', async () => {
		// B's upload is in the snapshot, as A had read it, though it could not use it.
		const { b } = await dependsOnRemoved();
		let n = await device('N');
		expect((await download(n)).snapshot).toBe(true);
		n = await restart(n);
		expect(await payees(n)).toEqual([]);

		await upload(b);
		await download(n);

		expect(await payees(n)).toEqual(complete);
		expect(await payees(await restart(n))).toEqual(complete);
	});

	// B has not heard of the removal, but what it had read of X is gone.
	it('is repaired by a device that sees files gone before it learns of the removal', async () => {
		const a = await device('A');
		const b = await device('B');
		const x = await device('X');
		await x.store.append(xact('From X'));
		await upload(x);
		await download(b);
		await (await syncOf(a)).removeDevice('X');
		await rename(b, 'From X', 'Edited by B');
		await b.store.append(xact('Later by B'));
		expect((await upload(b)).seq).toBe(1);

		const n = await device('N');
		await download(n);

		expect(await payees(n)).toEqual(complete);
		expect(await payees(await restart(n))).toEqual(complete);
	});

	it('brings together what two remaining devices had merged', async () => {
		const a = await device('A');
		const b = await device('B');
		const c = await device('C');
		const x = await device('X');
		await x.store.append(xact('First'));
		await upload(x);
		await download(b);
		await x.store.append(xact('Second'));
		await upload(x);
		await download(c);
		await rename(b, 'First', 'First, edited by B');
		await upload(b);
		await rename(c, 'Second', 'Second, edited by C');
		await upload(c);
		await removeByA(a, 'X');

		await upload(b);
		await upload(c);

		const n = await device('N');
		expect((await download(n)).errors).toEqual([]);
		// B had only the first record from X, C had both.
		expect(await payees(n)).toEqual(['First, edited by B', 'Second, edited by C']);
	});

	it.each(['the one that uploaded', 'the one that removed'])(
		'survives compaction by %s',
		async (who) => {
			const { a, b } = await dependsOnRemoved();
			await upload(b);

			await (await syncOf(who === 'the one that uploaded' ? b : a)).compact({});

			const n = await device('N');
			await download(n);
			expect(await payees(n)).toEqual(complete);
		}
	);

	// Another device wrote a snapshot without having read the one of the removal, and it is newer.
	it('gets back what the removing device had merged when its snapshot is not the newest', async () => {
		const a = await device('A');
		const b = await device('B');
		const x = await device('X');
		await b.store.append(xact('From B'));
		await upload(b);
		await x.store.append(xact('From X'));
		await upload(x);
		await download(a);
		const withoutIt = await b.store.exportState();
		await removeByA(a, 'X');
		await remote.put(
			snapshotKey('xacts', ulid(Date.now() + 1000)),
			encodeSnapshot({ coverage: { B: 1 }, update: withoutIt })
		);

		await upload(a);

		const n = await device('N');
		await download(n);
		expect(await payees(n)).toEqual(['From B', 'From X']);
	});

	it('waits for a rebuild after destroy to finish, then uploads', async () => {
		const { a, b } = await dependsOnRemoved();
		await upload(b);
		await download(a);
		await upload(a);
		// A destroys before it learns of another removal, then compacts what it got back.
		await destroyLocalStore('xacts', a.store);
		await learnRemoval('C');
		const sync = await syncOf(a);
		expect((await sync.upload()).seq).toBeNull();

		expect((await sync.download()).errors).toEqual([]);
		expect(await sync.hasUpload()).toBe(true);
		await sync.upload();
		expect(await sync.hasUpload()).toBe(false);
		await sync.compact({});

		const n = await device('N');
		await download(n);
		expect(await payees(n)).toEqual(complete);
	});

	it('uploads what it got back when it was destroyed before it had uploaded', async () => {
		const { a, b } = await dependsOnRemoved();
		await upload(b);

		await destroyLocalStore('xacts', b.store);
		await download(b);
		await upload(b);
		await (await syncOf(a)).compact({});

		const n = await device('N');
		await download(n);
		expect(await payees(n)).toEqual(complete);
	});
});

/** The removed device is approved again: it is trusted, and its tombstone no longer counts. */
async function approveAgain(id: string) {
	const peer = new TrustedPeer();
	peer.id = id;
	await db.peers.put(peer);
	await db.revocations.update(id, { status: 'readmitted', readmittedAt: new Date().toISOString() });
}

/** A sync as Sync now does it. */
async function syncNow(d: Device) {
	const down = await download(d);
	await upload(d);
	return down;
}

describe('joining again', () => {
	/** X uploads two records and everyone has them. A removes X. */
	async function removedAfterSync() {
		const [a, b, x] = [await device('A'), await device('B'), await device('X')];
		await x.store.append(xact('One'));
		await upload(x);
		await x.store.append(xact('Two'));
		await upload(x);
		await syncNow(a);
		await syncNow(b);
		await removeByA(a, 'X');
		await syncNow(b);
		return { a, b, x };
	}

	it('numbers on, and everyone reads what is new', async () => {
		const { a, b, x } = await removedAfterSync();
		await rename(x, 'One', 'One, edited while away');
		await approveAgain('X');

		await syncNow(x);

		const n = await device('N');
		for (const d of [a, b, n]) {
			expect((await syncNow(d)).gaps).toEqual([]);
			expect(await payees(d)).toEqual(['One, edited while away', 'Two']);
			expect(await d.store.hasPending()).toBe(false);
		}
		expect(objectsOf('X')[0]).toContain('000003');
	});

	it('brings back what the removing device had not read', async () => {
		const [a, b, x] = [await device('A'), await device('B'), await device('X')];
		await x.store.append(xact('One'));
		await upload(x);
		await syncNow(a);
		await syncNow(b);
		await x.store.append(xact('Never read'));
		await upload(x);
		await removeByA(a, 'X');
		await syncNow(b);
		await approveAgain('X');

		await syncNow(x);

		for (const d of [a, b, await device('N')]) {
			await syncNow(d);
			expect(await payees(d)).toEqual(['Never read', 'One']);
		}
	});
});

describe('a missing file', () => {
	const gap = [{ deviceId: 'A', expected: 2, found: 3 }];

	/**
	 * A uploads two records, B reads them, then A deletes one and adds one. The file with the
	 * deletion is taken away before B reads further.
	 */
	async function lostDeletion() {
		const [a, b] = [await device('A'), await device('B')];
		await a.store.append(xact('Stays'));
		await a.store.append(xact('Deleted'));
		await upload(a);
		await download(b);
		const found = (await a.store.list()).find((r) => r.xact.payee === 'Deleted')!;
		await a.store.remove(found.id);
		await upload(a);
		await a.store.append(xact('Added'));
		await upload(a);
		const key = deltaKey('xacts', 'A', 2);
		const file = (await remote.get(key))!;
		await remote.delete(key);
		return { a, b, key, file };
	}

	it('is named, also when nothing waits for it', async () => {
		const { b } = await lostDeletion();

		const result = await download(b);

		expect(result.gaps).toEqual(gap);
		expect(result.waiting).toEqual([]);
		expect(await payees(b)).toEqual(['Added', 'Deleted', 'Stays']);
	});

	it('is read when it turns up', async () => {
		const { b, key, file } = await lostDeletion();
		await download(b);
		await remote.put(key, file);

		expect((await (await syncOf(b)).status()).download).toBe(true);
		expect((await download(b)).gaps).toEqual([]);
		expect(await payees(b)).toEqual(['Added', 'Stays']);
	});

	it('is made good by the next upload of its device', async () => {
		const { a, b } = await lostDeletion();
		await download(b);
		expect((await (await syncOf(a)).review()).upload).toBe(true);

		expect((await upload(a)).seq).toBe(4);

		expect((await download(b)).gaps).toEqual([]);
		expect(await payees(b)).toEqual(['Added', 'Stays']);
		// Once.
		expect((await upload(a)).seq).toBeNull();
	});

	it('does not keep compaction from going on, and stays readable', async () => {
		const { b, key, file } = await lostDeletion();
		await download(b);
		const result = await (await syncOf(b)).compact({});
		expect(result.skipped).toBeUndefined();
		const n = await device('N');
		await download(n);
		expect(await payees(n)).toEqual(['Added', 'Deleted', 'Stays']);
		// The snapshot says that it lacks the file, so those who took it read it too.
		await remote.put(key, file);

		await download(n);
		await download(b);

		expect(await payees(n)).toEqual(['Added', 'Stays']);
		expect(await payees(b)).toEqual(['Added', 'Stays']);
	});

	it('is not what compaction leaves behind: that asks for no upload', async () => {
		const [a, b] = [await device('A'), await device('B')];
		await a.store.append(xact('One'));
		await upload(a);
		await (await syncOf(b)).compact({});
		expect(objectsOf('A')).toEqual([]);

		expect((await syncNow(a)).gaps).toEqual([]);
		expect((await upload(b)).seq).toBeNull();
		expect(objectsOf('A')).toEqual([]);
		expect(objectsOf('B')).toEqual([]);
	});

	it('can be dismissed', async () => {
		const { b } = await lostDeletion();
		await download(b);

		await (await syncOf(b)).dismissMissing('A');

		expect((await download(b)).gaps).toEqual([]);
	});

	it('that was only late is still read after a restart', async () => {
		const a = await device('A');
		let b = await device('B');
		await a.store.append(xact('One'));
		await upload(a);
		await rename(a, 'One', 'One, edited');
		await upload(a);
		const key = deltaKey('xacts', 'A', 1);
		const file = (await remote.get(key))!;
		await remote.delete(key);
		expect((await download(b)).waiting).toEqual(['A']);
		// Yjs held the second in memory only.
		b = await restart(b);
		expect((await (await syncOf(b)).status()).download).toBe(true);
		await remote.put(key, file);

		const result = await download(b);

		expect(result.waiting).toEqual([]);
		expect(await payees(b)).toEqual(['One, edited']);
		expect(await payees(await restart(b))).toEqual(['One, edited']);
	});

	it('holds compaction back while something waits for it', async () => {
		const [a, b] = [await device('A'), await device('B')];
		await a.store.append(xact('One'));
		await upload(a);
		await rename(a, 'One', 'One, edited');
		await upload(a);
		await remote.delete(deltaKey('xacts', 'A', 1));

		expect((await (await syncOf(b)).compact({})).snapshot).toBeNull();
	});
});
