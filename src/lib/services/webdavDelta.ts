/**
 * What the WebDAV pages do with the CRDT stores besides what is the same for every folder (see
 * folder/crdtSync.ts): merging, compacting, and the devices found in the folder. The folder holds
 * the same objects as the S3 bucket, in the same directories (see webdavRemoteStore.ts).
 *
 * The scheduled-transactions store is skipped while it does not exist here.
 */
import db from '#lib/data/db';
import { getXactStore } from '#lib/storage/xactStoreRegistry';
import { getScxStore } from '#lib/storage/scxStoreRegistry';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { fingerprintOfKey, getDeviceKey } from '#lib/sync/deviceKey';
import {
	announceDevice,
	bucketDeviceInfo,
	readDeviceRecords,
	type BucketDeviceInfo,
	type DeviceRecord
} from '#lib/sync/deviceRecords';
import { peerOf } from '#lib/sync/identityMigration';
import { syncBucketRevocations } from '#lib/sync/revocations';
import { getDeviceId, type DocKind } from '#lib/sync/ydocDevices';
import {
	DOC_KINDS,
	heldMessage,
	isDocKind,
	parseKey,
	type CompactResult,
	type DeltaSync,
	type DownloadResult
} from '#lib/sync/deltaSync';
import { afterSync, getDeltaSync, loadTrusted, webDavRemoteId } from '#lib/sync/deltaSyncRegistry';
import type { WebDavClient } from '#lib/utils/webdav';
import { openSignedFolder, webDavFolder } from './folder/folders';
import { WebDavRemoteStore } from './webdavRemoteStore';

const ALL_KINDS: DocKind[] = [...DOC_KINDS];

const storeOf = (kind: DocKind) =>
	kind === 'settings' ? getSettingsStore() : kind === 'xacts' ? getXactStore() : getScxStore();

/** Scheduled transactions only once they were set up here; the others always exist. */
async function usable(kind: DocKind): Promise<boolean> {
	return kind !== 'scx' || (await getScxStore()).isInitialized();
}

