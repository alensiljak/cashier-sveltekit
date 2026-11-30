/**
 * The delta syncs in use, one per store and remote, plus what S3 and WebDAV both need around
 * them: the trust list as the ignore rule, the clean-up that follows a sync, and starting to
 * capture a store's changes as soon as the store opens.
 */
import db from '#lib/data/db';
import { releaseRestoredDevice } from '#lib/services/restoredDevice';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { BUCKET_ORIGIN, setAdoptConfirm } from '#lib/storage/crdtDocStore';
import { beforeRiskyOperation } from '#lib/storage/safetyHook';
import { validateRecord as validateXact } from '#lib/storage/crdtXactRecord';
import { validateRecord as validateScx } from '#lib/storage/crdtScxRecord';
import {
	DeltaSync,
	dismissMissingIn,
	DOC_KINDS,
	type DeltaDoc,
	type Hold,
	type Removal
} from './deltaSync';
import { askAboutSettings } from './settingsQuestion';
import { askToTrust } from './trustRequest';
import {
	deviceSettingsStateStorage,
	markStoreDestroyed,
	resetRemoteProgress
} from './deltaStateStorage';
import { noteBucketActivity } from './lastSeen';
import type { RemoteObjectInfo, RemoteStore } from './remoteStore';
import { getDeviceId, type DocKind } from './ydocDevices';

/**
 * Why another device's data is not merged here: not on the Trusted Devices list, or read-only.
 * What a device wrote under a legacy ID counts as its own while it stays on the bucket.
 */
export async function loadIgnoreReasons(): Promise<(deviceId: string | null) => string | null> {
	const list = await db.peers.toArray();
	const peers = new Map(list.map((p) => [p.id, p]));
	for (const p of list) for (const legacy of p.legacyIds ?? []) peers.set(legacy, p);
	// What this device itself wrote under its legacy ID is merged like anything else, until it is retired.
	const own = await deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId);
	return (deviceId) => {
		if (own && deviceId === own) return null;
		const peer = deviceId ? peers.get(deviceId) : undefined;
		if (!peer) return 'Device not trusted';
		return peer.readOnly ? 'Device is read-only' : null;
	};
}

/**
 * Asked when another device reset a store and adopting that would drop records here that have
 * changes not uploaded yet. Cancelling leaves everything as it is; the question comes again at
 * the next sync.
 */
setAdoptConfirm(({ kind, carried, dropped }) => {
	// No window (a worker, a test): nobody to ask.
	if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
	// The settings are never reset, so they do not come up here.
	const what = kind === 'xacts' ? 'working set' : 'scheduled transactions';
	return window.confirm(
		`Another device reset the ${what}.\n\n` +
			`This device has changes that were not uploaded yet. If you continue:\n` +
			`• ${dropped} record(s) here, which the other device had deleted, are dropped, ` +
			`and so are your unsent edits to them.\n` +
			(carried ? `• ${carried} record(s) you created since are kept.\n` : '') +
			`\nCancel to leave everything as it is for now. You will be asked again at the next sync.`
	);
});

/**
 * The removals of other devices that this device knows of, named by their signatures. One that was
 * paired with again still counts: its objects may have been deleted before that. A removal of this
 * device itself does not count.
 */
export async function loadRemovals(deviceId: string): Promise<Removal[]> {
	const previous = await deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId);
	const removals = new Map<string, string[]>();
	for (const { id, record } of await db.revocations.toArray()) {
		if (record.revoked === deviceId || record.revoked === previous) continue;
		removals.set(record.sig, [...(removals.get(record.sig) ?? []), id]);
	}
	return [...removals].map(([name, ids]) => ({ name, ids }));
}

/**
 * The IDs of the devices on the Trusted Devices list. Legacy IDs are left out on purpose: a
 * device that switched has nothing more to say under them, so they must not hold back compaction
 * or the reset (see `ignore` for what is still read).
 */
export async function loadTrustedIds(): Promise<string[]> {
	return (await db.peers.toArray()).map((p) => p.id);
}

/** Whether a device is on the Trusted Devices list. */
export async function loadTrusted(): Promise<(deviceId: string) => boolean> {
	const ids = new Set(await loadTrustedIds());
	return (deviceId) => ids.has(deviceId);
}

/** Names the S3 bucket (and folder in it) in the saved sync progress. */
export const s3RemoteId = (cfg: { endpoint: string; bucket: string; prefix: string }) =>
	`${cfg.endpoint}|${cfg.bucket}|${cfg.prefix}`;

/** Names the WebDAV folder in the saved sync progress. `url` as configured. */
export const webDavRemoteId = (url: string) => `webdav|${url.endsWith('/') ? url : url + '/'}`;

