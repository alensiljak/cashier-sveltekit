/*
	In-memory OPFS for Vitest/jsdom, which has no `navigator.storage`.

	Covers the handle API the app uses (see `src/lib/utils/opfslib.ts`,
	`src/lib/storage/opfsBackend.ts`, `opfsRemoteStore.ts`, `opfsExport.ts`,
	`fullTextSearch.ts`): getDirectoryHandle/getFileHandle with `create`,
	getFile, createWritable (write/close), entries(), removeEntry
	(with `recursive`), and `kind`.

	`tests/setup.ts` installs this globally and resets it before every test,
	so each test gets a fresh empty OPFS — the same isolation the e2e
	fixtures get per browser context. Tests that need to seed or inspect the
	tree use `opfsRoot()` / `seedFakeOpfs()` / `setOpfsRoot()`.
*/

export class FakeOpfsFileHandle {
	readonly kind = 'file' as const;
	data: Uint8Array;
	lastModified: number;

	constructor(name: string, data: Uint8Array = new Uint8Array(), lastModified?: number) {
		this.name = name;
		this.data = data;
		this.lastModified = lastModified ?? Date.now();
	}

	name: string;

	async getFile(): Promise<File> {
		const copy = this.data.slice();
		return new File([copy.buffer as ArrayBuffer], this.name, { lastModified: this.lastModified });
	}

	async createWritable() {
		const chunks: Uint8Array[] = [];
		return {
			write: async (chunk: unknown) => {
				// Realm-safe checks: under Vitest/jsdom the app code and this fake can
				// see different ArrayBuffer/Blob constructors, so `instanceof` is not enough.
				if (typeof chunk === 'string') chunks.push(new TextEncoder().encode(chunk));
				else if (ArrayBuffer.isView(chunk))
					chunks.push(
						new Uint8Array(
							chunk.buffer.slice(
								chunk.byteOffset,
								chunk.byteOffset + chunk.byteLength
							) as ArrayBuffer
						)
					);
				else if (chunk && typeof (chunk as Blob).arrayBuffer === 'function')
					chunks.push(new Uint8Array(await (chunk as Blob).arrayBuffer()));
				else if (Object.prototype.toString.call(chunk) === '[object ArrayBuffer]')
					chunks.push(new Uint8Array(chunk as ArrayBuffer));
				else chunks.push(new TextEncoder().encode(String(chunk)));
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
				this.lastModified = Date.now();
			}
		};
	}
}

export class FakeOpfsDirectoryHandle {
	readonly kind = 'directory' as const;
	readonly children = new Map<string, FakeOpfsDirectoryHandle | FakeOpfsFileHandle>();

	constructor(readonly name = '') {}

	async getDirectoryHandle(
		name: string,
		opts?: { create?: boolean }
	): Promise<FakeOpfsDirectoryHandle> {
		const existing = this.children.get(name);
		if (!existing) {
			if (!opts?.create) throw new DOMException(`Directory not found: ${name}`, 'NotFoundError');
			const created = new FakeOpfsDirectoryHandle(name);
			this.children.set(name, created);
			return created;
		}
		if (existing.kind !== 'directory')
			throw new TypeError(`${name} is a file, not a directory`) as never;
		return existing as FakeOpfsDirectoryHandle;
	}

	async getFileHandle(name: string, opts?: { create?: boolean }): Promise<FakeOpfsFileHandle> {
		const existing = this.children.get(name);
		if (!existing) {
			if (!opts?.create) throw new DOMException(`File not found: ${name}`, 'NotFoundError');
			const created = new FakeOpfsFileHandle(name);
			this.children.set(name, created);
			return created;
		}
		if (existing.kind !== 'file')
			throw new TypeError(`${name} is a directory, not a file`) as never;
		return existing as FakeOpfsFileHandle;
	}

	async removeEntry(name: string, opts?: { recursive?: boolean }): Promise<void> {
		const existing = this.children.get(name);
		if (!existing) throw new DOMException(`Entry not found: ${name}`, 'NotFoundError');
		if (existing.kind === 'directory' && existing.children.size > 0 && !opts?.recursive)
			throw new DOMException(`Directory not empty: ${name}`, 'InvalidModificationError');
		this.children.delete(name);
	}

	async *entries(): AsyncGenerator<[string, FakeOpfsDirectoryHandle | FakeOpfsFileHandle]> {
		for (const [name, handle] of this.children) yield [name, handle];
	}
}

/** A nested tree of file contents, e.g. `{ 'book.bean': '...', prices: { 'fx.bean': '...' } }`. */
export type OpfsTree = { [name: string]: string | Uint8Array | OpfsTree | FakeOpfsFileHandle };

/** Populates `root` from a nested tree. */
export function seedFakeOpfs(root: FakeOpfsDirectoryHandle, tree: OpfsTree): void {
	for (const [name, value] of Object.entries(tree)) {
		if (value instanceof FakeOpfsFileHandle) {
			root.children.set(name, value);
		} else if (typeof value === 'string' || value instanceof Uint8Array) {
			const data = typeof value === 'string' ? new TextEncoder().encode(value) : value;
			root.children.set(name, new FakeOpfsFileHandle(name, data));
		} else {
			const dir = new FakeOpfsDirectoryHandle(name);
			root.children.set(name, dir);
			seedFakeOpfs(dir, value);
		}
	}
}

let currentRoot = new FakeOpfsDirectoryHandle();

/** The OPFS root handle the installed `getDirectory` returns. */
export function opfsRoot(): FakeOpfsDirectoryHandle {
	return currentRoot;
}

/** Points the installed `getDirectory` at `root` (for tests that build their own tree). */
export function setOpfsRoot(root: FakeOpfsDirectoryHandle): void {
	currentRoot = root;
}

/** Resets the OPFS to a fresh empty root; registered as a global `beforeEach` in setup.ts. */
export function resetFakeOpfs(): FakeOpfsDirectoryHandle {
	currentRoot = new FakeOpfsDirectoryHandle();
	return currentRoot;
}

/** Installs `navigator.storage.getDirectory` once; call from `tests/setup.ts`. */
export function installFakeOpfs(): void {
	Object.defineProperty(globalThis.navigator, 'storage', {
		configurable: true,
		value: { getDirectory: async () => currentRoot }
	});
}
