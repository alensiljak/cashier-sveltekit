/**
 * The operations a source goes through (doc/backup.md#the-operations), for its three CRDT
 * sections: Initialize, Partial restore and Full restore. Sync is delta sync, elsewhere. A file's
 * This device and credentials, and loading several sections at once onto a device without data,
 * go through `backup/apply.ts`'s `applyBackup`.
 *
 * Each section's own store is fetched inside a `switch` on `section`, not through a shared
 * generic helper: the stores' record types differ, and a Yjs `Y.Map`'s event handler type is
 * contravariant in it, so a single `CrdtDocStore<R>`-typed variable cannot hold any of them.
 *
 * `sourceChanges` compares the source's and this device's records directly, as plain values, not
 * through a Yjs merge: two independently made documents' conflicting writes to the same record
 * have no one deterministic "merge" outcome (Yjs breaks the tie by client ID, which is otherwise
 * arbitrary — see `CrdtSettingsStore`'s own meeting/question for why that is not good enough for
 * the shared settings either). The browser's "how does the source differ" and partial restore's
 * "write exactly this" both need the source's own value, not a merge's.
 */
import * as Y from 'yjs';
import type { StoredSetting } from './backup/model';
import type { DataSection } from './backup/write';
import { loadDisplaySettings } from './displaySettings';
import { applyBackup, previewPeers, type RestoreResult, type StoreOutcome } from './backup/apply';
import type { BackupSection } from './backup/model';
import { destroySharedSettings } from './destroySettings';
import { getReadyScxStore } from './scxService';
import { holdsSection, type SourceInfo } from './sourceInfo';
import type { ScheduledTransaction } from '#lib/data/model';
import { REMOTE_ORIGIN, type RecordChange } from '#lib/storage/crdtDocStore';
import { beforeRiskyOperation } from '#lib/storage/safetyHook';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { getXactStore } from '#lib/storage/xactStoreRegistry';
import { askAboutSettings } from '#lib/sync/settingsQuestion';
import { destroyLocalStore } from '#lib/sync/deltaSyncRegistry';

const NOTHING: StoreOutcome = { added: 0, changed: 0, deleted: 0 };

function countChanges(changes: { action: 'add' | 'update' | 'delete' }[]): StoreOutcome {
	const count = (action: string) => changes.filter((c) => c.action === action).length;
	return { added: count('add'), changed: count('update'), deleted: count('delete') };
}

const RECORDS_KEY: Record<DataSection, string> = {
	settings: 'settings',
	workingSet: 'xacts',
	scx: 'scx'
};

/** The records a section's raw Yjs state holds, by ID. Tombstoned (deleted) records are not in it. */
function decodeState(section: DataSection, state: Uint8Array): Map<string, unknown> {
	const doc = new Y.Doc();
	try {
		Y.applyUpdate(doc, state);
		return new Map(doc.getMap<unknown>(RECORDS_KEY[section]));
	} finally {
		doc.destroy();
	}
}

/** `section`'s current state on this device, for comparing with a source. */
async function currentState(section: DataSection): Promise<Uint8Array> {
	switch (section) {
		case 'settings':
			return (await getSettingsStore()).exportState();
		case 'workingSet':
			return (await getXactStore()).exportState();
		case 'scx':
			return (await getReadyScxStore()).exportState();
	}
}

/** The changes that turn `before`'s records into `after`'s, by plain comparison. */
function diffRecords(
	before: Map<string, unknown>,
	after: Map<string, unknown>
): RecordChange<unknown>[] {
	const changes: RecordChange<unknown>[] = [];
	for (const [id, a] of after) {
		const b = before.get(id);
		if (b === undefined) changes.push({ id, action: 'add', after: a });
		else if (JSON.stringify(b) !== JSON.stringify(a)) {
			changes.push({ id, action: 'update', before: b, after: a });
		}
	}
	for (const [id, b] of before) {
		if (!after.has(id)) changes.push({ id, action: 'delete', before: b });
	}
	return changes;
}

