/*
	Utilities to work with OPFS storage.
*/

import { notifyOpfsChanged } from '#lib/services/opfsChangeNotice';
import { withExclusiveLock } from './webLock';

export async function readFile(filename: string) {
	const fileHandle = await getHandle(filename);
	if (!fileHandle) return;

	const file = await fileHandle.getFile();
	const contents = await file.text();

	return contents;
}

export async function saveFile(filename: string, content: string) {
	const data = new TextEncoder().encode(canonicalizeEol(filename, content));
	await withFileLock(filename, async () => {
		const stream = await openWrite(filename);
		await stream?.write(data);
		await stream?.close();
	});
	notifyOpfsChanged(filename);
}

/** One write session per file at a time, across tabs. */
const withFileLock = <T>(filename: string, task: () => Promise<T>) =>
	withExclusiveLock(`cashier-opfs-write:${filename}`, task);

/**
 * Canonicalizes line endings before persisting: CRLF/CR → LF for any text
 * file, plus — for `.bean` files specifically — exactly one trailing
 * newline. Beancount requires the final newline: `ledgerWorkerClient`
 * concatenates included book files in memory at load time, and a missing
 * one merges the last directive of one file into the first line of the
 * next. Android and Windows/desktop editors disagree on both, which
 * otherwise makes byte-identical files look changed to peer sync
 * (src/lib/sync/SyncSource.ts's `normalizeEol` handles the comparison side
 * for content already on disk). Every write funnels through here, so files
 * converge to the same bytes regardless of what platform last touched them
 * — checks for existence of CR / a trailing newline first so
 * already-canonical content (the steady-state case) skips the regex pass
 * and allocation entirely.
 */
