/**
 * Removing a device (doc/backup.md#removing-a-device): it is removed from sync here, the other
 * devices are told with a signed record, and its data is deleted from every channel's folder
 * without being merged. A folder that cannot be cleaned up now stays pending and is tried again,
 * by Sync now and by the upload queue.
 *
 * Asking for the security key and confirming are for the caller; `checkRemoval` says what to
 * confirm.
 */
import db from '#lib/data/db';
import type { Revocation, RevocationRecord } from '#lib/data/model';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { DOC_KINDS, deviceOfKey, kindPrefix, parseKey } from '#lib/sync/deltaSync';
import type { DocKind } from '#lib/sync/ydocDevices';
import { announceDevice, deviceRecordKey } from '#lib/sync/deviceRecords';
import { peerOf } from '#lib/sync/identityMigration';
import { revocationKey } from '#lib/sync/revocations';
import { getScxStore } from '#lib/storage/scxStoreRegistry';
import { getReadyScxStore } from './scxService';
import type { RemoteStore } from '#lib/sync/remoteStore';
import { CRDT_ITEMS, crdtSession, deltaSyncFor, kindOf, lookingDeltaSync } from './folder/crdtSync';
import { errorText, manifestKey } from './folder/fileSession';
import { configuredFolders, openSignedFolder } from './folder/folders';
import { SNAPSHOT_PREFIX } from './folder/snapshotForm';
import type { Folder } from './folder/storage';
import { parseSnapshotName } from './history/history';

export interface PendingRemoval {
	/** The ID the removal record names. */
	device: string;
	/** Every ID the device has data under: that one and its legacy ones. */
	ids: string[];
	/** The folders still to be cleaned up, by `Folder.id`. */
	folders: { id: string; channel: Folder['channel'] }[];
}

export const loadPendingRemovals = async (): Promise<PendingRemoval[]> =>
	(await deviceSettings.get<PendingRemoval[]>(DeviceSettingKeys.pendingRemovals)) ?? [];

let writes: Promise<unknown> = Promise.resolve();

/** Changes the saved list, one change at a time so that none is lost. */
function updatePending(change: (list: PendingRemoval[]) => PendingRemoval[]): Promise<void> {
	const next = writes.then(async () => {
		const list = change(await loadPendingRemovals()).filter((p) => p.folders.length);
		await deviceSettings.set(DeviceSettingKeys.pendingRemovals, list);
	});
	writes = next.catch(() => undefined);
	return next;
}

const dropPending = (device: string, folderId?: string) =>
	updatePending((list) =>
		list.map((p) =>
			p.device === device
				? { ...p, folders: folderId ? p.folders.filter((f) => f.id !== folderId) : [] }
				: p
		)
	);

/**
 * What to do about a pending removal: go on with its record, drop it because the device was
 * approved or trusted again since, or nothing, as the removal was never made.
 */
async function pendingState(device: string): Promise<RevocationRecord | 'drop' | 'wait'> {
	const tombstone: Revocation | undefined = await db.revocations.get(device);
	if (!tombstone) return 'wait';
	if (tombstone.status !== 'evicted' || (await db.peers.get(device))) return 'drop';
	return tombstone.record;
}

export interface RemovalCheck {
	/** Records the device changed that are not merged here, by store. */
	unmerged: Record<DocKind, number>;
	/** Its history snapshots, which the removal deletes. */
	snapshots: number;
	/** What could not be looked at, so that the numbers may be too low. */
	unchecked: { channel: Folder['channel']; message: string }[];
	/** Whether there is any S3 or WebDAV storage to look at. */
	storage: boolean;
}

/**
 * What a device has in the folders that is not merged here: what removing it would lose, as far as
 * they can tell, and what looking at it shows. Nothing is written, and no removal is applied.
 */
