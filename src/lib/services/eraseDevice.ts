/**
 * "A forgotten key cannot be recovered. The device can be erased, credentials included, and set
 * up again. The key is never just cleared." (doc/backup.md#security-key)
 *
 * Erasing the device deletes every device setting, the security key and its hash included. It
 * does not touch the shared settings or the transaction stores: those are destroyed separately
 * (DestroyStoreDialog.svelte), and the design never erases them as a side effect of this.
 */
import db from '#lib/data/db';

export async function eraseDevice(): Promise<void> {
	await db.deviceSettings.clear();
}
