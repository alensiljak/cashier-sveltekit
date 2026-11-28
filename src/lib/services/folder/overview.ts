/**
 * What a channel's folder holds for each item and when it last changed, from plain listings.
 */
import { getDeviceId } from '#lib/sync/ydocDevices';
import { loadIgnoreReasons } from '#lib/sync/deltaSyncRegistry';
import type { RemoteObjectInfo } from '#lib/sync/remoteStore';
import { deviceIdOfKey } from './crdtSync';
import { dataKey, FILES_PREFIX } from './fileSession';
import type { Folder } from './storage';

export interface RemoteItemStatus {
	/** Newest server-side modification among the item's objects. */
	lastModified: Date | null;
	/** Objects (files, or per-device state files) behind the item. */
	count: number;
	/** CRDT items: the newest upload by another device, if any. */
	otherDeviceModified?: Date | null;
}

export interface RemoteOverview {
	settings: RemoteItemStatus;
	xacts: RemoteItemStatus;
	scheduled: RemoteItemStatus;
	beancount: RemoteItemStatus;
}

const newest = (dates: (Date | null)[]): Date | null =>
	dates.reduce<Date | null>((a, d) => (d && (!a || d > a) ? d : a), null);

/** Needs no key and decrypts nothing. */
export async function fetchRemoteOverview(folder: Folder): Promise<RemoteOverview> {
	const deviceId = await getDeviceId();
	const ignoreReason = await loadIgnoreReasons();
	const [data, settings, xacts, scx] = await Promise.all(
		['data/', 'crdt/settings/', 'crdt/xacts/', 'crdt/scx/'].map((prefix) =>
			folder.files.list(prefix)
		)
	);

	// Only devices whose data would be merged count as "other devices".
	const crdt = (infos: RemoteObjectInfo[]): RemoteItemStatus => ({
		lastModified: newest(infos.map((i) => i.lastModified)),
		count: infos.length,
		otherDeviceModified: newest(
			infos
				.filter((i) => {
					const writer = deviceIdOfKey(i.key);
					return writer !== null && writer !== deviceId && !ignoreReason(writer);
				})
				.map((i) => i.lastModified)
		)
	});
	const files = data.filter((i) => i.key.startsWith(dataKey(FILES_PREFIX)));

	return {
		settings: crdt(settings),
		xacts: crdt(xacts),
		scheduled: crdt(scx),
		beancount: { lastModified: newest(files.map((i) => i.lastModified)), count: files.length }
	};
}
