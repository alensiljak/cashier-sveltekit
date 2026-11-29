/**
 * The devices of all channels, for the one Devices page (doc/backup.md#devices): the trusted ones,
 * and every device that has something in a channel's folder, with where each has data and when it
 * was last active.
 */
import db from '#lib/data/db';
import type { TrustedPeer } from '#lib/data/model';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { fingerprintOfKey, getDeviceKey } from '#lib/sync/deviceKey';
import {
	bucketDeviceInfo,
	readDeviceRecords,
	type BucketDeviceInfo
} from '#lib/sync/deviceRecords';
import { DOC_KINDS, kindPrefix, parseKey } from '#lib/sync/deltaSync';
import { peerOf } from '#lib/sync/identityMigration';
import { noteBucketActivity } from '#lib/sync/lastSeen';
import { getDeviceId, type DocKind } from '#lib/sync/ydocDevices';
import { openSignedFolder } from './folder/folders';
import { SNAPSHOT_PREFIX } from './folder/snapshotForm';
import type { Folder } from './folder/storage';
import { parseSnapshotName } from './history/history';

/** What one device has in a folder. */
export interface FolderUse {
	/** The stores it has uploaded changes of that are still there as its own files. */
	stores: DocKind[];
	/** It has a list of the Beancount files it uploaded. */
	files: boolean;
	/** Its history snapshots. */
	snapshots: number;
	/** The newest thing it wrote, acknowledgements included. */
	lastModified: Date | null;
}

const newest = (a: Date | null, b: Date | null): Date | null => (b && (!a || b > a) ? b : a);

const noUse = (): FolderUse => ({ stores: [], files: false, snapshots: 0, lastModified: null });

function addUse(into: FolderUse, use: FolderUse): FolderUse {
	return {
		stores: DOC_KINDS.filter((k) => into.stores.includes(k) || use.stores.includes(k)),
		files: into.files || use.files,
		snapshots: into.snapshots + use.snapshots,
		lastModified: newest(into.lastModified, use.lastModified)
	};
}

/**
 * The devices that have something in a folder, by ID. Plain listings, so it needs no key. A
 * compaction snapshot of delta sync belongs to no device, and a device record alone does not count:
 * it stays after the device's files are deleted.
 */
export async function folderUses(folder: Folder): Promise<Map<string, FolderUse>> {
	const prefixes = [...DOC_KINDS.map(kindPrefix), 'manifests/', SNAPSHOT_PREFIX];
	const listed = (await Promise.all(prefixes.map((p) => folder.files.list(p)))).flat();
	const uses = new Map<string, FolderUse>();
	const seen: { deviceId: string; lastModified: Date | null }[] = [];
	for (const { key, lastModified } of listed) {
		let deviceId: string | undefined;
		const found = noUse();
		const kind = DOC_KINDS.find((k) => key.startsWith(kindPrefix(k)));
		if (kind) {
			const parsed = parseKey(kind, key);
			if (!parsed || parsed.type === 'snapshot') continue;
			deviceId = parsed.deviceId;
			if (parsed.type !== 'ack') found.stores = [kind];
			found.lastModified = lastModified;
		} else if (key.startsWith(SNAPSHOT_PREFIX)) {
			const parsed = parseSnapshotName(key.slice(SNAPSHOT_PREFIX.length));
			deviceId = parsed?.device;
			found.snapshots = 1;
			// When it was made: the file's own date also changes when the storage is converted.
			found.lastModified = parsed ? new Date(parsed.createdAt) : null;
		} else {
			deviceId = /^manifests\/([^/.]+)\.json$/.exec(key)?.[1];
			found.files = true;
			found.lastModified = lastModified;
		}
		if (!deviceId) continue;
		uses.set(deviceId, addUse(uses.get(deviceId) ?? noUse(), found));
		seen.push({ deviceId, lastModified: found.lastModified });
	}
	await noteBucketActivity(seen).catch(() => 0);
	return uses;
}

export interface FolderListing {
	channel: Folder['channel'];
	uses: Map<string, FolderUse>;
	/** What the devices' records in the folder say; empty for those without one. */
	info: Map<string, BucketDeviceInfo>;
}

