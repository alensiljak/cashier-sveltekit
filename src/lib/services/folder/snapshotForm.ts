/**
 * How a history snapshot is stored in remote storage (doc/backup.md#where-they-are). Unlike the
 * other files there, it has the form of a saved file: encrypted as a whole in encrypted storage,
 * and as it is in readable storage, so that a file downloaded by hand opens with nothing but what
 * locked it. The marker's key and the file's name play no part.
 */
import { decryptFile, encryptFile, isEncryptedFile } from '#lib/services/backup/envelope';

export const SNAPSHOT_PREFIX = 'history/';

type Bytes = Uint8Array<ArrayBuffer>;

/** `plain`, a snapshot as this device saves it, in the form of storage locked with `securityKey`. */
export const storedSnapshot = async (plain: Bytes, securityKey: string | null): Promise<Bytes> =>
	securityKey === null ? plain : encryptFile(plain, securityKey, 'securityKey');

const opened = (raw: Bytes, passphrase: string): Promise<Bytes | null> =>
	decryptFile(raw, passphrase).catch(() => null);

/**
 * A snapshot in its new form while the storage is converted from the key made from `from` to that
 * made from `to`; null stands for readable. Returns null for one to leave alone: it has the new
 * form already, neither key opens it, or it is a readable file in storage that was encrypted,
 * which is not Cashier's and is not made to look so. The content and its signature stay.
 */
export async function convertedSnapshot(
	raw: Bytes,
	from: string | null,
	to: string | null
): Promise<Bytes | null> {
	if (!isEncryptedFile(raw)) return from === null && to !== null ? storedSnapshot(raw, to) : null;
	if (to !== null && (await opened(raw, to))) return null;
	const plain = from === null ? null : await opened(raw, from);
	return plain && storedSnapshot(plain, to);
}
