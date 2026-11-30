/**
 * Signing out (doc/backup.md#signing-out): a removed device removes its saved credentials, the
 * security key and the sync group secret among them, when it learns of the removal. It keeps its
 * data and the security key's hash, and says what happened.
 *
 * In its storage, a signed removal that names this device counts from any signer, as a user whose
 * only device is lost removes it from one the lost device has never trusted. Missing data never
 * counts. A removal older than the moment the user entered the secrets again does not count.
 */
import db from '#lib/data/db';
import type { RevocationRecord, TrustedPeer } from '#lib/data/model';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { CREDENTIAL_SETTINGS, SECRET_SPECS } from '#lib/services/backup/rules';
import { parseJson, splitSecrets } from '#lib/services/backup/secrets';
import { fingerprintOfKey } from '#lib/sync/deviceKey';
import { deviceRecordKey, loadBucketSigning, verifyDeviceRecord } from '#lib/sync/deviceRecords';
import { peerOf } from '#lib/sync/identityMigration';
import { ObjectRejectedError, type RemoteStore } from '#lib/sync/remoteStore';
import { isRevocationRecord, revocationKey, verifyRevocation } from '#lib/sync/revocations';
import { getDeviceId } from '#lib/sync/ydocDevices';
import Notifier from '#lib/utils/notifier';

export interface SignedOut {
	/** The removal that signed this device out. */
	record: RevocationRecord;
	/** What the device that removed this one is called; empty when that cannot be told. */
	byName: string;
	byFingerprint: string;
	/** When this device signed out (ISO). */
	at: string;
	/** A person has read the notice. */
	seen: boolean;
}

export class SignedOutError extends Error {
	constructor() {
		super('This device was removed, so its saved credentials were removed. Nothing was synced.');
		this.name = 'SignedOutError';
	}
}

export const loadSignedOut = () => deviceSettings.get<SignedOut>(DeviceSettingKeys.signedOut);

export async function markSignedOutSeen(): Promise<void> {
	const notice = await loadSignedOut();
	if (notice) await deviceSettings.set(DeviceSettingKeys.signedOut, { ...notice, seen: true });
}

type Listener = () => void;
const listeners = new Set<Listener>();

/** Called after this device signed out: what holds secrets in memory has to let go of them. */
export function onSignedOut(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/**
 * The user entered the secrets of a connection, the security key or a sync group again: removals
 * made before this no longer sign the device out. The removal that signed it out counts as made
 * before, also when the clock of the device that made it is ahead.
 */
export async function noteSecretsEntered(): Promise<void> {
	const last = await loadSignedOut();
	await deviceSettings.set(
		DeviceSettingKeys.secretsEnteredAt,
		Math.max(Date.now(), last?.record.at ?? 0)
	);
}

/** Whether a removal that names this device still counts. */
export async function removalCounts(record: RevocationRecord): Promise<boolean> {
	const enteredAt = await deviceSettings.get<number>(DeviceSettingKeys.secretsEnteredAt);
	return record.at > (enteredAt ?? 0);
}

/**
 * Removes every credential. A connection keeps its other fields, such as the address. Of what is
 * saved about a storage, the keys that open or convert it go too.
 */
export async function removeCredentials(): Promise<void> {
	const table = db.deviceSettings;
	await db.transaction('rw', table, async () => {
		for (const { key } of CREDENTIAL_SETTINGS) {
			const saved: { key: string; value: string } | undefined = await table.get(key);
			if (!saved) continue;
			const spec = SECRET_SPECS.find((s) => s.key === key);
			const value = spec ? parseJson(saved.value) : undefined;
			if (spec && value !== undefined) {
				await table.put({ key, value: JSON.stringify(splitSecrets(value, spec).plain) });
			} else await table.delete(key);
		}
		await table.bulkDelete([
			DeviceSettingKeys.syncGroupSecret,
			DeviceSettingKeys.s3EarlierPassphrase
		]);
		const prefix = `${DeviceSettingKeys.storageState}:`;
		for (const saved of (await table.toArray()) as { key: string; value: string }[]) {
			if (!saved.key.startsWith(prefix)) continue;
			const state = parseJson(saved.value) as Record<string, unknown> | undefined;
			if (!state) continue;
			delete state.rekeyFrom;
			delete state.converting;
			await table.put({ key: saved.key, value: JSON.stringify(state) });
		}
	});
}

export async function signOut(
	record: RevocationRecord,
	by: { name: string; fingerprint: string }
): Promise<void> {
	await removeCredentials();
	const earlier = await loadSignedOut();
	const again = earlier?.record.sig === record.sig;
	await deviceSettings.set(DeviceSettingKeys.signedOut, {
		record,
		byName: by.name,
		byFingerprint: by.fingerprint,
		at: new Date().toISOString(),
		seen: false
	} satisfies SignedOut);
	for (const listener of listeners) listener();
	if (!again) {
		Notifier.warning('This device was removed. Its saved credentials were removed.');
	}
}

/** The name the signer goes by here, or else the one it announces in the storage. */
async function signerName(remote: RemoteStore, id: string): Promise<string> {
	const peers: TrustedPeer[] = await db.peers.toArray();
	const trusted = peerOf(peers, id)?.name;
	if (trusted) return trusted;
	try {
		const raw = await remote.get(deviceRecordKey(id));
		const parsed = raw ? JSON.parse(new TextDecoder().decode(raw)) : null;
		return (await verifyDeviceRecord(id, parsed))?.name ?? '';
	} catch {
		return '';
	}
}

/** The removal of this device that the storage holds, if any. */
async function readOwnRemoval(remote: RemoteStore, id: string): Promise<RevocationRecord | null> {
	try {
		const raw = await remote.get(revocationKey(id));
		const parsed: unknown = raw ? JSON.parse(new TextDecoder().decode(raw)) : null;
		return isRevocationRecord(parsed) && parsed.revoked === id && parsed.by !== id ? parsed : null;
	} catch (e) {
		// A damaged record signs nothing out. Anything else, such as no connection, stops the sync.
		if (e instanceof ObjectRejectedError || e instanceof SyntaxError) return null;
		throw e;
	}
}

/**
 * The check made before a storage is used. When it holds a removal of this device that counts, the
 * device signs out and `SignedOutError` is thrown. `remote` is the opened folder.
 */
export async function checkSignedOut(remote: RemoteStore): Promise<void> {
	const record = await readOwnRemoval(remote, await getDeviceId());
	if (!record || !(await removalCounts(record))) return;
	// The signer may be unknown here: its device record in the storage has its key.
	const { ctx, directory } = await loadBucketSigning();
	directory.bind(remote);
	const publicKey = await ctx.publicKeyOf(record.by);
	if (!publicKey || !(await verifyRevocation(record, publicKey))) return;
	await signOut(record, {
		name: await signerName(remote, record.by),
		fingerprint: await fingerprintOfKey(publicKey)
	});
	throw new SignedOutError();
}
