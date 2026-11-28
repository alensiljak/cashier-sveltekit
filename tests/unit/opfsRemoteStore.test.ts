/*
    `.cashier/` (or any OPFS directory) as a `RemoteStore`: list, get, put and delete, the same
    interface S3 and WebDAV implement. OPFS itself is a fake, in-memory directory tree, since
    jsdom has none.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OpfsRemoteStore } from '#lib/storage/opfsRemoteStore';

// --- a minimal in-memory OPFS, just enough for opfslib's handle-based calls ---

class FakeFileHandle {
	kind = 'file' as const;
	constructor(public data: Uint8Array = new Uint8Array()) {}

	async getFile() {
		const data = this.data;
		return {
			size: data.length,
			lastModified: 1700000000000,
			arrayBuffer: async () => data.buffer.slice(0) as ArrayBuffer
		};
	}

	async createWritable() {
		const chunks: Uint8Array[] = [];
		return {
			write: async (chunk: ArrayBuffer | Uint8Array) => {
				chunks.push(chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk));
			},
			close: async () => {
				const total = chunks.reduce((n, c) => n + c.length, 0);
				const merged = new Uint8Array(total);
				let offset = 0;
				for (const c of chunks) {
					merged.set(c, offset);
					offset += c.length;
				}
				this.data = merged;
			}
		};
	}
}

class FakeDirHandle {
	kind = 'directory' as const;
	entries_ = new Map<string, FakeDirHandle | FakeFileHandle>();

	async getDirectoryHandle(name: string, opts?: { create?: boolean }) {
		let h = this.entries_.get(name);
		if (!h) {
			if (!opts?.create) throw new DOMException('not found', 'NotFoundError');
			h = new FakeDirHandle();
			this.entries_.set(name, h);
		}
		if (!(h instanceof FakeDirHandle)) throw new Error(`${name} is a file`);
		return h;
	}

	async getFileHandle(name: string, opts?: { create?: boolean }) {
		let h = this.entries_.get(name);
		if (!h) {
			if (!opts?.create) throw new DOMException('not found', 'NotFoundError');
			h = new FakeFileHandle();
			this.entries_.set(name, h);
		}
		if (!(h instanceof FakeFileHandle)) throw new Error(`${name} is a directory`);
		return h;
	}

	async removeEntry(name: string) {
		if (!this.entries_.has(name)) throw new DOMException('not found', 'NotFoundError');
		this.entries_.delete(name);
	}

	async *entries() {
		for (const [name, handle] of this.entries_) yield [name, handle] as const;
	}
}

let root: FakeDirHandle;

beforeEach(() => {
	root = new FakeDirHandle();
	vi.stubGlobal('navigator', { storage: { getDirectory: async () => root } });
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