/** Merges `state` into `section`'s store, as Initialize and Full restore both do. */
async function importInto(
	section: DataSection,
	state: Uint8Array
): Promise<RecordChange<unknown>[]> {
	switch (section) {
		case 'settings':
			return (await getSettingsStore()).importState(state);
		case 'workingSet':
			return (await getXactStore()).importState(state);
		case 'scx':
			return (await getReadyScxStore()).importState(state);
	}
}

/**
 * Writes the chosen records' value as new local changes, as partial restore does. `upserts`'
 * values come from `sourceChanges`'s `after`, decoded from the very same store's record type, so
 * the cast is safe.
 */
async function writeInto(
	section: Exclude<DataSection, 'settings'>,
	upserts: Map<string, unknown>,
	deletes: string[]
): Promise<void> {
	if (section === 'workingSet') {
		await (await getXactStore()).writeRecords(upserts as Map<string, never>, deletes);
	} else {
		await (await getReadyScxStore()).writeRecords(upserts as Map<string, never>, deletes);
	}
}

/** The key a list entry goes by in the browser. Entries of older lists may have no ID. */
function listKey(scx: ScheduledTransaction, list: ScheduledTransaction[]): string {
	return scx.id ? String(scx.id) : `list-entry-${list.indexOf(scx)}`;
}

/**
 * How a list of shared settings (older files) differs from this device. A list adds and overwrites,
 * and says nothing about the settings it does not have.
 */
async function settingsListChanges(list: StoredSetting[]): Promise<RecordChange<unknown>[]> {
	const local = new Map((await (await getSettingsStore()).entries()).map((s) => [s.key, s]));
	return list.flatMap((after): RecordChange<unknown>[] => {
		const before = local.get(after.key);
		if (!before) return [{ id: after.key, action: 'add', after }];
		if (before.value === after.value) return [];
		return [{ id: after.key, action: 'update', before, after }];
	});
}

/** What the browser shows for `section`: how the source's records differ from this device now. */
export async function sourceChanges(
	section: DataSection,
	source: SourceInfo
): Promise<RecordChange<unknown>[]> {
	const state = source.states[section];
	if (state)
		return diffRecords(
			decodeState(section, await currentState(section)),
			decodeState(section, state)
		);
	if (section === 'settings' && source.settingsList) {
		return settingsListChanges(source.settingsList);
	}
	const list = source.scxList;
	if (section === 'scx' && list) {
		const store = await getReadyScxStore();
		// A list says nothing about the records it does not have, so none shows as deleted.
		return [
			...(await store.missingFrom(list)).map((scx): RecordChange<unknown> => ({
				id: listKey(scx, list),
				action: 'add',
				after: scx
			})),
			...(await store.changedBy(list)).map((change): RecordChange<unknown> => ({
				...change,
				action: 'update'
			}))
		];
	}
	return [];
}

/** Partial restore: writes the chosen records' value in the source as new local changes. */
export async function applyPartialRestore(
	section: DataSection,
	source: SourceInfo,
	chosenIds: ReadonlySet<string>
): Promise<StoreOutcome> {
	const changes = (await sourceChanges(section, source)).filter((c) => chosenIds.has(c.id));
	if (changes.length === 0) return NOTHING;
	// Before anything is written.
	await beforeRiskyOperation('restore');
	const upserts = new Map(changes.filter((c) => c.action !== 'delete').map((c) => [c.id, c.after]));
	const deletes = changes.filter((c) => c.action === 'delete').map((c) => c.id);
	if (section === 'settings') {
		const settings = await getSettingsStore();
		await settings.put([...upserts.values()] as StoredSetting[]);
		for (const id of deletes) await settings.remove(id);
		await loadDisplaySettings();
	} else if (section === 'scx' && !source.states.scx) {
		// An entry of a list is added, or overwrites the record with its ID.
		await (await getReadyScxStore()).addMany([...upserts.values()] as ScheduledTransaction[]);
	} else {
		await writeInto(section, upserts, deletes);
	}
	return countChanges(changes);
}

