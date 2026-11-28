/**
 * Destroys this device's copy of the shared settings: the records and their history. It affects
 * this device only. It starts a restore of the settings as they are in a backup, or a fresh copy
 * from sync.
 */
import { loadDisplaySettings } from '#lib/services/displaySettings';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { destroyLocalStore } from '#lib/sync/deltaSyncRegistry';

export async function destroySharedSettings(): Promise<void> {
	await destroyLocalStore('settings', await getSettingsStore());
	await loadDisplaySettings();
}
