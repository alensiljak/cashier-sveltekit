/**
 * The marker in a folder, `cashier-storage.json`: whether the folder's files are encrypted, with
 * which key, and whether they are being converted. Every device reads it before it uploads or
 * downloads. It is not encrypted. Its `proof`, made with a key of the folder, shows that whoever
 * wrote it has that key; a marker without one says that the files are readable, which anyone who
 * can write to the storage could claim.
 */
import { decrypt, deriveKey, encrypt, fromBase64, toBase64 } from '#lib/services/s3Crypto';
import { PBKDF2_ITERATIONS } from '#lib/services/s3Crypto';
import type { RemoteStore } from '#lib/sync/remoteStore';
import { randomId, type FolderKey } from './sealing';

export const MARKER_NAME = 'cashier-storage.json';

const SALT_BYTES = 16;
const CHECK_TEXT = 'cashier-storage-key:';
const PROOF_TAG = 'cashier-storage-marker-v1';

/** What is needed besides the passphrase to get one key of a folder, and to check it. */
export interface KeyEntry {
	/** 16 hex characters; the files name the key by it. */
	id: string;
	/** base64 */
	salt: string;
	iterations: number;
	/** base64 of a known text encrypted with the key. */
	check: string;
	/** Files without a header may be encrypted with it (storage made earlier). */
	earlier?: boolean;
}

export interface StorageMarker {
	v: 1;
	/** New each time the storage is initialized, which tells replaced storage from the same one. */
	storageId: string;
	/** The key of the folder's files; null when they are readable. */
	key: KeyEntry | null;
	/** Set while the files are being converted: what some of them may still be encrypted with. */
	converting?: { from: KeyEntry | null };
	/** base64; see `signMarker`. Absent when the marker names no key. */
	proof?: string;
}

/** Deriving a key takes a few hundred thousand iterations: once per passphrase and salt. */
const derived = new Map<string, Promise<CryptoKey>>();

export function derivedKey(passphrase: string, salt: string, iterations: number) {
	const id = JSON.stringify([passphrase, salt, iterations]);
	let key = derived.get(id);
	if (!key) {
		key = deriveKey(passphrase, fromBase64(salt), iterations);
		key.catch(() => derived.delete(id));
		derived.set(id, key);
	}
	return key;
}

const text = (value: string) => new TextEncoder().encode(value);

async function makeCheck(key: CryptoKey, id: string): Promise<string> {
	return toBase64(await encrypt(key, text(CHECK_TEXT + id)));
}

/** The folder key of `entry`, or null when `passphrase` is not its passphrase. */
export async function openEntry(entry: KeyEntry, passphrase: string): Promise<FolderKey | null> {
	const key = await derivedKey(passphrase, entry.salt, entry.iterations);
	try {
		const plain = await decrypt(key, fromBase64(entry.check));
		if (new TextDecoder().decode(plain) !== CHECK_TEXT + entry.id) return null;
	} catch {
		return null;
	}
	return { id: entry.id, key };
}

/** A new key for a folder, made from `passphrase`. */
export async function newEntry(passphrase: string): Promise<{ entry: KeyEntry; key: FolderKey }> {
	const id = randomId();
	const salt = toBase64(crypto.getRandomValues(new Uint8Array(SALT_BYTES)));
	const key = await derivedKey(passphrase, salt, PBKDF2_ITERATIONS);
	const entry = { id, salt, iterations: PBKDF2_ITERATIONS, check: await makeCheck(key, id) };
	return { entry, key: { id, key } };
}

/** The entry for the key that storage made earlier already uses, from its key file's parameters. */
export async function earlierEntry(
	params: { salt: string; iterations: number },
	key: CryptoKey
): Promise<KeyEntry> {
	const id = randomId();
	return {
		id,
		salt: params.salt,
		iterations: params.iterations,
		check: await makeCheck(key, id),
		earlier: true
	};
}

const entryFields = (e: KeyEntry | null) => e && [e.id, e.salt, e.iterations, e.check, !!e.earlier];

/** Everything the proof covers, in one fixed form. */
const content = (m: StorageMarker) =>
	JSON.stringify([
		PROOF_TAG,
		m.storageId,
		entryFields(m.key),
		m.converting ? [entryFields(m.converting.from)] : null
	]);

/** The key entry whose key makes the proof: the current one, or while decrypting the previous one. */
export const provingEntry = (m: StorageMarker): KeyEntry | null =>
	m.key ?? m.converting?.from ?? null;

/** The marker with its proof. `key` is that of `provingEntry`, null when there is none. */
export async function signMarker(
	marker: Omit<StorageMarker, 'proof'>,
	key: CryptoKey | null
): Promise<StorageMarker> {
	const out: StorageMarker = {
		v: 1,
		storageId: marker.storageId,
		key: marker.key,
		...(marker.converting ? { converting: marker.converting } : {})
	};
	if (key) out.proof = toBase64(await encrypt(key, text(content(out))));
	return out;
}

export async function verifyProof(marker: StorageMarker, key: CryptoKey): Promise<boolean> {
	if (!marker.proof) return false;
	try {
		const plain = await decrypt(key, fromBase64(marker.proof));
		return new TextDecoder().decode(plain) === content(marker);
	} catch {
		return false;
	}
}

const isEntry = (value: unknown): value is KeyEntry => {
	const e = value as Partial<KeyEntry> | null;
	return (
		!!e &&
		typeof e.id === 'string' &&
		/^[0-9a-f]{16}$/.test(e.id) &&
		typeof e.salt === 'string' &&
		typeof e.check === 'string' &&
		typeof e.iterations === 'number' &&
		Number.isSafeInteger(e.iterations) &&
		e.iterations > 0 &&
		e.iterations <= 10_000_000
	);
};

export function parseMarker(bytes: Uint8Array): StorageMarker {
	const invalid = () => new Error(`${MARKER_NAME} in the storage is damaged or from a newer app`);
	let value: Partial<StorageMarker>;
	try {
		value = JSON.parse(new TextDecoder().decode(bytes)) as Partial<StorageMarker>;
	} catch {
		throw invalid();
	}
	if (
		value?.v !== 1 ||
		typeof value.storageId !== 'string' ||
		!(value.key === null || isEntry(value.key)) ||
		(value.converting && !(value.converting.from === null || isEntry(value.converting.from)))
	) {
		throw invalid();
	}
	return value as StorageMarker;
}

export async function readMarker(files: RemoteStore): Promise<StorageMarker | null> {
	const raw = await files.get(MARKER_NAME);
	return raw ? parseMarker(raw) : null;
}

/** Writes the marker. With `onlyIfAbsent`, returns false when the folder has one already. */
export function writeMarker(
	files: RemoteStore,
	marker: StorageMarker,
	opts: { onlyIfAbsent?: boolean } = {}
): Promise<boolean> {
	return files.put(MARKER_NAME, text(JSON.stringify(marker)), opts);
}