/** One folder's devices. Their names and fingerprints need the folder to open, the rest does not. */
export async function listFolderDevices(folder: Folder): Promise<FolderListing> {
	const uses = await folderUses(folder);
	let records: Awaited<ReturnType<typeof readDeviceRecords>> = new Map();
	try {
		const { remote } = await openSignedFolder(folder, { passive: true });
		records = await readDeviceRecords(remote);
	} catch (e) {
		console.warn(`[devices] Could not read the device records in ${folder.label}`, e);
	}
	const peers = await db.peers.toArray();
	const info = new Map<string, BucketDeviceInfo>();
	for (const id of uses.keys()) {
		info.set(id, await bucketDeviceInfo(id, records.get(id), peers));
	}
	return { channel: folder.channel, uses, info };
}

export interface SelfDevice {
	id: string;
	/** The ID it had before; what it wrote under it is its own. */
	previousId?: string;
	fingerprint: string;
}

export async function loadSelfDevice(): Promise<SelfDevice> {
	const [id, previousId, key] = await Promise.all([
		getDeviceId(),
		deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId),
		getDeviceKey()
	]);
	return {
		id,
		previousId: previousId || undefined,
		fingerprint: await fingerprintOfKey(key.publicKey)
	};
}

export interface DevicePlace {
	channel: Folder['channel'];
	use: FolderUse;
	/** The IDs it has something under: its current one, legacy ones, or both. */
	ids: string[];
}

export interface ListedDevice {
	/** Its ID: that of the trusted record, or the one found in a folder. */
	id: string;
	self: boolean;
	/** The record on the Trusted Devices list. */
	peer?: TrustedPeer;
	/** What its device record says, to show an unknown device and to trust it. */
	info: BucketDeviceInfo;
	fingerprint?: string;
	lastActivity: Date | null;
	places: DevicePlace[];
}

const parseDate = (iso: string | undefined): Date | null => {
	const time = iso ? Date.parse(iso) : NaN;
	return Number.isFinite(time) ? new Date(time) : null;
};

/**
 * Joins the trusted devices with what the folders hold, one entry for each device. Devices are told
 * apart by ID, never by name. This device comes first, then the trusted ones by name, then the
 * others by ID.
 */
export function listDevices(
	self: SelfDevice,
	peers: TrustedPeer[],
	folders: FolderListing[]
): ListedDevice[] {
	const own: ListedDevice = {
		id: self.id,
		self: true,
		info: {},
		fingerprint: self.fingerprint,
		lastActivity: null,
		places: []
	};
	const isOwn = (id: string) => id === self.id || id === self.previousId;
	const devices = new Map<string, ListedDevice>([[self.id, own]]);
	for (const peer of peers) {
		if (isOwn(peer.id)) continue;
		devices.set(peer.id, {
			id: peer.id,
			self: false,
			peer,
			info: {},
			fingerprint: peer.fingerprint || undefined,
			lastActivity: parseDate(peer.lastSeen),
			places: []
		});
	}
	for (const { channel, uses, info } of folders) {
		for (const [foundId, use] of uses) {
			const id = isOwn(foundId) ? self.id : (peerOf(peers, foundId)?.id ?? foundId);
			let device = devices.get(id);
			if (!device) {
				device = { id, self: false, info: {}, lastActivity: null, places: [] };
				devices.set(id, device);
			}
			if (id === foundId) {
				device.info = { ...info.get(foundId), ...device.info };
				device.fingerprint ||= info.get(foundId)?.fingerprint;
			}
			const place = device.places.find((p) => p.channel === channel);
			if (place) {
				place.use = addUse(place.use, use);
				place.ids.push(foundId);
			} else {
				device.places.push({ channel, use, ids: [foundId] });
			}
			if (!device.self) device.lastActivity = newest(device.lastActivity, use.lastModified);
		}
	}
	const rank = (d: ListedDevice) => (d.self ? 0 : d.peer ? 1 : 2);
	return [...devices.values()].sort(
		(a, b) =>
			rank(a) - rank(b) ||
			(a.peer?.name ?? '').localeCompare(b.peer?.name ?? '') ||
			a.id.localeCompare(b.id)
	);
}

const STORE_LABELS: Record<DocKind, string> = {
	settings: 'shared settings',
	xacts: 'working set',
	scx: 'scheduled transactions'
};

/** What a device has in one place, in words. */
export function describeUse(use: FolderUse): string {
	const parts = DOC_KINDS.filter((k) => use.stores.includes(k)).map((k) => STORE_LABELS[k]);
	if (use.files) parts.push('Beancount files');
	if (use.snapshots)
		parts.push(`${use.snapshots} history snapshot${use.snapshots === 1 ? '' : 's'}`);
	return parts.join(', ') || 'no data of its own now';
}
