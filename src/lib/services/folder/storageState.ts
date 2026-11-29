/**
 * What this device remembers about the storage of a channel, and discarding everything it saved
 * about syncing with it.
 */
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { copyStateKey } from '#lib/services/history/copyState';

export interface StorageState {
	/** The storage this device has used here; another one has replaced it when this differs. */
	storageId?: string;
	/** The key it had then; null when its files were readable. Absent when never used. */
	keyId?: string | null;
	/** The security key was replaced here: the previous one, until this storage is converted. */
	rekeyFrom?: string;
	/** This device is converting the storage: the passphrases it converts from and to. */
	converting?: { from: string | null; to: string | null };
}

const stateKey = (folderId: string) => `${DeviceSettingKeys.storageState}:${folderId}` as const;

export async function loadStorageState(folderId: string): Promise<StorageState> {
	return (await deviceSettings.get<StorageState>(stateKey(folderId))) ?? {};
}

/** Changes the given fields; a field set to undefined is removed. */
export async function updateStorageState(
	folderId: string,
	changes: Partial<StorageState>
): Promise<void> {
	await deviceSettings.set(stateKey(folderId), {
		...(await loadStorageState(folderId)),
		...changes
	});
}

/**
 * Discards the saved sync and upload progress for a channel's storage, so that the app does not
 * think the data is there already: the delta-sync progress, what was last synced of each
 * Beancount file, which history snapshots were uploaded, and what was announced there. The next
 * sync starts from the beginning.
 */
export async function discardProgress(folder: {
	id: string;
	channel: 's3' | 'webdav';
}): Promise<void> {
	// Imported on demand: these pull in the store registries, which import the settings.
	const { discardRemoteProgress } = await import('#lib/sync/deltaSyncRegistry');
	const { forgetAnnouncement } = await import('#lib/sync/deviceRecords');
	const { forgetRevocationRun } = await import('#lib/sync/revocations');
	await discardRemoteProgress(folder.id);
	forgetAnnouncement(folder.id);
	forgetRevocationRun(folder.id);
	const keys =
		folder.channel === 's3'
			? [DeviceSettingKeys.s3SyncBase, DeviceSettingKeys.s3SyncEquiv, DeviceSettingKeys.s3LastSync]
			: [DeviceSettingKeys.webdavSyncBase, DeviceSettingKeys.webdavSyncEquiv];
	for (const key of keys) await deviceSettings.delete(key);
	await deviceSettings.delete(copyStateKey(folder.id));
}