function canonicalizeEol(filename: string, content: string): string {
	if (content === '') return content;
	let out = content.includes('\r') ? content.replace(/\r\n?/g, '\n') : content;
	if (filename.endsWith('.bean') && !out.endsWith('\n')) out += '\n';
	return out;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
async function openRead(filename: string) {
	const fileHandle = getHandle(filename);
	if (!fileHandle) {
		console.warn('File could not be opened', filename);
		return;
	}
}

async function openWrite(filename: string, create: boolean = true) {
	const fileHandle = await getHandle(filename, create);
	if (!fileHandle) return;

	const stream = await fileHandle.createWritable();
	return stream;
}

async function getHandle(filename: string, create: boolean = false) {
	try {
		const root = await navigator.storage.getDirectory();
		const parts = filename.split('/');
		const name = parts.pop()!;

		let dir: FileSystemDirectoryHandle = root;
		for (const part of parts) {
			dir = await dir.getDirectoryHandle(part, { create });
		}

		return await dir.getFileHandle(name, { create });
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
	} catch (error: any) {
		// A missing file is an expected answer, not something to log: callers
		// treat `undefined` as "not there" (e.g. history's keep.json before the
		// first snapshot is kept). Anything else is a real error.
		if (error.name !== 'NotFoundError') {
			console.error('An error occurred:', error);
		}
	}

	return undefined;
}

/**
 * Create a directory (and any missing parents) at `path`, e.g. `prices/fx`.
 * Throws on an invalid path or a failed OPFS call; existing directories are fine.
 */
export async function createDirectory(path: string): Promise<void> {
	const parts = path.split('/');
	if (parts.some((p) => p === '' || p === '.' || p === '..' || p.includes('\\'))) {
		throw new Error(`Invalid folder path: ${path}`);
	}
	let dir = await navigator.storage.getDirectory();
	for (const part of parts) {
		dir = await dir.getDirectoryHandle(part, { create: true });
	}
}

export async function listFiles(): Promise<string[]> {
	try {
		const root = await navigator.storage.getDirectory();
		const files: string[] = [];

		// Iterate through directory entries using the async iterator
		for await (const [name, handle] of root.entries()) {
			if (handle.kind === 'file') {
				files.push(name);
			}
		}

		return files;
	} catch (error) {
		console.error('Error listing files:', error);
		return [];
	}
}

export interface FileTreeEntry {
	name: string;
	kind: 'file' | 'directory';
	path: string; // relative path from root, e.g. "subdir/file.txt"
	depth: number; // nesting level for indentation
	size?: number;
	lastModified?: number;
	expanded?: boolean;
}

export async function listFileTree(): Promise<FileTreeEntry[]> {
	try {
		const root = await navigator.storage.getDirectory();
		const entries: FileTreeEntry[] = [];

		async function walkDirectory(
			dirHandle: FileSystemDirectoryHandle,
			prefix: string,
			depth: number
		) {
			const items: FileTreeEntry[] = [];

			// eslint-disable-next-line @typescript-eslint/no-explicit-any
			for await (const [name, handle] of (dirHandle as any).entries()) {
				const path = prefix ? `${prefix}/${name}` : name;
				const entry: FileTreeEntry = { name, kind: handle.kind, path, depth };

				if (handle.kind === 'file') {
					try {
						const file = await (handle as FileSystemFileHandle).getFile();
						entry.size = file.size;
						entry.lastModified = file.lastModified;
					} catch {
						// metadata unavailable
					}
				}

				items.push(entry);
			}

			// Sort: directories first, then files, alphabetically
			items.sort((a, b) => {
				if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
				return a.name.localeCompare(b.name);
			});

			// Push each item and immediately recurse into directories
			// so children appear right after their parent
			for (const item of items) {
				entries.push(item);

				if (item.kind === 'directory') {
					try {
						const subDir = await dirHandle.getDirectoryHandle(item.name);
						await walkDirectory(subDir, item.path, item.depth + 1);
					} catch {
						// skip inaccessible directories
					}
				}
			}
		}

		await walkDirectory(root, '', 0);
		return entries;
	} catch (error) {
		console.error('Error listing file tree:', error);
		return [];
	}
}

export async function fileExists(filename: string): Promise<boolean> {
	const handle = await getHandle(filename, false);
	return handle !== undefined;
}

export interface FileMetadata {
	size: number;
	lastModified: number;
	type: string;
}

export async function getFileMetadata(filename: string): Promise<FileMetadata | undefined> {
	const fileHandle = await getHandle(filename);
	if (!fileHandle) return undefined;

	const file = await fileHandle.getFile();
	return {
		size: file.size,
		lastModified: file.lastModified,
		type: file.type
	};
}

export async function deleteFile(filename: string): Promise<boolean> {
	try {
		const root = await navigator.storage.getDirectory();
		const parts = filename.split('/');
		const name = parts.pop()!;

		let dir: FileSystemDirectoryHandle = root;
		for (const part of parts) {
			dir = await dir.getDirectoryHandle(part);
		}

		await dir.removeEntry(name, { recursive: false });
		notifyOpfsChanged(filename);
		return true;
	} catch (error) {
		console.error('Error deleting file:', error);
		return false;
	}
}

/**
 * Recursively deletes a directory and everything under it. Used to remove
 * self-contained managed folders (e.g. demo data) in one step.
 */
export async function deleteDirectory(path: string): Promise<boolean> {
	try {
		const root = await navigator.storage.getDirectory();
		const parts = path.split('/').filter(Boolean);
		const name = parts.pop();
		if (!name) return false;

		let dir: FileSystemDirectoryHandle = root;
		for (const part of parts) {
			dir = await dir.getDirectoryHandle(part);
		}

		await dir.removeEntry(name, { recursive: true });
		return true;
	} catch (error) {
		if (error instanceof DOMException && error.name === 'NotFoundError') return false;
		console.error('Error deleting directory:', path, error);
		return false;
	}
}

export async function deleteFiles(
	filenames: string[]
): Promise<{ deleted: number; failed: number }> {
	let deleted = 0;
	let failed = 0;

	for (const filename of filenames) {
		const success = await deleteFile(filename);
		if (success) {
			deleted++;
		} else {
			failed++;
		}
	}

	return { deleted, failed };
}

export async function writeFileObject(path: string, file: File): Promise<void> {
	await withFileLock(path, async () => {
		const stream = await openWrite(path);
		await stream?.write(file);
		await stream?.close();
	});
	notifyOpfsChanged(path);
}

/**
 * Canonical form of the bytes `saveBinaryFile` stores: Beancount and TOML files get the same
 * line-ending treatment as `saveFile`, anything else is untouched.
 */
export function canonicalBytes(filename: string, data: Uint8Array): Uint8Array {
	if (!/\.(bean|toml)$/.test(filename)) return data;
	const text = new TextDecoder().decode(data);
	const canonical = canonicalizeEol(filename, text);
	return canonical === text ? data : new TextEncoder().encode(canonical);
}

/** Stores the bytes (canonicalized for text ledger files) and returns what was written. */
export async function saveBinaryFile(filename: string, data: Uint8Array): Promise<Uint8Array> {
	const bytes = canonicalBytes(filename, data);
	await withFileLock(filename, async () => {
		const stream = await openWrite(filename);
		await stream?.write(bytes.buffer as ArrayBuffer);
		await stream?.close();
	});
	notifyOpfsChanged(filename);
	return bytes;
}

export async function readBinaryFile(filename: string): Promise<Uint8Array | undefined> {
	const fileHandle = await getHandle(filename);
	if (!fileHandle) return undefined;
	const file = await fileHandle.getFile();
	const buffer = await file.arrayBuffer();
	return new Uint8Array(buffer as ArrayBuffer);
}

export async function deleteAll(): Promise<void> {
	const root = await navigator.storage.getDirectory();
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	for await (const [name, handle] of (root as any).entries()) {
		if (handle.kind === 'directory') {
			await root.removeEntry(name, { recursive: true });
		} else {
			await root.removeEntry(name);
		}
	}
}