/**
 * Full restore: destroys the local store (with its safety snapshot), then loads the source. A
 * source that does not hold the section is refused, as it would only destroy.
 */
export async function applyFullRestore(section: DataSection, source: SourceInfo): Promise<void> {
	const state = source.states[section];
	if (!holdsSection(source, section)) throw new Error('The source does not hold this data');
	if (section === 'settings') {
		await destroySharedSettings();
		const settings = await getSettingsStore();
		if (state) await settings.importState(state);
		else await settings.put(source.settingsList!);
		await loadDisplaySettings();
		return;
	}
	if (section === 'workingSet') {
		const store = await getXactStore();
		await destroyLocalStore('xacts', store);
		await store.importState(state!);
		return;
	}
	const store = await getReadyScxStore();
	await destroyLocalStore('scx', store);
	if (state) await store.importState(state);
	else await store.addMany(source.scxList!);
}

/**
 * Initialize: a safe merge. For the shared settings, asks first (`sync/settingsQuestion.ts`) when
 * the two documents were made separately, instead of merging right away.
 */
export async function applyInitialize(
	section: DataSection,
	source: SourceInfo
): Promise<StoreOutcome> {
	const state = source.states[section];
	if (!state) {
		if (section === 'scx' && source.scxList) {
			const added = await (await getReadyScxStore()).addMissing(source.scxList);
			return { ...NOTHING, added: added.length };
		}
		if (section === 'settings' && source.settingsList) {
			const changes = await settingsListChanges(source.settingsList);
			await (await getSettingsStore()).put(source.settingsList);
			await loadDisplaySettings();
			return countChanges(changes);
		}
		return NOTHING;
	}
	if (section === 'settings') {
		const settings = await getSettingsStore();
		const meeting = await settings.meeting([state]);
		if (meeting) {
			askAboutSettings({ source: source.label, meeting, origin: REMOTE_ORIGIN });
			return NOTHING;
		}
	}
	const outcome = countChanges(await importInto(section, state));
	if (section === 'settings') await loadDisplaySettings();
	return outcome;
}

/** Whether none of the three synced stores has ever held anything, as on a new device. */
export async function deviceHasNoData(): Promise<boolean> {
	const stores = [await getSettingsStore(), await getXactStore(), await getReadyScxStore()];
	return (await Promise.all(stores.map((s) => s.hasHistory()))).every((has) => !has);
}

/**
 * Initialize all: loads the chosen sections of a source at once, onto a device without data. A
 * file or snapshot goes through the restore of its whole content, This device and the credentials
 * included: with nothing here, its merge is a plain load.
 */
export async function applyInitializeAll(
	source: SourceInfo,
	sections: BackupSection[],
	secretsPassphrase?: string
): Promise<RestoreResult> {
	// Looked at again: sync may have brought data since the button was shown.
	if (!(await deviceHasNoData())) {
		throw new Error('This device has data now. Restore section by section instead.');
	}
	if (source.full) return applyBackup(source.full, { sections, secretsPassphrase });
	const result: RestoreResult = { restored: [], secrets: 'none', missing: [], stores: {} };
	for (const section of ['settings', 'workingSet', 'scx'] as const) {
		if (!sections.includes(section) || !holdsSection(source, section)) continue;
		const outcome = await applyInitialize(section, source);
		if (section !== 'settings') result.stores[section] = outcome;
		result.restored.push(section);
	}
	return result;
}

/** Restores a file's This device and credentials, whatever else this device holds. */
export async function applyDeviceRestore(
	source: SourceInfo,
	sections: BackupSection[],
	secretsPassphrase?: string
): Promise<RestoreResult> {
	if (!source.full) throw new Error('Only a file holds This device and credentials');
	return applyBackup(source.full, {
		sections: sections.filter((s) => s === 'device' || s === 'credentials'),
		secretsPassphrase
	});
}

/** How many trusted devices restoring This device from `source` would add. */
export async function previewRestoredPeers(source: SourceInfo): Promise<number> {
	return source.full ? previewPeers(source.full) : 0;
}
