/**
 * Encryption of a whole saved file (doc/backup.md#saved-files). The file is
 *
 *   `\0CBF1` | lock (1 byte) | iterations (4, big-endian) | salt (16) | IV (12) | ciphertext and tag
 *
 * The ciphertext is AES-256-GCM of the gzipped backup, with a key derived by PBKDF2-SHA256. The
 * lock byte says what to ask for: 1 the security key, 2 a passphrase chosen for the file. All that
 * precedes the IV is authenticated with the content. The file holds all that is needed to open it
 * but the key or passphrase, and its name does not matter.
 *
 * scripts/read_backup.py reads this form too.
 */
import { deriveKey, PBKDF2_ITERATIONS } from '#lib/services/s3Crypto';

/** What locked a file. */
export type FileLock = 'securityKey' | 'passphrase';

const MAGIC = new Uint8Array([0x00, 0x43, 0x42, 0x46, 0x31]); // "\0CBF1"
const LOCKS: Record<FileLock, number> = { securityKey: 1, passphrase: 2 };
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const ITERATIONS_AT = MAGIC.length + 1;
const SALT_AT = ITERATIONS_AT + 4;
const IV_AT = SALT_AT + SALT_BYTES;
const CIPHER_AT = IV_AT + IV_BYTES;
/** A damaged or made-up file must not keep the device deriving a key for ever. */
const MAX_ITERATIONS = 10_000_000;

type Bytes = Uint8Array<ArrayBuffer>;

export class WrongFileKeyError extends Error {
	constructor(lock: FileLock) {
		const what = lock === 'securityKey' ? 'security key' : 'passphrase';
		super(`Wrong ${what}, or the file is damaged.`);
		this.name = 'WrongFileKeyError';
	}
}

const damaged = () => new Error('The backup file is damaged, or from a newer app');

export const isEncryptedFile = (bytes: Uint8Array): boolean =>
	bytes.length >= MAGIC.length && MAGIC.every((b, i) => bytes[i] === b);

/** What locked an encrypted file; null for a file that is not encrypted. */
export function fileLock(bytes: Uint8Array): FileLock | null {
	if (!isEncryptedFile(bytes)) return null;
	const lock = (Object.keys(LOCKS) as FileLock[]).find((l) => LOCKS[l] === bytes[MAGIC.length]);
	if (!lock || bytes.length < CIPHER_AT + TAG_BYTES) throw damaged();
	return lock;
}

export async function encryptFile(
	plain: Bytes,
	passphrase: string,
	lock: FileLock
): Promise<Bytes> {
	const header = new Uint8Array(IV_AT);
	header.set(MAGIC);
	header[MAGIC.length] = LOCKS[lock];
	new DataView(header.buffer).setUint32(ITERATIONS_AT, PBKDF2_ITERATIONS);
	const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
	header.set(salt, SALT_AT);
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const key = await deriveKey(passphrase, salt, PBKDF2_ITERATIONS);
	const cipher = new Uint8Array(
		await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, plain)
	);
	const out = new Uint8Array(CIPHER_AT + cipher.length);
	out.set(header);
	out.set(iv, IV_AT);
	out.set(cipher, CIPHER_AT);
	return out;
}

/** Throws `WrongFileKeyError` when `passphrase` does not open the file. */
export async function decryptFile(bytes: Bytes, passphrase: string): Promise<Bytes> {
	const lock = fileLock(bytes);
	if (!lock) throw damaged();
	const header = bytes.slice(0, IV_AT);
	const iterations = new DataView(header.buffer).getUint32(ITERATIONS_AT);
	if (iterations < 1 || iterations > MAX_ITERATIONS) throw damaged();
	const key = await deriveKey(passphrase, header.slice(SALT_AT), iterations);
	try {
		return new Uint8Array(
			await crypto.subtle.decrypt(
				{ name: 'AES-GCM', iv: bytes.slice(IV_AT, CIPHER_AT), additionalData: header },
				key,
				bytes.slice(CIPHER_AT)
			)
		);
	} catch {
		throw new WrongFileKeyError(lock);
	}
}
