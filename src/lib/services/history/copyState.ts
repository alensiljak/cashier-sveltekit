/**
 * What this device saved about the copies of its snapshots, for each channel's folder: which it
 * has uploaded, and which of those it has removed since, so that their copies go too. A device
 * removes only the copies it is told to here: a history that was lost must not take its copies
 * with it.
 */
import db from '#lib/data/db';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';

export interface CopyState {
	/** Snapshots uploaded to the folder, by name. One of them is not uploaded again. */
	uploaded: string[];
	/** Uploaded ones that were removed here, whose copies are still to be removed. */
	remove: string[];
}

export const copyStateKey = (folderId: string) =>
	`${DeviceSettingKeys.historyCopies}:${folderId}` as const;

export async function loadCopyState(folderId: string): Promise<CopyState> {
	const saved = await deviceSettings.get<CopyState>(copyStateKey(folderId));
	return { uploaded: saved?.uploaded ?? [], remove: saved?.remove ?? [] };
}

let queue: Promise<unknown> = Promise.resolve();

/** Reads and writes one at a time, across tabs too, so that no change is lost. */
function serial<T>(task: () => Promise<T>): Promise<T> {
	const locked = (): Promise<T> =>
		globalThis.navigator?.locks
			? (navigator.locks.request('cashier-history-copies', task) as Promise<T>)
			: task();
	const run = queue.then(locked);
	queue = run.catch(() => undefined);
	return run;
}

export function updateCopyState(
	folderId: string,
	change: (state: CopyState) => CopyState | Promise<CopyState>
): Promise<void> {
	return serial(async () => {
		await deviceSettings.set(copyStateKey(folderId), await change(await loadCopyState(folderId)));
	});
}

/** Snapshots were removed on this device: the copies of those uploaded are to be removed too. */
export async function noteSnapshotsRemoved(names: string[]): Promise<void> {
	if (!names.length) return;
	const prefix = copyStateKey('');
	// Only the names of the settings are read, not their values.
	const keys = await db.deviceSettings.where('key').startsWith(prefix).primaryKeys();
	for (const key of keys) {
		await updateCopyState(String(key).slice(prefix.length), ({ uploaded, remove }) => ({
			uploaded: uploaded.filter((name) => !names.includes(name)),
			remove: [...remove, ...uploaded.filter((name) => names.includes(name))]
		}));
	}
}
