/*
    The WebDAV folder as a delta-sync store: the protocol's key is the object's real, nested path
    (the same layout the S3 bucket uses), and two devices can sync through it.
*/
import { describe, expect, it, vi } from 'vitest';

vi.mock('#lib/utils/notifier', () => ({ default: { warning: vi.fn() } }));
vi.mock('#lib/services/webdavAutoBackupService', () => ({ scheduleBackup: vi.fn() }));

import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { DeltaSync, deltaKey, type DeltaState } from '#lib/sync/deltaSync';
import { WebDavRemoteStore } from '#lib/services/webdavRemoteStore';
import { FakeWebDavServer } from '../helpers/fakeWebDav';
import type { WebDavClient } from '#lib/utils/webdav';

const asClient = (c: FakeWebDavServer) => c as unknown as WebDavClient;

describe('WebDavRemoteStore', () => {
	it('lists only the objects under a prefix, recursing into directories, with size and time', async () => {
		const dav = new FakeWebDavServer();
		const store = new WebDavRemoteStore(asClient(dav));
		await store.put('crdt/xacts/dev1.000001.upd', new Uint8Array([1, 2, 3]));
		await store.put('crdt/scx/dev1.000001.upd', new Uint8Array([1]));

		const infos = await store.list('crdt/xacts/');
		expect(infos.map((i) => [i.key, i.size])).toEqual([['crdt/xacts/dev1.000001.upd', 3]]);
		expect(infos[0].lastModified).toBeInstanceOf(Date);

		const all = await store.list('crdt/');
		expect(all.map((i) => i.key).sort()).toEqual([
			'crdt/scx/dev1.000001.upd',
			'crdt/xacts/dev1.000001.upd'
		]);
	});

	it('lists by a filename prefix within one directory', async () => {
		const dav = new FakeWebDavServer();
		const store = new WebDavRemoteStore(asClient(dav));
		await store.put('crdt/xacts/A.000001.upd', new Uint8Array([1]));
		await store.put('crdt/xacts/B.000001.upd', new Uint8Array([2]));

		expect((await store.list('crdt/xacts/A.')).map((i) => i.key)).toEqual([
			'crdt/xacts/A.000001.upd'
		]);
	});

	it('lists as empty a directory nobody has written to yet', async () => {
		const store = new WebDavRemoteStore(asClient(new FakeWebDavServer()));
		expect(await store.list('crdt/xacts/')).toEqual([]);
		expect(await store.list('devices/')).toEqual([]);
	});

	it('creates parent directories as needed, once each', async () => {
		const dav = new FakeWebDavServer();
		const store = new WebDavRemoteStore(asClient(dav));

		await store.put('crdt/xacts/dev1.000001.upd', new Uint8Array([1]));
		expect(dav.dirs.has('crdt')).toBe(true);
		expect(dav.dirs.has('crdt/xacts')).toBe(true);
		const callsAfterFirst = dav.mkcolCalls;

		await store.put('crdt/xacts/dev1.000002.upd', new Uint8Array([2]));
		expect(dav.mkcolCalls).toBe(callsAfterFirst);
	});

	it('reads what it wrote, and null for a missing file', async () => {
		const store = new WebDavRemoteStore(asClient(new FakeWebDavServer()));
		await store.put('crdt/xacts/a.ack', new Uint8Array([4, 5]));

		expect(Array.from((await store.get('crdt/xacts/a.ack'))!)).toEqual([4, 5]);
		expect(await store.get('crdt/xacts/missing.ack')).toBeNull();
	});

	it('does not overwrite when asked not to', async () => {
		const store = new WebDavRemoteStore(asClient(new FakeWebDavServer()));
		await store.put('crdt/xacts/a.000001.upd', new Uint8Array([1]));

		expect(
			await store.put('crdt/xacts/a.000001.upd', new Uint8Array([2]), { onlyIfAbsent: true })
		).toBe(false);
		expect(Array.from((await store.get('crdt/xacts/a.000001.upd'))!)).toEqual([1]);
	});

	it('deletes, and does not mind a file that is already gone', async () => {
		const store = new WebDavRemoteStore(asClient(new FakeWebDavServer()));
		await store.put('crdt/xacts/a.000001.upd', new Uint8Array([1]));

		await store.delete('crdt/xacts/a.000001.upd');
		await store.delete('crdt/xacts/a.000001.upd');
		expect(await store.list('crdt/')).toEqual([]);
	});

	it('reports a server that refuses the write', async () => {
		const dav = new FakeWebDavServer();
		dav.putStatus = 507;
		const store = new WebDavRemoteStore(asClient(dav));

		await expect(store.put('crdt/xacts/a.000001.upd', new Uint8Array([1]))).rejects.toThrow(/507/);
	});

	it('reads the legacy per-device state file of an older version, at its logical key', async () => {
		const dav = new FakeWebDavServer();
		const store = new WebDavRemoteStore(asClient(dav));
		await store.put('crdt/xacts/dev1.ydoc', new Uint8Array([9]));

		expect(Array.from((await store.get('crdt/xacts/dev1.ydoc'))!)).toEqual([9]);
	});
});

describe('two devices through a WebDAV folder', () => {
	let counter = 0;
	const xact = (payee: string) => `2025-01-01 * "${payee}" "Food"
  Expenses:Groceries   10.00 EUR
  Assets:Bank:Checking
`;

	async function device(dav: FakeWebDavServer, id: string) {
		const store = new CrdtXactStore(`test-webdav-delta-${++counter}`, async () => id);
		await store.initialize();
		let saved: DeltaState | null = null;
		const sync = new DeltaSync({
			kind: 'xacts',
			deviceId: id,
			doc: store,
			remote: new WebDavRemoteStore(asClient(dav)),
			storage: { load: async () => saved, save: async (s) => void (saved = structuredClone(s)) }
		});
		await sync.attach();
		return { store, sync };
	}

	it('exchange deltas, acknowledge and compact', async () => {
		const dav = new FakeWebDavServer();
		const a = await device(dav, 'A');
		const b = await device(dav, 'B');
		for (const p of ['One', 'Two']) {
			await a.store.append(xact(p));
			await a.sync.upload();
		}
		expect([...dav.files.keys()].sort()).toEqual([
			'crdt/xacts/A.000001.upd',
			'crdt/xacts/A.000002.upd'
		]);

		await b.sync.download();
		expect((await b.store.list()).map((x) => x.xact.payee).sort()).toEqual(['One', 'Two']);
		expect(await b.sync.publishAck()).toBe(true);
		expect(dav.files.has('crdt/xacts/B.ack')).toBe(true);

		const result = await a.sync.compactIfDue({ isActive: () => true, force: true });
		expect(result?.snapshot).toBeTruthy();
		const names = [...dav.files.keys()];
		expect(names.filter((n) => n.endsWith('.upd'))).toEqual([]);
		expect(names.some((n) => /^crdt\/xacts\/snap-.+\.ydoc$/.test(n))).toBe(true);

		const c = await device(dav, 'C');
		await c.sync.download();
		expect((await c.store.list()).map((x) => x.xact.payee).sort()).toEqual(['One', 'Two']);
		expect(deltaKey('xacts', 'A', 1)).toBe('crdt/xacts/A.000001.upd');
	});
});
