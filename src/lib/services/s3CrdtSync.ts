/**
 * What only the S3 bucket's pages do with the CRDT stores: compaction. The syncing
 * itself is the same for every folder (see folder/crdtSync.ts).
 */
import type { DocKind } from '#lib/sync/ydocDevices';
import type { CompactResult } from '#lib/sync/deltaSync';
import { loadTrusted } from '#lib/sync/deltaSyncRegistry';
import { getScxStore } from '#lib/storage/scxStoreRegistry';
import type { S3Config } from './s3Config';
import { s3Folder } from './folder/folders';
import { CRDT_ITEMS, crdtSession, deltaSyncFor, kindOf } from './folder/crdtSync';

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
