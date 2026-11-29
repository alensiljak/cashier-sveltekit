/**
 * The operations a source goes through (doc/backup.md#the-operations), for its three CRDT
 * sections: Initialize, Partial restore and Full restore. Sync is delta sync, elsewhere. A file or
 * snapshot's This device and credentials keep going through `backup/apply.ts`'s `applyBackup`.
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
import type { StoreOutcome } from './backup/apply';
import { destroySharedSettings } from './destroySettings';
import { getReadyScxStore } from './scxService';
import type { SourceInfo } from './source';
import { REMOTE_ORIGIN, type RecordChange } from '#lib/storage/crdtDocStore';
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
	if (section === 'scx' && source.scxList) {
		const missing = await (await getReadyScxStore()).missingFrom(source.scxList);
		// A legacy list has no history: each entry only ever shows as something to add.
		return missing.map((scx, i) => ({ id: String(scx.id ?? i), action: 'add', after: scx }));
	}
	return [];
}

/** Partial restore: writes the chosen records' value in the source as new local changes. */
export async function applyPartialRestore(
	section: DataSection,
	source: SourceInfo,
	chosenIds: ReadonlySet<string>
): Promise<StoreOutcome> {
	if (section === 'scx' && !source.states.scx && source.scxList) {
		const chosen = source.scxList.filter((scx, i) => chosenIds.has(String(scx.id ?? i)));
		const added = await (await getReadyScxStore()).addMany(chosen);
		return { ...NOTHING, added: added.length };
	}
	const changes = (await sourceChanges(section, source)).filter((c) => chosenIds.has(c.id));
	if (changes.length === 0) return NOTHING;
	const upserts = new Map(changes.filter((c) => c.action !== 'delete').map((c) => [c.id, c.after]));
	const deletes = changes.filter((c) => c.action === 'delete').map((c) => c.id);
	if (section === 'settings') {
		const settings = await getSettingsStore();
		await settings.put([...upserts.values()] as StoredSetting[]);
		for (const id of deletes) await settings.remove(id);
	} else {
		await writeInto(section, upserts, deletes);
	}
	return countChanges(changes);
}

/** Full restore: destroys the local store (with its safety snapshot), then loads the source. */
export async function applyFullRestore(section: DataSection, source: SourceInfo): Promise<void> {
	const state = source.states[section];
	if (section === 'settings') {
		await destroySharedSettings();
		if (state) await (await getSettingsStore()).importState(state);
		return;
	}
	if (section === 'workingSet') {
		const store = await getXactStore();
		await destroyLocalStore('xacts', store);
		if (state) await store.importState(state);
		return;
	}
	const store = await getReadyScxStore();
	await destroyLocalStore('scx', store);
	if (state) await store.importState(state);
	else if (source.scxList) await store.addMany(source.scxList);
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
	return countChanges(await importInto(section, state));
}
