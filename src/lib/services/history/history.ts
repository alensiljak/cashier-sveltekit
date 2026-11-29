/**
 * The history: snapshots of the shared settings, the working set and the scheduled transactions
 * on this device (doc/backup.md#history). Each is a file in `.cashier/history/` in OPFS, in the
 * form of a saved file, named by its time and device. It is never changed; what can be is Keep,
 * saved beside the files.
 */
import * as Y from 'yjs';
import { CASHIER_DATA_DIR } from '#lib/constants';
import { decodeBackup } from '#lib/services/backup';
import { encodeSnapshot, type DataSection, type SnapshotInfo } from '#lib/services/backup/write';
import { fromBase64 } from '#lib/services/s3Crypto';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { OpfsRemoteStore } from '#lib/storage/opfsRemoteStore';
import type { RiskyOperation } from '#lib/storage/safetyHook';
import { getScxStore, subscribeScxStore } from '#lib/storage/scxStoreRegistry';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { getXactStore, subscribeXactStore } from '#lib/storage/xactStoreRegistry';
import type { RemoteStore } from '#lib/sync/remoteStore';
import { getDeviceId } from '#lib/sync/ydocDevices';
import { noteSnapshotsRemoved } from './copyState';
import { loadHistoryOptions } from './options';

export const HISTORY_DIR = `${CASHIER_DATA_DIR}/history`;
const KEEP_FILE = 'keep.json';
/** `<time>_<device id>.json.gz`; the time sorts as text. */
export const SNAPSHOT_NAME = /^\d{8}T\d{9}Z_.+\.json\.gz$/;
export const snapshotName = (createdAt: string, device: string) =>
	`${createdAt.replace(/[-:.]/g, '')}_${device}.json.gz`;