async function syncFor(client: WebDavClient, kind: DocKind): Promise<DeltaSync> {
	// Encrypted as the folder's marker says; throws StorageError when the user has to decide first.
	const { remote } = await openSignedFolder(await webDavFolder(client));
	const remoteId = webDavRemoteId(client.fileUrl(''));
	await announceDevice(remoteId, remote);
	const deviceId = await getDeviceId();
	await syncBucketRevocations(remoteId, remote, deviceId);
	return getDeltaSync({
		kind,
		deviceId,
		store: await storeOf(kind),
		remote,
		remoteId
	});
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Uploads what changed since the last upload, then tells the others what this device has applied
 * and compacts when it is time. Resolves to the error messages (empty on success).
 */
export async function uploadCrdtState(
	client: WebDavClient,
	kinds: DocKind[] = ALL_KINDS
): Promise<string[]> {
	const errors: string[] = [];
	for (const kind of kinds) {
		try {
			if (!(await usable(kind))) continue;
			const sync = await syncFor(client, kind);
			const { held } = await sync.upload();
			if (held) errors.push(heldMessage(held.reason));
			else await afterSync(sync, { compact: true });
		} catch (e) {
			errors.push(errorText(e));
		}
	}
	return errors;
}

/** Merges what the trusted devices uploaded, for the given kinds. `records` are the store's reports of what changed. */
export async function mergeWebDav(
	client: WebDavClient,
	kinds: DocKind[] = ALL_KINDS
): Promise<Partial<Record<DocKind, DownloadResult>>> {
	const results: Partial<Record<DocKind, DownloadResult>> = {};
	for (const kind of kinds) {
		if (!(await usable(kind))) continue;
		const sync = await syncFor(client, kind);
		results[kind] = await sync.download();
		await afterSync(sync, { compact: false });
	}
	return results;
}

/** Compacts now, whether or not it is time. Resolves to what each store did. */
export async function compactWebDavNow(
	client: WebDavClient
): Promise<Partial<Record<DocKind, CompactResult | null>>> {
	const results: Partial<Record<DocKind, CompactResult | null>> = {};
	const isActive = await loadTrusted();
	for (const kind of ALL_KINDS) {
		if (!(await usable(kind))) continue;
		results[kind] = await (await syncFor(client, kind)).compactIfDue({ isActive, force: true });
	}
	return results;
}

export interface WebDavDevice {
	deviceId: string;
	status: 'self' | 'trusted' | 'untrusted';
	/** Name from the Trusted Devices list, when trusted. */
	name?: string;
	/** Trusted but read-only: its data is never merged here. */
	readOnly?: boolean;
	/** Newest change it uploaded. */
	lastModified: Date | null;
	/** Objects it has in the folder (deltas and legacy files). */
	objects: number;
	/** Short fingerprint of its key, from the trusted record or its device record. */
	fingerprint?: string;
	/** What it announces in its device record (see `BucketDeviceInfo`). */
	announcedName?: string;
	publicKey?: string;
	previousId?: string;
	replaces?: BucketDeviceInfo['replaces'];
	/** IDs that records created by this device carry as their origin: its current ID and legacy ones. */
	originIds: string[];
}

/** The verified device records in the folder; none when it cannot be read (no key for it, offline). */
async function recordsIn(client: WebDavClient) {
	try {
		const folder = await webDavFolder(client);
		const { remote } = await openSignedFolder(folder, { passive: true });
		return await readDeviceRecords(remote);
	} catch {
		return new Map<string, DeviceRecord>();
	}
}

/** The devices that have uploaded to the folder, each classified against the trusted devices. */
export async function listWebDavDevices(client: WebDavClient): Promise<WebDavDevice[]> {
	const [infos, peers, selfId, records, previousId, selfKey] = await Promise.all([
		new WebDavRemoteStore(client).list('crdt/'),
		db.peers.toArray(),
		getDeviceId(),
		recordsIn(client),
		deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId),
		getDeviceKey()
	]);
	const found = new Map<string, { lastModified: Date | null; objects: number }>();
	for (const info of infos) {
		const kind = /^crdt\/([^/]+)\//.exec(info.key)?.[1] as DocKind;
		const parsed = parseKey(kind, info.key);
		if (!parsed || parsed.type === 'snapshot') continue;
		const entry = found.get(parsed.deviceId) ?? { lastModified: null, objects: 0 };
		if (parsed.type !== 'ack') {
			entry.objects++;
			if (info.lastModified && (!entry.lastModified || info.lastModified > entry.lastModified)) {
				entry.lastModified = info.lastModified;
			}
		}
		found.set(parsed.deviceId, entry);
	}
	const selfFingerprint = await fingerprintOfKey(selfKey.publicKey);
	const devices: WebDavDevice[] = [];
	for (const [deviceId, { lastModified, objects }] of found) {
		const peer = peerOf(peers, deviceId);
		const self = deviceId === selfId || (!!previousId && deviceId === previousId);
		const info = await bucketDeviceInfo(deviceId, records.get(deviceId), peers);
		devices.push({
			deviceId,
			status: self ? 'self' : peer ? 'trusted' : 'untrusted',
			name: peer?.name,
			readOnly: peer?.readOnly,
			lastModified,
			objects,
			...info,
			fingerprint: self ? selfFingerprint : peer?.fingerprint || info.fingerprint,
			originIds: self
				? [selfId, ...(previousId ? [previousId] : [])]
				: [deviceId, ...(peer?.legacyIds ?? [])]
		});
	}
	return devices.sort((a, b) => a.deviceId.localeCompare(b.deviceId));
}

/**
 * Removes everything a device uploaded: merges it first if it is trusted, so no other device
 * loses a change that only its deltas held, and publishes that in a snapshot. Returns how many
 * files were deleted.
 */
export async function forgetWebDavDevice(
	client: WebDavClient,
	deviceId: string
): Promise<{ deleted: number }> {
	let deleted = 0;
	for (const kind of ALL_KINDS) {
		if (!(await usable(kind))) continue;
		deleted += (await (await syncFor(client, kind)).forget(deviceId)).deleted;
	}
	return { deleted };
}

/** When each store was last changed in the folder, from one listing. */
export async function webDavModified(client: WebDavClient): Promise<Record<DocKind, Date | null>> {
	const out: Record<DocKind, Date | null> = { settings: null, xacts: null, scx: null };
	for (const info of await new WebDavRemoteStore(client).list('crdt/')) {
		const kind = /^crdt\/([^/]+)\//.exec(info.key)?.[1];
		if (!isDocKind(kind)) continue;
		if (parseKey(kind, info.key)?.type === 'ack') continue;
		if (info.lastModified && (!out[kind] || info.lastModified > out[kind]!)) {
			out[kind] = info.lastModified;
		}
	}
	return out;
}
