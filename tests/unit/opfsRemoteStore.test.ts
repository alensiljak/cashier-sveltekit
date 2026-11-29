/*
    `.cashier/` (or any OPFS directory) as a `RemoteStore`: list, get, put and delete, the same
    interface S3 and WebDAV implement. OPFS is the shared in-memory fake from
    `tests/helpers/fakeOpfs.ts`, installed globally in `tests/setup.ts`.
*/
import { beforeEach, describe, expect, it } from 'vitest';
import { OpfsRemoteStore } from '#lib/storage/opfsRemoteStore';
import { FakeOpfsDirectoryHandle, setOpfsRoot } from '../helpers/fakeOpfs';

let root: FakeOpfsDirectoryHandle;

beforeEach(() => {
	root = new FakeOpfsDirectoryHandle();
	setOpfsRoot(root);
});

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (b: Uint8Array | null) => (b ? new TextDecoder().decode(b) : null);

describe('OpfsRemoteStore', () => {
	it('reads what it wrote, under the given root, and null for a missing key', async () => {
		const store = new OpfsRemoteStore('.cashier');
		await store.put('crdt/xacts/snap-1.ydoc', bytes('hello'));

		expect(text(await store.get('crdt/xacts/snap-1.ydoc'))).toBe('hello');
		expect(await store.get('crdt/xacts/missing.ydoc')).toBeNull();
		// Nothing leaks outside the configured root.
		expect(await root.getDirectoryHandle('.cashier')).toBeTruthy();
	});

	it('creates intermediate directories as needed', async () => {
		const store = new OpfsRemoteStore('.cashier');
		await store.put('crdt/xacts/a.upd', bytes('x'));

		const cashier = await root.getDirectoryHandle('.cashier');
		const crdt = await cashier.getDirectoryHandle('crdt');
		await crdt.getDirectoryHandle('xacts');
	});

	it('lists under a prefix, recursing into directories, with size and time', async () => {
		const store = new OpfsRemoteStore('.cashier');
		await store.put('crdt/xacts/a.upd', bytes('abc'));
		await store.put('crdt/scx/a.upd', bytes('de'));

		const infos = await store.list('crdt/xacts/');
		expect(infos.map((i) => [i.key, i.size])).toEqual([['crdt/xacts/a.upd', 3]]);
		expect(infos[0].lastModified).toBeInstanceOf(Date);

		expect((await store.list('crdt/')).map((i) => i.key).sort()).toEqual([
			'crdt/scx/a.upd',
			'crdt/xacts/a.upd'
		]);
	});

	it('lists as empty a directory that was never created', async () => {
		const store = new OpfsRemoteStore('.cashier');
		expect(await store.list('crdt/xacts/')).toEqual([]);
	});

	it('does not overwrite when asked not to', async () => {
		const store = new OpfsRemoteStore('.cashier');
		await store.put('crdt/xacts/a.upd', bytes('one'));

		expect(await store.put('crdt/xacts/a.upd', bytes('two'), { onlyIfAbsent: true })).toBe(false);
		expect(text(await store.get('crdt/xacts/a.upd'))).toBe('one');
	});

	it('deletes, and does not mind a key that is already gone', async () => {
		const store = new OpfsRemoteStore('.cashier');
		await store.put('crdt/xacts/a.upd', bytes('x'));

		await store.delete('crdt/xacts/a.upd');
		await store.delete('crdt/xacts/a.upd');
		expect(await store.list('crdt/')).toEqual([]);
	});

	it('keeps two roots apart', async () => {
		const a = new OpfsRemoteStore('.cashier');
		const b = new OpfsRemoteStore('history');
		await a.put('x', bytes('from a'));

		expect(await b.get('x')).toBeNull();
	});
});