interface Entry {
	store: object;
	deviceId: string;
	sync: DeltaSync;
	/** The transport of the latest use, with its credentials as they are now. */
	remote: RemoteStore;
}

const registry = new Map<string, Entry>();
/** Per kind, while its local store is being destroyed. */
const destroying = new Map<DocKind, Promise<void>>();

export interface DeltaSyncTarget {
	kind: DocKind;
	deviceId: string;
	store: DeltaDoc & object;
	remote: RemoteStore;
	/** Names the bucket or folder, so that what was applied from one is not taken for another. */
	remoteId: string;
}

/** Puts what keeps the shared settings from syncing with a remote before the user. */
function askAbout(hold: Hold, remoteId: string, entry: Entry): void {
	const source = remoteId.startsWith('webdav|') ? 'the WebDAV folder' : 'the S3 bucket';
	if (hold.reason === 'choice') {
		askAboutSettings({ source, meeting: hold.meeting, origin: BUCKET_ORIGIN });
		return;
	}
	void askToTrust({
		source,
		deviceIds: hold.deviceIds,
		remote: entry.remote,
		// A review compares, and asks about what differs.
		resume: async () => {
			entry.sync.configure({ ignore: await loadIgnoreReasons() });
			await entry.sync.review();
		}
	}).catch((e) => console.warn('[delta-sync] Could not offer to trust devices:', e));
}

/**
 * The delta sync of a store for this remote, attached to the store's changes. Created on first
 * use; later calls only refresh the transport and the trust list.
 */
export async function getDeltaSync(target: DeltaSyncTarget): Promise<DeltaSync> {
	const { kind, deviceId, store, remote, remoteId } = target;
	const id = `${kind}|${remoteId}`;
	const ignore = await loadIgnoreReasons();
	// A sync set up now would start from the progress of the store that is going away.
	while (destroying.has(kind)) await destroying.get(kind);

	let entry = registry.get(id);
	// Another store, or the device switched to another ID since: start over.
	if (entry && (entry.store !== store || entry.deviceId !== deviceId)) {
		entry.sync.dispose();
		entry = undefined;
	}
	if (!entry) {
		const created: Entry = {
			store,
			deviceId,
			remote,
			sync: new DeltaSync({
				kind,
				deviceId,
				doc: store,
				remote,
				storage: deviceSettingsStateStorage(kind, remoteId),
				ignore,
				removals: () => loadRemovals(deviceId),
				// The settings store refuses what is invalid before it merges it.
				validate: kind === 'xacts' ? validateXact : kind === 'scx' ? validateScx : undefined,
				onHeld: (hold) => askAbout(hold, remoteId, created),
				// Whatever a sync lists also tells when the devices last wrote to the bucket.
				onListed: (objects) => void noteBucketActivity(objects).catch(() => undefined)
			})
		};
		entry = created;
		registry.set(id, entry);
	} else {
		entry.remote = remote;
		entry.sync.configure({ remote, ignore });
	}
	await entry.sync.attach();
	return entry.sync;
}

/**
 * The delta sync of a store for a remote, for looking at what waits to be uploaded. One that is
 * in use is left as it is, so that a sync under way keeps its transport.
 */
export async function localDeltaSync(target: Omit<DeltaSyncTarget, 'remote'>): Promise<DeltaSync> {
	const entry = registry.get(`${target.kind}|${target.remoteId}`);
	if (
		entry &&
		entry.store === target.store &&
		entry.deviceId === target.deviceId &&
		!destroying.has(target.kind)
	) {
		await entry.sync.attach();
		return entry.sync;
	}
	return getDeltaSync({ ...target, remote: notConnected });
}

/**
 * Destroys this device's copy of a CRDT store: records and history (see
 * `CrdtDocStore.destroy()`). It affects this device only; nothing is sent or removed anywhere.
 * What was not synced and is not in a backup is lost.
 *
 * Waits for syncs under way, then makes every later sync get the data back from the bucket or
 * folder, this device's own uploads included, and drops the changes waiting to be uploaded. The
 * progress is marked first: if the app stops in between, the store is still whole, and the next
 * sync merely applies everything again.
 *
 * Only this tab is taken care of. Live Peer Sync and other open tabs are for the caller to stop.
 */
