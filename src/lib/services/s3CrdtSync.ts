/**
 * What only the S3 bucket's pages do with the CRDT stores: compaction and forgetting a device. The
 * syncing itself is the same for every folder (see folder/crdtSync.ts).
 */
import type { DocKind } from '#lib/sync/ydocDevices';
import type { CompactResult } from '#lib/sync/deltaSync';
import { loadTrusted } from '#lib/sync/deltaSyncRegistry';
import { getScxStore } from '#lib/storage/scxStoreRegistry';
import type { S3Config } from './s3Config';
import { deleteObject } from './s3Client';
import { s3Folder } from './folder/folders';
import { CRDT_ITEMS, crdtSession, deltaSyncFor, kindOf } from './folder/crdtSync';
import { manifestKey } from './folder/fileSession';

/**
 * Compacts the CRDT stores now, whether or not it is time: folds the uploaded changes into a
 * snapshot and deletes what that makes unnecessary. Resolves to what each store did; a store
 * that was not set up here is left out.
 */
export async function compactBucketNow(
	cfg: S3Config
): Promise<Partial<Record<DocKind, CompactResult | null>>> {
	const s = await crdtSession(s3Folder(cfg));
	const isActive = await loadTrusted();
	const results: Partial<Record<DocKind, CompactResult | null>> = {};
	for (const item of CRDT_ITEMS) {
		if (item === 'scheduled' && !(await (await getScxStore()).isInitialized())) continue;
		results[kindOf(item)] = await (
			await deltaSyncFor(s, item)
		).compactIfDue({
			isActive,
			force: true
		});
	}
	return results;
}

/**
 * Removes everything a device wrote to the bucket: its deltas, its legacy state files and its
 * manifest. Call it while the device is still trusted. What it wrote is merged here first and
 * published in a snapshot, so no other device loses a change that only its deltas held. Stops
 * with an error, deleting nothing for that store, when something could not be merged.
 */
export async function forgetBucketDevice(
	cfg: S3Config,
	deviceId: string
): Promise<{ deleted: number }> {
	const s = await crdtSession(s3Folder(cfg));
	let deleted = 0;
	for (const item of CRDT_ITEMS) {
		// A store this device never set up has nothing here to merge the other device's data into.
		if (item === 'scheduled' && !(await (await getScxStore()).isInitialized())) continue;
		deleted += (await (await deltaSyncFor(s, item)).forget(deviceId)).deleted;
	}
	await deleteObject(cfg, manifestKey(deviceId));
	return { deleted };
}
