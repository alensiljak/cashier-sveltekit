/**
 * How a file of Cashier's is stored in remote storage (S3, WebDAV), and the `RemoteStore` that
 * reads and writes it that way (doc/backup.md#encryption-in-remote-storage).
 *
 * Each file tells how it is stored. An encrypted one is
 *   `\0CSF1` | key id (8 bytes) | IV (12 bytes) | AES-256-GCM ciphertext and tag
 * with the header and the file's name as additional data, so it cannot be copied over another or
 * replayed under a new number. The key id says which key opens it, which is what lets an
 * interrupted conversion go on. A readable file is stored as it is, without a header.
 *
 * Storage made before this (the S3 bucket with a passphrase of its own) holds files without the
 * header, as `s3Crypto.encrypt` writes them. They are read while the folder's marker says that its
 * key may have such files.
 */
import {
	ObjectRejectedError,
	type RemoteObjectInfo,
	type RemoteStore
} from '#lib/sync/remoteStore';
import { decrypt } from '#lib/services/s3Crypto';

const MAGIC = new Uint8Array([0x00, 0x43, 0x53, 0x46, 0x31]); // "\0CSF1"
const KEY_ID_BYTES = 8;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + KEY_ID_BYTES;

/** A key of a folder: its id (16 hex characters) and the derived key. */
export interface FolderKey {
	id: string;
	key: CryptoKey;
}

type Bytes = Uint8Array<ArrayBuffer>;

const toHex = (bytes: Uint8Array): string =>
	Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

const fromHex = (text: string): Bytes =>
	Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));

export const randomId = (): string => toHex(crypto.getRandomValues(new Uint8Array(KEY_ID_BYTES)));

/** The id of the key an encrypted file needs, or null for a file without the header. */
export function sealedKeyId(bytes: Uint8Array): string | null {
	if (bytes.length < HEADER_BYTES + IV_BYTES + TAG_BYTES) return null;
	if (!MAGIC.every((b, i) => bytes[i] === b)) return null;
	return toHex(bytes.subarray(MAGIC.length, HEADER_BYTES));
}

function additionalData(header: Uint8Array, name: string): Bytes {
	const encoded = new TextEncoder().encode(name);
	const out = new Uint8Array(header.length + encoded.length);
	out.set(header);
	out.set(encoded, header.length);
	return out;
}

export async function seal(
	{ id, key }: FolderKey,
	name: string,
	plain: Uint8Array
): Promise<Bytes> {
	const header = new Uint8Array(HEADER_BYTES);
	header.set(MAGIC);
	header.set(fromHex(id), MAGIC.length);
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const cipher = new Uint8Array(
		await crypto.subtle.encrypt(
			{ name: 'AES-GCM', iv, additionalData: additionalData(header, name) },
			key,
			plain as Bytes
		)
	);
	const out = new Uint8Array(HEADER_BYTES + IV_BYTES + cipher.length);
	out.set(header);
	out.set(iv, HEADER_BYTES);
	out.set(cipher, HEADER_BYTES + IV_BYTES);
	return out;
}

/** Opens a file with the header. Throws when it was altered, renamed or made with another key. */
export async function unseal(key: CryptoKey, name: string, bytes: Uint8Array): Promise<Bytes> {
	const header = bytes.slice(0, HEADER_BYTES);
	const iv = bytes.slice(HEADER_BYTES, HEADER_BYTES + IV_BYTES);
	return new Uint8Array(
		await crypto.subtle.decrypt(
			{ name: 'AES-GCM', iv, additionalData: additionalData(header, name) },
			key,
			bytes.slice(HEADER_BYTES + IV_BYTES)
		)
	);
}

// --- storage made earlier ---

/** `crdt/<kind>/<deviceId>.ydoc`, but not `crdt/<kind>/snap-<id>.ydoc`. */
const LEGACY_STATE_FILE = /^crdt\/[^/]+\/(?!snap-)[^/]+\.ydoc$/;

/**
 * The additional data an earlier file was encrypted with: its name, except for the Beancount
 * files, the manifests and the per-device state files, which were not bound to theirs.
 */
export function earlierAad(name: string): Bytes | undefined {
	const unbound =
		name.startsWith('data/') || name.startsWith('manifests/') || LEGACY_STATE_FILE.test(name);
	return unbound ? undefined : new TextEncoder().encode(name);
}

/**
 * Whether a file could be one that storage made earlier holds. Only a hint: a readable file can
 * start with the same byte, so it counts as one only if the key opens it.
 */
export const looksEarlier = (bytes: Uint8Array): boolean =>
	(bytes[0] === 1 || bytes[0] === 2) && bytes.length >= 1 + IV_BYTES + TAG_BYTES;

export const openEarlier = (key: CryptoKey, name: string, bytes: Uint8Array) =>
	decrypt(key, bytes, earlierAad(name));

// --- the store ---

export interface Sealing {
	/** What new files are encrypted with; null to write them readable. */
	write: FolderKey | null;
	/** The key for files made before the header, when the folder may hold some. */
	earlier?: CryptoKey;
}

/**
 * Reads and writes the files of a folder as its marker says. In encrypted storage a readable file
 * is refused: whoever can write to the storage could otherwise put one there.
 */
export class SealedRemoteStore implements RemoteStore {
	constructor(
		private readonly inner: RemoteStore,
		private readonly sealing: Sealing
	) {}

	/** Whether the folder's files are encrypted. */
	get encrypted(): boolean {
		return this.sealing.write !== null;
	}

	list(prefix: string): Promise<RemoteObjectInfo[]> {
		return this.inner.list(prefix);
	}

	async get(name: string): Promise<Uint8Array | null> {
		const raw = await this.inner.get(name);
		if (!raw) return null;
		const { write, earlier } = this.sealing;
		const id = sealedKeyId(raw);
		if (id !== null) {
			if (!write || write.id !== id) {
				throw new ObjectRejectedError(name, 'encrypted with another key than the storage has');
			}
			return unseal(write.key, name, raw);
		}
		if (!write) return raw;
		if (earlier && looksEarlier(raw)) return openEarlier(earlier, name, raw);
		throw new ObjectRejectedError(name, 'not encrypted, although the storage is');
	}

	async put(name: string, body: Uint8Array, opts: { onlyIfAbsent?: boolean } = {}) {
		const { write } = this.sealing;
		return this.inner.put(name, write ? await seal(write, name, body) : body, opts);
	}

	delete(name: string): Promise<void> {
		return this.inner.delete(name);
	}
}
