/**
 * One session of syncing the Beancount files with a channel's folder: the manifests, this device's
 * last-synced hashes, and what every other module of the file sync builds on.
 *
 * Layout in the folder, besides what delta sync keeps in `crdt/`:
 * - manifests/<deviceId>.json what each device last uploaded (path -> hash, time)
 * - data/files/<path>         Beancount files, by their OPFS path
 *
 * Beancount files can be changed on several devices. They are compared by content hash
 * against the last-synced hash, and a change on both sides is reported as a conflict to be
 * resolved by the user, never overwritten silently.
 *
 * The sync is split by concern:
 * - files.ts        syncing the files, conflicts, deletions
 * - fileCompare.ts  per-file status and comparison
 * - syncPlan.ts     the decisions, without I/O
 */
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { sha256Hex } from '#lib/services/s3Crypto';
import { noteBucketActivity } from '#lib/sync/lastSeen';
import type { RemoteStore } from '#lib/sync/remoteStore';
import { getDeviceId } from '#lib/sync/ydocDevices';
import { openSignedFolder } from './folders';
import type { Folder } from './storage';
import type { Manifest } from './syncPlan';

export type SyncItem = 'settings' | 'scheduled' | 'xacts' | 'beancount';

export type SyncOutcome =
	| 'uploaded'
	| 'downloaded'
	| 'deleted'
	| 'merged'
	| 'pending-delete'
	| 'unchanged'
	| 'skipped'
	| 'conflict'
	| 'error';

export interface SyncLine {
	/** `history` for the copies of snapshots, which only Sync now and the upload queue transfer. */
	item: SyncItem | 'history';
	/** Logical path, e.g. `files/2024/main.bean`, or a CRDT object key. */
	path: string;
	outcome: SyncOutcome;
	message?: string;
	/** For `skipped`: the store waits for the user (see `Hold` in sync/deltaSync.ts). */
	held?: boolean;
	/** For `error`: this device signed out, so nothing more is synced. */
	signedOut?: boolean;
	/** For `pending-delete`: where the file would be deleted. */
	deletes?: 'storage' | 'device';
}

export interface FileSession {
	channel: Folder['channel'];
	/** The folder, with encryption and signatures. */
	remote: RemoteStore;
	deviceId: string;
	/** All devices' manifests, including this device's own. */
	manifests: Manifest[];
	own: Manifest;
	/** path -> hash at the last sync. */
	bases: Record<string, string>;
	/** path -> hashes verified to hold the same text as `base`. Void once the base changes. */
	equiv: Record<string, Equivalent>;
	manifestDirty: boolean;
	basesDirty: boolean;
	equivDirty: boolean;
}

interface Equivalent {
	base: string;
	hashes: string[];
}

export const TEXT = new TextEncoder();

export const FILES_PREFIX = 'files/';

export const dataKey = (path: string) => `data/${path}`;
export const manifestKey = (deviceId: string) => `manifests/${deviceId}.json`;

/** Where each channel keeps what it last synced: each has its own. */
const savedKeys = (channel: Folder['channel']) =>
	channel === 's3'
		? ({ bases: DeviceSettingKeys.s3SyncBase, equiv: DeviceSettingKeys.s3SyncEquiv } as const)
		: ({
				bases: DeviceSettingKeys.webdavSyncBase,
				equiv: DeviceSettingKeys.webdavSyncEquiv
			} as const);

async function loadManifests(remote: RemoteStore): Promise<Manifest[]> {
	const manifests: Manifest[] = [];
	const listed = await remote.list('manifests/');
	// When each device last wrote its manifest tells when it was last seen.
	void noteBucketActivity(
		listed.map((i) => ({
			deviceId: /^manifests\/([^/.]+)\.json$/.exec(i.key)?.[1] ?? null,
			lastModified: i.lastModified
		}))
	).catch(() => undefined);
	for (const { key } of listed) {
		try {
			// A manifest not signed by its device, or forged, is ignored like an unreadable one.
			const content = await remote.get(key);
			if (content) manifests.push(JSON.parse(new TextDecoder().decode(content)) as Manifest);
		} catch (e) {
			console.warn('[file-sync] Ignoring unreadable manifest', key, e);
		}
	}
	return manifests;
}

/** Opens the folder (see `openFolder` for what it throws) and reads all manifests. */
export async function openSession(folder: Folder): Promise<FileSession> {
	const { remote } = await openSignedFolder(folder);
	const deviceId = await getDeviceId();
	const manifests = await loadManifests(remote);
	let own = manifests.find((m) => m.deviceId === deviceId);
	if (!own) {
		own = { deviceId, updated: '', files: {} };
		manifests.push(own);
	}
	const keys = savedKeys(folder.channel);
	return {
		channel: folder.channel,
		remote,
		deviceId,
		manifests,
		own,
		bases: (await deviceSettings.get<Record<string, string>>(keys.bases)) ?? {},
		equiv: (await deviceSettings.get<Record<string, Equivalent>>(keys.equiv)) ?? {},
		manifestDirty: false,
		basesDirty: false,
		equivDirty: false
	};
}

/**
 * A hash verified to hold the same text as the last-synced version counts as that version, so
 * that a copy differing only in line endings is not taken for a change.
 */
export function canonical(
	s: Pick<FileSession, 'bases' | 'equiv'>,
	path: string,
	hash: string | null
): string | null {
	const e = s.equiv[path];
	const base = s.bases[path];
	return hash !== null && e && base === e.base && e.hashes.includes(hash) ? base : hash;
}

/** Writes this device's manifest and the last-synced hashes, if they changed. */
export async function persist(s: FileSession): Promise<void> {
	if (s.manifestDirty) {
		s.own.updated = new Date().toISOString();
		await s.remote.put(manifestKey(s.deviceId), TEXT.encode(JSON.stringify(s.own)));
		s.manifestDirty = false;
	}
	const keys = savedKeys(s.channel);
	if (s.basesDirty) {
		await deviceSettings.set(keys.bases, s.bases);
		s.basesDirty = false;
	}
	if (s.equivDirty) {
		await deviceSettings.set(keys.equiv, s.equiv);
		s.equivDirty = false;
	}
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** When this device last finished an S3 upload or download, or null if it never has. */
export async function getLastSync(): Promise<Date | null> {
	const iso = await deviceSettings.get<string>(DeviceSettingKeys.s3LastSync);
	return iso ? new Date(iso) : null;
}

export async function recordLastSync(): Promise<void> {
	await deviceSettings.set(DeviceSettingKeys.s3LastSync, new Date().toISOString());
}

export const hashOf = async (bytes: Uint8Array<ArrayBuffer> | null) =>
	bytes ? sha256Hex(bytes) : null;
