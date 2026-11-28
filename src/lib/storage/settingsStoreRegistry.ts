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
	reloadOnChange(store);
	// Start capturing changes for the remote storage right away; see attachConfiguredRemotes.
	void import('#lib/sync/deltaSyncRegistry').then((m) =>
		m.attachConfiguredRemotes('settings', store)
	);
	return store;
}

/**
 * Loads the settings kept in memory again when changes come in: merged from a sync, or made in
 * another tab. What this app writes itself is looked after where it is written.
 */
function reloadOnChange(store: CrdtSettingsStore): void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	store.onUpdate((_update, origin) => {
		// A merge or another tab has a text origin; the load from the database does not.
		if (typeof origin !== 'string') return;
		clearTimeout(timer);
		timer = setTimeout(() => {
			void import('#lib/services/displaySettings')
				.then((m) => m.loadDisplaySettings())
				.catch((e) => console.warn('[settings] Could not reload the display settings:', e));
		}, 100);
	});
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
