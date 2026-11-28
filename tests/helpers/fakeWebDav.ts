/**
 * A WebDAV folder in memory, as much of `WebDavClient` as the sync code uses: real nested
 * directories, MKCOL (requiring the parent to exist, like a real server), depth-1 listing, and
 * PUT/GET/DELETE/HEAD by full path.
 */
export interface FakeEntry {
	name: string;
	isDirectory: boolean;
	size: number | null;
	lastModified: Date | null;
}

export class FakeWebDavServer {
	files = new Map<string, Uint8Array>();
	modified = new Map<string, Date>();
	dirs = new Set<string>(['']);
	/** Set to force every PUT to fail with this status, to test error handling. */
	putStatus = 0;
	mkcolCalls = 0;

	private norm(path: string): string {
		return path.replace(/^\/+|\/+$/g, '');
	}

	private parentOf(path: string): string {
		const i = path.lastIndexOf('/');
		return i < 0 ? '' : path.slice(0, i);
	}

	async mkcol(path: string): Promise<Response> {
		this.mkcolCalls++;
		const dir = this.norm(path);
		if (!this.dirs.has(this.parentOf(dir))) {
			return new Response('', { status: 409, statusText: 'Conflict' });
		}
		if (this.dirs.has(dir)) {
			return new Response('', { status: 405, statusText: 'Method Not Allowed' });
		}
		this.dirs.add(dir);
		return new Response('', { status: 201 });
	}

	async put(path: string, body: string | Uint8Array): Promise<Response> {
		if (this.putStatus) return new Response('', { status: this.putStatus, statusText: 'No' });
		if (!this.dirs.has(this.parentOf(path))) {
			return new Response('', { status: 409, statusText: 'Conflict' });
		}
		this.files.set(path, typeof body === 'string' ? new TextEncoder().encode(body) : body.slice());
		this.modified.set(path, new Date());
		return new Response('', { status: 201 });
	}

	async get(path: string): Promise<Response> {
		const f = this.files.get(path);
		return f ? new Response(f as BlobPart) : new Response('', { status: 404 });
	}

	async delete(path: string): Promise<Response> {
		const had = this.files.delete(path);
		this.modified.delete(path);
		return new Response(null, { status: had ? 204 : 404 });
	}

	async lastModified(path: string): Promise<Date | null> {
		return this.modified.get(path) ?? null;
	}

	/** Depth-1 PROPFIND: the direct children of `path` (files and sub-directories). */
	async list(path = ''): Promise<FakeEntry[]> {
		const dir = this.norm(path);
		if (dir && !this.dirs.has(dir)) throw new Error('PROPFIND failed: 404 Not Found');
		const prefix = dir ? `${dir}/` : '';
		const entries: FakeEntry[] = [];
		const seen = new Set<string>();
		for (const d of this.dirs) {
			if (d === dir || !d.startsWith(prefix)) continue;
			const rest = d.slice(prefix.length);
			if (rest.includes('/') || seen.has(rest)) continue;
			seen.add(rest);
			entries.push({ name: rest, isDirectory: true, size: null, lastModified: null });
		}
		for (const [p, body] of this.files) {
			if (!p.startsWith(prefix)) continue;
			const rest = p.slice(prefix.length);
			if (rest.includes('/') || seen.has(rest)) continue;
			seen.add(rest);
			entries.push({
				name: rest,
				isDirectory: false,
				size: body.length,
				lastModified: this.modified.get(p) ?? null
			});
		}
		return entries;
	}

	fileUrl(name: string): string {
		return `https://dav.example.com/${name}`;
	}

	/**
	 * Test setup only: places a file directly, as if it had already been there (from an older
	 * version, say), creating its ancestor directories the way a real PUT would have.
	 */
	seed(path: string, body: Uint8Array): void {
		let dir = this.parentOf(path);
		while (dir !== '' && !this.dirs.has(dir)) {
			this.dirs.add(dir);
			dir = this.parentOf(dir);
		}
		this.files.set(path, body.slice());
		this.modified.set(path, new Date());
	}
}
