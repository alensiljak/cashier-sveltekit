/**
 * The security key: one key of the user's, shared by their devices (doc/backup.md#security-key).
 * It unlocks sensitive operations and will encrypt remote storage and saved files (steps 13, 15).
 *
 * The device saves the key itself, as a credential, and a salted, deliberately slow hash of it
 * that checks what the user types. The hash is a plain device setting (not a credential): it
 * stays when the credentials are removed, as a device that was signed out still has to recognize
 * the key it was removed under.
 */
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { fromBase64, toBase64 } from '#lib/services/s3Crypto';

/** Shortest key accepted: an encrypted file can be copied and guessed at offline. */
export const MIN_SECURITY_KEY_LENGTH = 12;

const SALT_BYTES = 16;
const HASH_ITERATIONS = 250_000;
const HASH_BITS = 256;

export interface SecurityKeyHash {
	v: 1;
	/** base64 */
	salt: string;
	iterations: number;
	/** base64 of the derived hash */
	hash: string;
}

export class WrongSecurityKeyError extends Error {
	constructor() {
		super('Wrong security key.');
		this.name = 'WrongSecurityKeyError';
	}
}

export function checkSecurityKeyLength(key: string): void {
	if (key.length < MIN_SECURITY_KEY_LENGTH) {
		throw new Error(`The security key needs at least ${MIN_SECURITY_KEY_LENGTH} characters`);
	}
}

async function deriveHashBits(
	key: string,
	salt: Uint8Array<ArrayBuffer>,
	iterations: number
): Promise<Uint8Array<ArrayBuffer>> {
	const material = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(key),
		'PBKDF2',
		false,
		['deriveBits']
	);
	const bits = await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
		material,
		HASH_BITS
	);
	return new Uint8Array(bits);
}

/** A fresh salted hash of `key`, for storing. Does not check its length. */
export async function hashSecurityKey(key: string): Promise<SecurityKeyHash> {
	const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
	const hash = await deriveHashBits(key, salt, HASH_ITERATIONS);
	return { v: 1, salt: toBase64(salt), iterations: HASH_ITERATIONS, hash: toBase64(hash) };
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
	return diff === 0;
}

/** Whether `key` matches a stored hash. */
export async function matchesHash(key: string, stored: SecurityKeyHash): Promise<boolean> {
	const salt = fromBase64(stored.salt);
	const hash = await deriveHashBits(key, salt, stored.iterations);
	return constantTimeEqual(hash, fromBase64(stored.hash));
}

/** Whether this device has a security key set. */
export async function hasSecurityKey(): Promise<boolean> {
	return (await deviceSettings.get<SecurityKeyHash>(DeviceSettingKeys.securityKeyHash)) !== null;
}

/** Whether `key` is this device's security key. False when none is set yet. */
export async function verifySecurityKey(key: string): Promise<boolean> {
	const stored = await deviceSettings.get<SecurityKeyHash>(DeviceSettingKeys.securityKeyHash);
	if (!stored) return false;
	return matchesHash(key, stored);
}

/**
 * Sets the security key for the first time, or replaces it with `newKey`. Replacing it needs the
 * current key too: throws `WrongSecurityKeyError` when `currentKey` does not match what is
 * stored, and a plain `Error` when one is required but missing. Throws on a `newKey` shorter than
 * `MIN_SECURITY_KEY_LENGTH`. Changing it does not relock files saved with a previous key. Remote
 * storage that has the previous key is converted the next time it is opened.
 */
export async function setSecurityKey(newKey: string, currentKey?: string): Promise<void> {
	checkSecurityKeyLength(newKey);
	const replacing = await hasSecurityKey();
	if (replacing) {
		if (!currentKey) throw new Error('The current security key is required to replace it');
		if (!(await verifySecurityKey(currentKey))) throw new WrongSecurityKeyError();
	}
	const hash = await hashSecurityKey(newKey);
	if (replacing && currentKey !== newKey) {
		// Noted first: without the previous key, the storage could not be converted.
		const { configuredFolders } = await import('#lib/services/folder/folders');
		const { noteKeyReplaced } = await import('#lib/services/folder/storage');
		await noteKeyReplaced(await configuredFolders(), currentKey!);
	}
	await saveCredential(newKey);
	await deviceSettings.set(DeviceSettingKeys.securityKeyHash, hash);
}

async function saveCredential(key: string): Promise<void> {
	const saved = await deviceSettings.get<string>(DeviceSettingKeys.securityKey);
	await deviceSettings.set(DeviceSettingKeys.securityKey, key);
	if (saved !== key) {
		// Imported on demand: signing out reaches the store registries.
		const { noteSecretsEntered } = await import('#lib/services/signOut');
		await noteSecretsEntered();
	}
}

/**
 * Saves a key the user entered: as it is when it is the one this device knows (its credential may
 * be gone, as after a restore without credentials), else as `setSecurityKey` does.
 */
export async function saveSecurityKey(key: string, currentKey?: string): Promise<void> {
	if (await verifySecurityKey(key)) {
		await saveCredential(key);
		return;
	}
	await setSecurityKey(key, currentKey);
}