export async function checkRemoval(ids: string[]): Promise<RemovalCheck> {
	const folders = await configuredFolders();
	// A record or snapshot that several folders hold counts once.
	const records: Record<DocKind, Set<string>> = {
		settings: new Set(),
		xacts: new Set(),
		scx: new Set()
	};
	const snapshots = new Set<string>();
	const unchecked: RemovalCheck['unchecked'] = [];

	for (const folder of folders) {
		const failed = (e: unknown) => {
			console.warn(`[removal] Could not check ${folder.label}`, e);
			unchecked.push({ channel: folder.channel, message: errorText(e) });
		};
		try {
			for (const { key } of await folder.files.list(SNAPSHOT_PREFIX)) {
				const name = key.slice(SNAPSHOT_PREFIX.length);
				const parsed = parseSnapshotName(name);
				if (parsed && ids.includes(parsed.device)) snapshots.add(name);
			}
			const session = await crdtSession(folder);
			// Passively: looking must not set the storage up or change it.
			let opened: RemoteStore | undefined;
			for (const item of CRDT_ITEMS) {
				const kind = kindOf(item);
				const hasChanges = (await folder.files.list(kindPrefix(kind))).some((o) => {
					const parsed = parseKey(kind, o.key);
					return (
						(parsed?.type === 'delta' || parsed?.type === 'legacy') && ids.includes(parsed.deviceId)
					);
				});
				if (!hasChanges) continue;
				// Looking must not set the store up.
				if (kind === 'scx' && !(await (await getScxStore()).isInitialized())) {
					throw new Error('Scheduled transactions are not set up on this device');
				}
				opened ??= (await openSignedFolder(folder, { passive: true })).remote;
				const sync = await lookingDeltaSync(session, item, opened);
				for (const id of await sync.unmergedBy(ids)) records[kind].add(id);
			}
		} catch (e) {
			failed(e);
		}
	}

	return {
		unmerged: Object.fromEntries(DOC_KINDS.map((k) => [k, records[k].size])) as Record<
			DocKind,
			number
		>,
		snapshots: snapshots.size,
		unchecked,
		storage: folders.length > 0
	};
}

export interface PendingCleanUp {
	device: string;
	/** What this device called it; empty when it was not trusted here. */
	name: string;
	fingerprint: string;
	folders: (PendingRemoval['folders'][number] & {
		/** Whether this device still has the connection; without it, nothing can be deleted. */
		configured: boolean;
	})[];
}

/** The removals that still have data to delete, for showing them. */
export async function listPendingCleanUps(): Promise<PendingCleanUp[]> {
	const configured = new Set((await configuredFolders()).map((f) => f.id));
	const out: PendingCleanUp[] = [];
	for (const { device, folders } of await loadPendingRemovals()) {
		if (typeof (await pendingState(device)) === 'string') continue;
		const tombstone: Revocation | undefined = await db.revocations.get(device);
		out.push({
			device,
			name: tombstone?.name ?? '',
			fingerprint: tombstone?.fingerprint ?? '',
			folders: folders.map((f) => ({ ...f, configured: configured.has(f.id) }))
		});
	}
	return out;
}

/** Gives up on deleting what a removed device left. It stays removed; its files stay. */
export const dismissPendingRemoval = (device: string): Promise<void> =>
	serial(() => dropPending(device));

/** Tries everything that is pending, in every folder this device has a connection to. */
export async function retryPendingRemovals(): Promise<CleanUpFailure[]> {
	const failures: CleanUpFailure[] = [];
	for (const folder of await configuredFolders()) failures.push(...(await cleanUpRemovals(folder)));
	return failures;
}

/**
 * Deletes a removed device's data from one folder. What this device and the others in the folder
 * hold stays complete (see `DeltaSync.removeDevice`).
 */
