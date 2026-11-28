import { ulid } from 'ulid';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { stateAfterDestroy, type DeltaState, type DeltaStateStorage } from './deltaSync';
import type { DocKind } from './ydocDevices';

const epochKey = (kind: DocKind) => `${DeviceSettingKeys.deltaSyncEpoch}:${kind}` as const;

/**
 * Records that the local store of `kind` is being destroyed. From now on, progress saved before
 * does not count for any bucket (see `stateAfterDestroy`). One write covers them all, also a
 * bucket that has no saved progress, and progress that is saved late.
 */
export async function markStoreDestroyed(kind: DocKind): Promise<void> {
	await deviceSettings.set(epochKey(kind), ulid());
}

/**
 * Discards what was saved about syncing a store with one bucket, whose storage was initialized
 * anew or chosen again. What follows is like the sync after a destroy: everything is applied, this
 * device's own uploads included, and all it holds is uploaded. The numbering of its deltas starts
 * at 1, as the others expect in new storage; in storage that has some, it goes on after them.
 */
export async function resetRemoteProgress(kind: DocKind, bucketId: string): Promise<void> {
	const key = `${DeviceSettingKeys.deltaSyncState}:${kind}:${bucketId}` as const;
	if ((await deviceSettings.get<DeltaState>(key)) === null) return;
	const epoch = (await deviceSettings.get<string>(epochKey(kind))) ?? '';
	await deviceSettings.set(key, stateAfterDestroy(null, epoch));
}

/**
 * Keeps a store's delta-sync progress in the device settings (IndexedDB). It is per bucket:
 * what was applied from one bucket says nothing about another.
 */
export function deviceSettingsStateStorage(kind: DocKind, bucketId: string): DeltaStateStorage {
	const key = `${DeviceSettingKeys.deltaSyncState}:${kind}:${bucketId}` as const;
	return {
		load: async () => {
			const saved = await deviceSettings.get<DeltaState>(key);
			const epoch = await deviceSettings.get<string>(epochKey(kind));
			return epoch && saved?.epoch !== epoch ? stateAfterDestroy(saved, epoch) : saved;
		},
		save: (state) => deviceSettings.set(key, state)
	};
}