export async function destroyLocalStore(
	kind: DocKind,
	store: DeltaDoc & { destroy(): Promise<void> }
): Promise<void> {
	while (destroying.has(kind)) await destroying.get(kind);
	// Before anything else: if it fails, the saved sync progress must stay as it is.
	await beforeRiskyOperation('destroy');
	while (destroying.has(kind)) await destroying.get(kind);
	const run = (async () => {
		const open = [...registry].filter(([id]) => id.startsWith(`${kind}|`));
		for (const [id] of open) registry.delete(id);
		await Promise.all(open.map(([, entry]) => entry.sync.close()));
		await markStoreDestroyed(kind);
		await store.destroy();
	})();
	destroying.set(
		kind,
		run.catch(() => undefined)
	);
	try {
		await run;
	} finally {
		destroying.delete(kind);
	}
	await attachConfiguredRemotes(kind, store);
}

/** Stops telling the user about what is missing of a device in one store of one remote. */
export async function dismissMissing(
	kind: DocKind,
	remoteId: string,
	deviceId: string
): Promise<void> {
	// A sync in use would overwrite what is changed behind its back.
	const entry = registry.get(`${kind}|${remoteId}`);
	if (entry) return entry.sync.dismissMissing(deviceId);
	const storage = deviceSettingsStateStorage(kind, remoteId);
	const state = await storage.load();
	if (!state) return;
	dismissMissingIn(state, deviceId);
	await storage.save(state);
}

/** Closes the syncs with one remote and discards their saved progress (see `resetRemoteProgress`). */
export async function discardRemoteProgress(remoteId: string): Promise<void> {
	for (const kind of DOC_KINDS) {
		const id = `${kind}|${remoteId}`;
		const entry = registry.get(id);
		registry.delete(id);
		await entry?.sync.close();
		await resetRemoteProgress(kind, remoteId);
	}
}

/** Forgets every delta sync, so the next `getDeltaSync` is built with the device's current ID (after it switched). */
export function resetDeltaSyncRegistry(): void {
	for (const { sync } of registry.values()) sync.dispose();
	registry.clear();
}

/** A transport that is not connected yet: capturing changes needs none, syncing does. */
export const notConnected: RemoteStore = {
	list: async (): Promise<RemoteObjectInfo[]> => {
		throw new Error('Not connected');
	},
	get: async () => {
		throw new Error('Not connected');
	},
	put: async () => {
		throw new Error('Not connected');
	},
	delete: async () => {
		throw new Error('Not connected');
	}
};

/**
 * Starts capturing a store's changes for the remotes that are in use on this device, right when
 * the store opens, so that the next upload sends just those changes. Without it, changes made
 * before the first sync of a session are only found at upload time, and sent together with the
 * whole delete set. Needs no passphrase and no network. Failures are only logged.
 */
/** The S3 bucket and WebDAV folder this device syncs with, as the ids that name their saved progress. */
export async function configuredRemoteIds(): Promise<string[]> {
	const { isSyncOptionEnabled } = await import('#lib/services/syncOptions.svelte');
	const remoteIds: string[] = [];
	if (await isSyncOptionEnabled('s3')) {
		const { loadS3Config, isS3Configured } = await import('#lib/services/s3Config');
		const cfg = await loadS3Config();
		if (isS3Configured(cfg)) remoteIds.push(s3RemoteId(cfg));
	}
	if (await isSyncOptionEnabled('webdav')) {
		const cfg = await deviceSettings.get<{ url?: string }>(DeviceSettingKeys.webdavSettings);
		if (cfg?.url) remoteIds.push(webDavRemoteId(cfg.url));
	}
	return remoteIds;
}

export async function attachConfiguredRemotes(
	kind: DocKind,
	store: DeltaDoc & object
): Promise<void> {
	try {
		const deviceId = await getDeviceId();
		const remoteIds = await configuredRemoteIds();

		for (const remoteId of remoteIds) {
			await getDeltaSync({ kind, deviceId, store, remote: notConnected, remoteId });
		}
	} catch (e) {
		console.warn('[delta-sync] Could not start capturing changes:', e);
	}
}

/**
 * What follows an upload or download: tells the other devices what this one has applied, and,
 * when `compact` is set, compacts when it is time, removes legacy files that are no longer needed
 * and resets a document that was emptied once everybody has synced the deletions. Never fails the
 * sync it follows; a problem is only logged.
 */
export async function afterSync(sync: DeltaSync, { compact }: { compact: boolean }): Promise<void> {
	try {
		await sync.publishAck();
		if (!compact) return;
		// A device that switched to a key-derived ID removes what it left under the old one. The
		// device of a restored backup is not one, even where an earlier version recorded it so.
		await releaseRestoredDevice();
		const previous = await deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId);
		if (previous) await sync.retire(previous);
		await sync.compactIfDue({ isActive: await loadTrusted() });
		await sync.cleanLegacy();
		await sync.resetIfDue({ trusted: await loadTrustedIds() });
	} catch (e) {
		console.warn('[delta-sync] Clean-up failed:', e);
	}
}