/** The time and device a snapshot's name encodes, without reading its content. */
export function parseSnapshotName(name: string): { createdAt: string; device: string } | null {
	const m = /^(\d{8})T(\d{9})Z_(.+)\.json\.gz$/.exec(name);
	if (!m) return null;
	const [, d, t, device] = m;
	const createdAt = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}.${t.slice(6, 9)}Z`;
	return { createdAt, device };
}
const DAY_MS = 24 * 60 * 60 * 1000;
/** How long after the last change the rules are checked, so that a run of changes counts once. */
const CHECK_DELAY_MS = 5000;

/** Why a snapshot was made: an automatic rule, the user, or an operation it came before. */
export type SnapshotReason = 'changes' | 'age' | 'manual' | RiskyOperation;

export interface Snapshot extends SnapshotInfo {
	reason: SnapshotReason;
	/** The file's name, which also identifies the snapshot. */
	name: string;
	/** Exempt from automatic removal. */
	keep: boolean;
	/** Made by this device. */
	own: boolean;
}

/** The sections of a snapshot, with the map of each store's document that holds its records. */
const SECTIONS: Record<DataSection, string> = {
	settings: 'settings',
	workingSet: 'xacts',
	scx: 'scx'
};
const SECTION_NAMES = Object.keys(SECTIONS) as DataSection[];

type States = Partial<Record<DataSection, Uint8Array>>;
/** Each record as text, per section. */
type Records = Record<DataSection, Map<string, string>>;

let files: RemoteStore = new OpfsRemoteStore(HISTORY_DIR);
/** What the files read so far say about themselves; a file never changes. */
const infos = new Map<string, SnapshotInfo>();
/** The records of the snapshot last compared with. */
let compared: { name: string; records: Records } | undefined;

/** Where the history is kept; for tests. */
export function setHistoryFiles(store: RemoteStore): void {
	files = store;
	infos.clear();
	compared = undefined;
}

// --- one at a time ---

let queue: Promise<unknown> = Promise.resolve();

/** One at a time, across tabs too, or two checks could each make the same snapshot. */
function serial<T>(task: () => Promise<T>): Promise<T> {
	const locked = (): Promise<T> =>
		globalThis.navigator?.locks
			? (navigator.locks.request('cashier-history', task) as Promise<T>)
			: task();
	const run = queue.then(locked);
	queue = run.catch(() => undefined);
	return run;
}

// --- the data now ---

/** The stores that exist on this device. Looking must not set one up (see `isInitialized`). */
async function existingStores() {
	const stores = {
		settings: await getSettingsStore(),
		workingSet: await getXactStore(),
		scx: await getScxStore()
	};
	const result: [DataSection, (typeof stores)[DataSection]][] = [];
	for (const section of SECTION_NAMES) {
		const store = stores[section];
		if (await store.isInitialized()) result.push([section, store]);
	}
	return result;
}

function recordsOf(states: States): Records {
	const records = {} as Records;
	for (const section of SECTION_NAMES) {
		records[section] = new Map();
		const state = states[section];
		if (!state) continue;
		const doc = new Y.Doc();
		try {
			Y.applyUpdate(doc, state);
			for (const [id, record] of doc.getMap<unknown>(SECTIONS[section])) {
				records[section].set(id, JSON.stringify(record));
			}
		} finally {
			doc.destroy();
		}
	}
	return records;
}

/**
 * What a snapshot made now would hold. A store that never held anything is left out, and so are
 * shared settings without a record: a restore refuses an empty list of them.
 */
async function currentData() {
	const states: States = {};
	for (const [section, store] of await existingStores()) {
		if (!(await store.hasHistory())) continue;
		if (section === 'settings' && (await store.recordCount()) === 0) continue;
		states[section] = await store.exportState();
	}
	const records = recordsOf(states);
	const total = SECTION_NAMES.reduce((n, section) => n + records[section].size, 0);
	return { states, records, total };
}

type CurrentData = Awaited<ReturnType<typeof currentData>>;

/** How many records were added, edited or deleted from `before` to `after`. */
function countChanged(before: Records, after: Records): number {
	let changed = 0;
	for (const section of SECTION_NAMES) {
		for (const [id, record] of after[section]) {
			if (before[section].get(id) !== record) changed++;
		}
		for (const id of before[section].keys()) {
			if (!after[section].has(id)) changed++;
		}
	}
	return changed;
}

// --- the files ---

/** A snapshot's file as it is saved here, or null when it is gone. */
export async function snapshotFile(name: string): Promise<Uint8Array<ArrayBuffer> | null> {
	return (await files.get(name)) as Uint8Array<ArrayBuffer> | null;
}

/** The snapshot's decoded JSON text, for opening it as a source (`services/source.ts`). */
export async function snapshotContent(name: string): Promise<string> {
	const bytes = await files.get(name);
	if (!bytes) throw new Error(`The snapshot ${name} is gone`);
	return (await decodeBackup(bytes as Uint8Array<ArrayBuffer>)).content;
}

async function readContent(name: string): Promise<Record<string, unknown>> {
	return JSON.parse(await snapshotContent(name)) as Record<string, unknown>;
}

async function infoOf(name: string): Promise<SnapshotInfo> {
	let info = infos.get(name);
	if (!info) {
		info = (await readContent(name)).snapshot as SnapshotInfo | undefined;
		if (!info?.createdAt || !info.counts) throw new Error(`${name} is not a snapshot`);
		infos.set(name, info);
	}
	return info;
}

/** What the user changed about Keep, by snapshot name. */
async function readKeep(): Promise<Record<string, boolean>> {
	const bytes = await files.get(KEEP_FILE);
	if (!bytes) return {};
	try {
		return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, boolean>;
	} catch {
		// Rather than remove what may have been marked, nothing can be told: see `prune`.
		throw new Error('The list of kept snapshots is damaged');
	}
}

const writeKeep = (keep: Record<string, boolean>) =>
	files.put(KEEP_FILE, new TextEncoder().encode(JSON.stringify(keep)));

async function ownIds(): Promise<Set<string>> {
	const previous = await deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId);
	return new Set([await getDeviceId(), ...(previous ? [previous] : [])]);
}

/** The snapshots on this device, newest first. A file that cannot be read is left out. */
export async function listSnapshots(): Promise<Snapshot[]> {
	const names = (await files.list(''))
		.map((object) => object.key)
		.filter((key) => SNAPSHOT_NAME.test(key))
		.sort()
		.reverse();
	const [keep, own] = await Promise.all([readKeep().catch(() => null), ownIds()]);
	const result: Snapshot[] = [];
	for (const name of names) {
		try {
			const info = (await infoOf(name)) as SnapshotInfo & { reason: SnapshotReason };
			result.push({
				...info,
				name,
				// Initially on for those made by hand.
				keep: keep?.[name] ?? info.reason === 'manual',
				own: own.has(info.device)
			});
		} catch (e) {
			console.warn(`[history] Could not read ${name}:`, e);
		}
	}
	return result;
}

/** This device's latest snapshot that can be read. */
const latestOwn = async () => (await listSnapshots()).find((s) => s.own);

async function recordsOfSnapshot(name: string): Promise<Records> {
	if (compared?.name !== name) {
		const content = await readContent(name);
		const states: States = {};
		for (const section of SECTION_NAMES) {
			const state = content[section];
			if (typeof state === 'string') states[section] = fromBase64(state);
		}
		compared = { name, records: recordsOf(states) };
	}
	return compared.records;
}

/** Records changed since `snapshot`; without one, every record counts. */
async function changedSince(snapshot: Snapshot | undefined, data: CurrentData): Promise<number> {
	return countChanged(
		snapshot ? await recordsOfSnapshot(snapshot.name) : recordsOf({}),
		data.records
	);
}

/** Removes this device's oldest snapshots beyond the limit, apart from the kept ones. */
async function prune(): Promise<void> {
	const { limit } = await loadHistoryOptions();
	// Throws when Keep cannot be told: nothing is removed then.
	const keep = await readKeep();
	const removable = (await listSnapshots()).filter((s) => s.own && !s.keep);
	const removed = removable.slice(limit).map((s) => s.name);
	for (const name of removed) {
		await files.delete(name);
		infos.delete(name);
		delete keep[name];
		// One at a time, so that a copy is not forgotten when a later removal fails.
		await noteSnapshotsRemoved([name]);
	}
	if (removed.length) await writeKeep(keep);
}

/** Saves `data` as a new snapshot. Throws unless it is saved for certain. */
async function save(reason: SnapshotReason, data: CurrentData, now: Date): Promise<string> {
	const device = await getDeviceId();
	const counts = Object.fromEntries(
		SECTION_NAMES.map((section) => [section, data.records[section].size])
	) as SnapshotInfo['counts'];

	// A name that is taken (two in the same millisecond) gets the next millisecond.
	for (let time = now.getTime(); ; time++) {
		const createdAt = new Date(time).toISOString();
		const name = snapshotName(createdAt, device);
		const info: SnapshotInfo = { createdAt, device, reason, counts };
		const bytes = await encodeSnapshot(info, data.states);
		if (!(await files.put(name, bytes, { onlyIfAbsent: true }))) continue;
		// Not every failure to write to OPFS is reported, so it is read back.
		const saved = await files.get(name);
		if (!saved || saved.length !== bytes.length || saved.some((b, i) => b !== bytes[i])) {
			throw new Error('The snapshot was not saved completely');
		}
		infos.set(name, info);
		compared = { name, records: data.records };
		// The snapshot is saved: a failed clean-up is no reason to say it is not.
		await prune().catch((e) => console.warn('[history] Could not remove old snapshots:', e));
		await deviceSettings.delete(DeviceSettingKeys.historyFirstDataAt);
		for (const listener of listeners) listener();
		return name;
	}
}

// --- making snapshots ---

/** Makes an automatic snapshot if one is due. Returns its name, or null. */
export function checkHistory(now = new Date()): Promise<string | null> {
	return serial(async () => {
		const options = await loadHistoryOptions();
		if (!options.automatic) return null;
		const data = await currentData();
		if (data.total === 0) return null;
		const latest = await latestOwn();
		const changed = await changedSince(latest, data);
		if (changed === 0) return null;
		if (changed >= options.changes) return save('changes', data, now);

		let since = latest?.createdAt;
		if (!since) {
			since = (await deviceSettings.get<string>(DeviceSettingKeys.historyFirstDataAt)) ?? undefined;
			if (!since) {
				await deviceSettings.set(DeviceSettingKeys.historyFirstDataAt, now.toISOString());
				return null;
			}
		}
		return now.getTime() - Date.parse(since) >= options.days * DAY_MS
			? save('age', data, now)
			: null;
	});
}

/** **Save snapshot now.** Returns the name, or null when there is no data to save. */
export function saveSnapshotNow(now = new Date()): Promise<string | null> {
	return serial(async () => {
		const data = await currentData();
		return data.total === 0 ? null : save('manual', data, now);
	});
}

/**
 * The safety snapshot before an operation. None is made when there is nothing to protect, or the
 * latest snapshot holds the same records. Throws when one is needed and cannot be saved, so that
 * the operation does not go ahead.
 */
export function safetySnapshot(
	operation: RiskyOperation,
	now = new Date()
): Promise<string | null> {
	return serial(async () => {
		try {
			if (!(await loadHistoryOptions()).safety) return null;
			const data = await currentData();
			if (data.total === 0) return null;
			// A latest snapshot that cannot be compared with protects nothing.
			const latest = await latestOwn();
			if (latest && (await changedSince(latest, data).catch(() => 1)) === 0) return null;
			return await save(operation, data, now);
		} catch (e) {
			throw new Error(
				`The safety snapshot could not be saved, so nothing was changed: ${e instanceof Error ? e.message : e}. Safety snapshots can be turned off on the History page.`
			);
		}
	});
}

/** Sets Keep. Only for this device's own snapshots: no other device removes them. */
export function setKeep(name: string, keep: boolean): Promise<void> {
	return serial(async () => {
		const all = await readKeep();
		await writeKeep({ ...all, [name]: keep });
	});
}

// --- when ---

const listeners = new Set<() => void>();

/** Calls `callback` after a snapshot was made. Returns the unsubscribe function. */
export function onSnapshotSaved(callback: () => void): () => void {
	listeners.add(callback);
	return () => listeners.delete(callback);
}

/**
 * Checks the rules now, which is when the app starts, and after changes, whether made here or
 * brought in by a sync. There is no check on a timer.
 *
 * @returns Stops watching.
 */
export function watchHistory(): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let stopped = false;
	const check = () =>
		void checkHistory().catch((e) =>
			console.warn('[history] Could not make an automatic snapshot:', e)
		);
	const changed = () => {
		clearTimeout(timer);
		timer = setTimeout(check, CHECK_DELAY_MS);
	};

	const unsubscribe = [subscribeXactStore(changed), subscribeScxStore(changed)];
	void getSettingsStore().then((store) => {
		if (!stopped) unsubscribe.push(store.subscribe(changed));
	});
	check();

	return () => {
		stopped = true;
		clearTimeout(timer);
		for (const stop of unsubscribe) stop();
	};
}
