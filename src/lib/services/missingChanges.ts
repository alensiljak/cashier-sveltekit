/**
 * Changes that sync found missing in a channel's storage (see `DeltaState.missing` and `waiting`
 * in sync/deltaSync.ts), for telling the user. Read from the saved sync progress, so it needs no
 * connection. An entry is gone once a sync finds its changes, or the user dismisses it.
 */
import db from '#lib/data/db';
import { DOC_KINDS } from '#lib/sync/deltaSync';
import { deviceSettingsStateStorage } from '#lib/sync/deltaStateStorage';
import {
	configuredRemoteIds,
	dismissMissing,
	loadIgnoreReasons
} from '#lib/sync/deltaSyncRegistry';
import { peerOf } from '#lib/sync/identityMigration';
import { getDeviceId, type DocKind } from '#lib/sync/ydocDevices';

export interface MissingChanges {
	remoteId: string;
	channel: 's3' | 'webdav';
	/** The device that wrote them. */
	deviceId: string;
	/** What this device calls it. */
	name: string;
	/** The stores concerned. */
	kinds: DocKind[];
	/**
	 * `waiting`: later changes cannot be applied without the missing ones. Otherwise everything
	 * else is applied, and the user may dismiss it.
	 */
	waiting: boolean;
}

export async function loadMissingChanges(): Promise<MissingChanges[]> {
	const [remoteIds, ignored, peers, me] = await Promise.all([
		configuredRemoteIds(),
		loadIgnoreReasons(),
		db.peers.toArray(),
		getDeviceId()
	]);
	const found = new Map<string, MissingChanges>();
	for (const remoteId of remoteIds) {
		for (const kind of DOC_KINDS) {
			const state = await deviceSettingsStateStorage(kind, remoteId).load();
			if (!state) continue;
			const add = (deviceId: string, waiting: boolean) => {
				if (deviceId === me || ignored(deviceId)) return;
				const key = `${remoteId}|${deviceId}|${waiting}`;
				const entry: MissingChanges = found.get(key) ?? {
					remoteId,
					channel: remoteId.startsWith('webdav|') ? 'webdav' : 's3',
					deviceId,
					name: peerOf(peers, deviceId)?.name ?? '',
					kinds: [],
					waiting
				};
				if (!entry.kinds.includes(kind)) entry.kinds.push(kind);
				found.set(key, entry);
			};
			for (const [deviceId, ranges] of Object.entries(state.missing ?? {})) {
				if (ranges.some((r) => !r.quiet)) add(deviceId, false);
			}
			for (const deviceId of Object.keys(state.waiting ?? {})) add(deviceId, true);
		}
	}
	return [...found.values()];
}

export async function dismissMissingChanges(entry: MissingChanges): Promise<void> {
	for (const kind of entry.kinds) await dismissMissing(kind, entry.remoteId, entry.deviceId);
}
