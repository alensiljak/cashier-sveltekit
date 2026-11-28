/**
 * A WebDAV folder as a `RemoteStore`: the protocol's key is the object's real path in the folder
 * (`crdt/<kind>/<name>`, `devices/<id>.json`, `revocations/<id>.json`), in directories — the same
 * layout the S3 bucket uses (see doc/backup.md#channels). Parent directories are created on write
 * (MKCOL) and cached per instance; a directory nobody has written to yet lists as empty rather
 * than failing, so a sync against a fresh folder starts from nothing. These are the files as they
 * are stored: encryption and signatures sit above it (see folder/folders.ts).
 *
 * A folder written under the previous flat-file scheme (`cashier-<kind>-<name>`) is not read by
 * this store. Re-initialize such a folder once every device has moved to this layout.
 */
import type { RemoteObjectInfo, RemoteStore } from '#lib/sync/remoteStore';
import type { WebDavClient } from '#lib/utils/webdav';

const fail = (name: string, res: Response) =>
	new Error(`${name}: ${res.status} ${res.statusText}`.trim());

/** The directory holding `key` (with a trailing slash), or '' for one at the root. */
const dirOf = (key: string) => key.slice(0, key.lastIndexOf('/') + 1);

/** The directory holding `dir` itself, or '' once there is no parent left. */
const parentOf = (dir: string) => (dir ? dirOf(dir.slice(0, -1)) : '');

export class WebDavRemoteStore implements RemoteStore {
	/** Directories already created or confirmed by this instance, so each is made (at most) once. */
	private readonly knownDirs = new Set<string>();

	constructor(private readonly client: WebDavClient) {}

	private async ensureDir(dir: string): Promise<void> {
		if (!dir || this.knownDirs.has(dir)) return;
		await this.ensureDir(parentOf(dir));
		// Not checked: a collection that already exists is fine, and a real failure surfaces at
		// the PUT that follows.
		await this.client.mkcol(dir);
		this.knownDirs.add(dir);
	}

	/** Every file under `dir`, recursing into sub-directories. A directory that is not there yet is empty. */
	private async walk(dir: string): Promise<RemoteObjectInfo[]> {
		let entries;
		try {
			entries = await this.client.list(dir);
		} catch (e) {
			if (e instanceof Error && /\b404\b/.test(e.message)) return [];
			throw e;
		}
		const out: RemoteObjectInfo[] = [];
		for (const e of entries) {
			const path = dir + e.name;
			if (e.isDirectory) out.push(...(await this.walk(path + '/')));
			else out.push({ key: path, size: e.size ?? 0, lastModified: e.lastModified });
		}
		return out;
	}

	async list(prefix: string): Promise<RemoteObjectInfo[]> {
		const all = await this.walk(dirOf(prefix));
		return all.filter((i) => i.key.startsWith(prefix)).sort((a, b) => a.key.localeCompare(b.key));
	}

	async get(key: string): Promise<Uint8Array | null> {
		const res = await this.client.get(key);
		if (res.status === 404 || res.status === 410) return null;
		if (!res.ok) throw fail(key, res);
		return new Uint8Array(await res.arrayBuffer());
	}

	async put(
		key: string,
		body: Uint8Array,
		opts: { onlyIfAbsent?: boolean } = {}
	): Promise<boolean> {
		// Absent unless a HEAD says it is there: a server that refuses HEAD must not make every
		// upload look like a name clash (`lastModified` answers "yes" to anything but 404).
		if (opts.onlyIfAbsent && (await this.client.lastModified(key))) return false;
		await this.ensureDir(dirOf(key));
		const res = await this.client.put(key, body, 'application/octet-stream');
		if (!res.ok) throw fail(key, res);
		return true;
	}

	async delete(key: string): Promise<void> {
		const res = await this.client.delete(key);
		if (!res.ok && res.status !== 404) throw fail(key, res);
	}
}
