/**
 * A directory in OPFS as a `RemoteStore` (list, get, put, delete), the same interface S3 and
 * WebDAV implement (see doc/backup.md#channels). Keys are paths relative to `root`; `root` has no
 * leading or trailing slash (e.g. `.cashier`). Parent directories are created on write.
 */
import type { RemoteObjectInfo, RemoteStore } from '#lib/sync/remoteStore';
import { deleteFile, fileExists, readBinaryFile, saveBinaryFile } from '#lib/utils/opfslib';

/** The directory handle at `path` (segments under the OPFS root), or null if it does not exist. */
async function dirHandleFor(
	path: string,
	create: boolean
): Promise<FileSystemDirectoryHandle | null> {
	let dir = await navigator.storage.getDirectory();
	for (const part of path.split('/').filter(Boolean)) {
		try {
			dir = await dir.getDirectoryHandle(part, { create });
		} catch (e) {
			if (e instanceof DOMException && e.name === 'NotFoundError') return null;
			throw e;
		}
	}
	return dir;
}

/** Every file under `dir`, recursing into sub-directories; `prefix` is `dir`'s own key prefix. */
async function walk(dir: FileSystemDirectoryHandle, prefix: string): Promise<RemoteObjectInfo[]> {
	const out: RemoteObjectInfo[] = [];
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	for await (const [name, handle] of (dir as any).entries()) {
		const key = prefix ? `${prefix}/${name}` : name;
		if (handle.kind === 'directory') {
			out.push(...(await walk(handle, key)));
		} else {
			const file = await handle.getFile();
			out.push({ key, size: file.size, lastModified: new Date(file.lastModified) });
		}
	}
	return out;
}

export class OpfsRemoteStore implements RemoteStore {
	constructor(private readonly root: string) {}

	private path(key: string): string {
		return `${this.root}/${key}`;
	}

	async list(prefix: string): Promise<RemoteObjectInfo[]> {
		const slash = prefix.lastIndexOf('/');
		const dirKey = slash >= 0 ? prefix.slice(0, slash) : '';
		const dir = await dirHandleFor(this.path(dirKey), false);
		if (!dir) return [];
		const all = await walk(dir, dirKey);
		return all.filter((i) => i.key.startsWith(prefix)).sort((a, b) => a.key.localeCompare(b.key));
	}

	async get(key: string): Promise<Uint8Array | null> {
		return (await readBinaryFile(this.path(key))) ?? null;
	}

	async put(
		key: string,
		body: Uint8Array,
		opts: { onlyIfAbsent?: boolean } = {}
	): Promise<boolean> {
		if (opts.onlyIfAbsent && (await fileExists(this.path(key)))) return false;
		await saveBinaryFile(this.path(key), body);
		return true;
	}

	async delete(key: string): Promise<void> {
		await deleteFile(this.path(key));
	}
}
