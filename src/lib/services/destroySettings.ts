/**
 * Destroys this device's copy of the shared settings: the records and their history. It affects
 * this device only. It starts a restore of the settings as they are in a backup, or a fresh copy
 * from sync.
 */
import { loadDisplaySettings } from '#lib/services/displaySettings';
import { SETTINGS_PATH } from '#lib/services/s3Session';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';

export async function destroySharedSettings(): Promise<void> {
	await (await getSettingsStore()).destroy();

	// What file sync last saw of the settings no longer says anything about this device. Kept, it
	// would take the missing settings for a change made here.
	for (const key of [DeviceSettingKeys.s3SyncBase, DeviceSettingKeys.s3SyncEquiv]) {
		const saved = await deviceSettings.get<Record<string, unknown>>(key);
		if (!saved || !(SETTINGS_PATH in saved)) continue;
		delete saved[SETTINGS_PATH];
		await deviceSettings.set(key, saved);
	}
	await loadDisplaySettings();
}