async function cleanFolder(folder: Folder, ids: string[], record: RevocationRecord): Promise<void> {
	// First, so that the others hear of it even if the rest fails. It replaces the record of an
	// earlier removal, as the removed device goes by the time in it.
	const { remote } = await openSignedFolder(folder);
	// The removed device may not trust this one: it checks the signature with this device's record.
	await announceDevice(folder.id, remote);
	await remote.put(revocationKey(record.revoked), new TextEncoder().encode(JSON.stringify(record)));

	const session = await crdtSession(folder);
	for (const item of CRDT_ITEMS) {
		const kind = kindOf(item);
		const objects = await folder.files.list(kindPrefix(kind));
		const present = ids.filter((id) => objects.some((o) => deviceOfKey(kind, o.key) === id));
		if (!present.length) continue;
		// The new compaction snapshot is made from this device's store, so it has to exist.
		if (kind === 'scx' && !(await (await getScxStore()).isInitialized())) await getReadyScxStore();
		const sync = await deltaSyncFor(session, item);
		for (const id of present) await sync.removeDevice(id);
	}

	for (const { key } of await folder.files.list(SNAPSHOT_PREFIX)) {
		const parsed = parseSnapshotName(key.slice(SNAPSHOT_PREFIX.length));
		if (parsed && ids.includes(parsed.device)) await folder.files.delete(key);
	}
	for (const id of ids) {
		await folder.files.delete(manifestKey(id));
		await folder.files.delete(deviceRecordKey(id));
	}
}

export interface CleanUpFailure {
	device: string;
	channel: Folder['channel'];
	message: string;
}

let working: Promise<unknown> = Promise.resolve();

/** Cleaning up and starting a removal, one at a time. */
function serial<T>(task: () => Promise<T>): Promise<T> {
	const run = working.then(task);
	working = run.catch(() => undefined);
	return run;
}

/**
 * Tries what is still pending for a folder, one run at a time. A removal of a device that was
 * approved again since is dropped: its data stays. Never throws.
 *
 * @returns What could not be cleaned up, and stays pending.
 */
export function cleanUpRemovals(folder: Folder): Promise<CleanUpFailure[]> {
	return serial(async () => {
		const failures: CleanUpFailure[] = [];
		try {
			for (const { device, ids, folders } of await loadPendingRemovals()) {
				if (!folders.some((f) => f.id === folder.id)) continue;
				try {
					const state = await pendingState(device);
					if (state === 'wait') continue;
					if (state === 'drop') {
						await dropPending(device);
						continue;
					}
					await cleanFolder(folder, ids, state);
					await dropPending(device, folder.id);
				} catch (e) {
					console.warn(`[removal] Could not clean up ${folder.label}`, e);
					failures.push({ device, channel: folder.channel, message: errorText(e) });
				}
			}
		} catch (e) {
			console.warn('[removal] Could not read the pending removals', e);
		}
		return failures;
	});
}

/**
 * Removes a device, trusted here or not. `foundIds` are further IDs it has data under, such as
 * those the Devices page found in the folders; the legacy ones of its trusted record are added.
 *
 * Throws only when nothing was removed. A folder that could not be cleaned up is returned.
 */
export async function removeDevice(
	deviceId: string,
	foundIds: string[] = []
): Promise<CleanUpFailure[]> {
	// Imported on demand: cleaning up, from Sync now and the upload queue, needs no Peer Sync.
	const { peerConnection } = await import('#lib/sync/peerConnection.svelte');
	await peerConnection.ensureInit();
	const presence = peerConnection.presence;
	await presence.reloadTrustedPeers();
	await presence.reloadRevocations();

	const peer = peerOf(presence.trustedPeers, deviceId);
	const device = peer?.id ?? deviceId;
	const ids = [...new Set([device, deviceId, ...(peer?.legacyIds ?? []), ...foundIds])];
	const own = [presence.myId, await deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId)];
	if (ids.some((id) => own.includes(id))) throw new Error('A device cannot remove itself.');

	const folders = await configuredFolders();
	await serial(async () => {
		// Saved before the removal itself, so that an app closed in between still cleans up.
		await updatePending((list) => {
			const earlier = list.find((p) => p.device === device);
			return [
				...list.filter((p) => p.device !== device),
				{
					device,
					ids: [...new Set([...(earlier?.ids ?? []), ...ids])],
					folders: folders.map(({ id, channel }) => ({ id, channel }))
				}
			];
		});
		// A removal that stands is not signed again; only its cleaning up is repeated.
		if (typeof (await pendingState(device)) === 'string') await presence.evictPeer(device);
	});

	const failures: CleanUpFailure[] = [];
	for (const folder of folders) {
		const failed = await cleanUpRemovals(folder);
		failures.push(...failed.filter((f) => f.device === device));
	}
	return failures;
}
