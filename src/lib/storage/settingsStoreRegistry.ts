import db from '#lib/data/db';
import { MOVED_TO_DEVICE_KEYS } from '#lib/settings';
import type { CrdtSettingsStore } from './crdtSettingsStore';

/**
 * The shared settings store. Every consumer gets it through `getSettingsStore()`, which creates
 * it on first use, converts the settings an older version left behind, and hands out the same
 * store afterwards.
 */
let active: Promise<CrdtSettingsStore> | undefined;

export function getSettingsStore(): Promise<CrdtSettingsStore> {
	// A failed conversion is tried again at the next use.
	active ??= resolveStore().catch((e) => {
		active = undefined;
		throw e;
	});
	return active;
}

/** Replace the active store (e.g. in tests). */
export function setSettingsStore(store: CrdtSettingsStore): void {
	active = Promise.resolve(store);
}

async function resolveStore(): Promise<CrdtSettingsStore> {
	// Imported on demand: the store imports webdavAutoBackupService, which imports the settings.
	const { CrdtSettingsStore } = await import('./crdtSettingsStore');
	const store = new CrdtSettingsStore();
	await store.initialize();
	await convertTableSettings(store);
	return store;
}

/**
 * Moves the shared settings from the database table of older versions into the document. The
 * rows are removed only once the document is saved, so that an interrupted conversion is done
 * again. A setting the document has already is newer than its row.
 */
export async function convertTableSettings(store: CrdtSettingsStore): Promise<void> {
	const rows = (await db.settings.toArray()) as { key: string; value: unknown }[];
	if (rows.length === 0) return;
	const present = new Set((await store.entries()).map((s) => s.key));
	await store.put(
		rows
			.filter((row) => !present.has(row.key) && !MOVED_TO_DEVICE_KEYS.includes(row.key))
			.map(({ key, value }) => ({
				key,
				value: typeof value === 'string' ? value : JSON.stringify(value ?? null)
			}))
	);
	await db.settings.bulkDelete(rows.map((row) => row.key));
}
