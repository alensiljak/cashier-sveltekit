/**
 * "A forgotten key cannot be recovered. The device can be erased, credentials included, and set
 * up again. The key is never just cleared." (doc/backup.md#security-key)
 *
 * Erasing the device removes every saved credential, the security key and its hash included, so
 * that a new key can be set. The rest stays: addresses of connections, other device settings
 * (among them how far this device has numbered its uploads), and all data. The shared settings and
 * the transaction stores are destroyed separately (DestroyStoreDialog.svelte).
 */
import db from '#lib/data/db';
import { DeviceSettingKeys } from '#lib/settings';
import { removeCredentials } from '#lib/services/signOut';

export async function eraseDevice(): Promise<void> {
	await removeCredentials();
	await db.deviceSettings.delete(DeviceSettingKeys.securityKeyHash);
}
