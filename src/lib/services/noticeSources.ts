/**
 * The saved state behind the notification bell. Reads this device only, so it needs no connection,
 * and sets up no store.
 */
import db from '#lib/data/db';
import { loadMissingChanges } from '#lib/services/missingChanges';
import { emptySavedState, type SavedNoticeState } from '#lib/services/notices';
import { listPendingCleanUps } from '#lib/services/removal';
import { loadSignedOut } from '#lib/services/signOut';
import { getScxStore } from '#lib/storage/scxStoreRegistry';
import { formatDate } from '#lib/utils/dates';

async function countDue(): Promise<number> {
	const store = await getScxStore();
	if (!(await store.isInitialized())) return 0;
	const today = formatDate(new Date());
	return (await store.list()).filter((s) => s.nextDate && s.nextDate <= today).length;
}

const SOURCES: { [K in keyof SavedNoticeState]: () => Promise<SavedNoticeState[K]> } = {
	signedOut: async () => (await loadSignedOut()) ?? null,
	revocations: () => db.revocations.toArray(),
	introductions: () => db.introductions.toArray(),
	missing: loadMissingChanges,
	pendingRemovals: listPendingCleanUps,
	due: countDue
};

/** A source that cannot be read keeps what it had, and the others are still read. */
export async function loadSavedState(
	previous: SavedNoticeState = emptySavedState()
): Promise<SavedNoticeState> {
	const next: Record<string, unknown> = { ...previous };
	await Promise.all(
		Object.entries(SOURCES).map(async ([key, load]) => {
			try {
				next[key] = await load();
			} catch (e) {
				console.warn(`[notices] Could not read ${key}:`, e);
			}
		})
	);
	return next as unknown as SavedNoticeState;
}
