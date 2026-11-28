/**
 * Who else uses the bucket, from plain listings. Only device names and fingerprints need the bucket
 * to be opened.
 */
import db from '#lib/data/db';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { getDeviceId } from '#lib/sync/ydocDevices';
import {
	bucketDeviceInfo,
	readDeviceRecords,
	type BucketDeviceInfo,
	type DeviceRecord
} from '#lib/sync/deviceRecords';
import { peerOf } from '#lib/sync/identityMigration';
import { listObjectInfos } from './s3Client';
import type { S3Config } from './s3Config';
import { deviceIdOfKey } from './folder/crdtSync';
import { openSignedFolder, s3Folder } from './folder/folders';

const newest = (dates: (Date | null)[]): Date | null =>
	dates.reduce<Date | null>((a, d) => (d && (!a || d > a) ? d : a), null);

export interface BucketDevice {
	deviceId: string;
	lastModified: Date | null;
	/** Name from the Trusted Devices list, when trusted. */
	name?: string;
	trusted: boolean;
	readOnly: boolean;
	/** Short fingerprint of its key, from the trusted record or its device record. */
	fingerprint?: string;
	/** What it announces in its device record (see `BucketDeviceInfo`). */
	announcedName?: string;
	publicKey?: string;
	previousId?: string;
	replaces?: BucketDeviceInfo['replaces'];
}

/** The verified device records in the bucket; none when it cannot be opened or read. */
async function bucketRecords(cfg: S3Config): Promise<Map<string, DeviceRecord>> {
	try {
		const { remote } = await openSignedFolder(s3Folder(cfg), { passive: true });
		return await readDeviceRecords(remote);
	} catch {
		return new Map();
	}
}

/**
 * Other devices that have uploaded CRDT state to the bucket. The objects are found by a plain
 * listing; a device's name and fingerprint come from its device record, which needs the key.
 */
export async function listBucketDevices(cfg: S3Config): Promise<BucketDevice[]> {
	const [selfId, previousId, peers, settings, xacts, scx, records] = await Promise.all([
		getDeviceId(),
		deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId),
		db.peers.toArray(),
		listObjectInfos(cfg, 'crdt/settings/'),
		listObjectInfos(cfg, 'crdt/xacts/'),
		listObjectInfos(cfg, 'crdt/scx/'),
		bucketRecords(cfg)
	]);
	const found = new Map<string, Date | null>();
	for (const i of [...settings, ...xacts, ...scx]) {
		const id = deviceIdOfKey(i.key);
		// What this device wrote under its legacy ID is its own.
		if (!id || id === selfId || id === previousId) continue;
		found.set(id, newest([found.get(id) ?? null, i.lastModified]));
	}
	const devices: BucketDevice[] = [];
	for (const [deviceId, lastModified] of found) {
		const peer = peerOf(peers, deviceId);
		const info = await bucketDeviceInfo(deviceId, records.get(deviceId), peers);
		devices.push({
			deviceId,
			lastModified,
			name: peer?.name,
			trusted: !!peer,
			readOnly: !!peer?.readOnly,
			...info,
			fingerprint: peer?.fingerprint || info.fingerprint
		});
	}
	return devices.sort((a, b) => a.deviceId.localeCompare(b.deviceId));
}
