/*
    The operations on a source's three CRDT sections (doc/backup.md#the-operations): Initialize,
    Partial restore and Full restore. `restore.ts` is tested directly against hand-built
    `SourceInfo` objects, so these tests do not depend on how a source was opened. The stores are
    real, against fake IndexedDB.
*/
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import * as Y from 'yjs';

vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/utils/notifier', () => ({ default: { warning: vi.fn() } }));

import db from '#lib/data/db';
import { Setting, TrustedPeer } from '#lib/data/model';
import {
	applyDeviceRestore,
	applyFullRestore,
	applyInitialize,
	applyInitializeAll,
	deviceHasNoData,
	applyPartialRestore,
	sourceChanges
} from '#lib/services/restore';
import { openFileSource, type SourceInfo } from '#lib/services/source';
import { setSafetyHook } from '#lib/storage/safetyHook';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { toRecord as toScxRecord } from '#lib/storage/crdtScxRecord';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { settingsQuestion } from '#lib/sync/settingsQuestion';
import { getDeltaSync, resetDeltaSyncRegistry } from '#lib/sync/deltaSyncRegistry';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';

let counter = 0;
let settingsStore: CrdtSettingsStore;
let xactStore: CrdtXactStore;
let scxStore: CrdtScxStore;

const scx = (payee: string) => ({
	nextDate: '2026-01-01',
	period: 'months',
	count: 1,
	endDate: null,
	transaction: { date: '2026-01-01', payee, postings: [], meta: {} }
});

/** A source whose scx section is a Yjs state holding `entries` (id -> payee). */
function scxSource(entries: Record<string, string>): SourceInfo {
	const doc = new Y.Doc();
	for (const [id, payee] of Object.entries(entries)) {
		doc.getMap('scx').set(id, toScxRecord(scx(payee), id));
	}
	return { kind: 'file', label: 'test source', states: { scx: Y.encodeStateAsUpdate(doc) } };
}

beforeEach(async () => {
	await db.deviceSettings.clear();
	counter++;
	settingsStore = new CrdtSettingsStore(`restore-test-settings-${counter}`);
	xactStore = new CrdtXactStore(`restore-test-xacts-${counter}`, async () => 'this-device');
	scxStore = new CrdtScxStore(`restore-test-scx-${counter}`);
	setSettingsStore(settingsStore);
	setXactStore(xactStore);
	setScxStore(scxStore);
});

afterEach(() => {
	setSafetyHook(undefined);
	settingsStore.close();
});

describe('sourceChanges', () => {
	it('shows what a source would add, with nothing written', async () => {
		const source = scxSource({ a: 'Rent' });
		const changes = await sourceChanges('scx', source);
		expect(changes).toEqual([{ id: 'a', action: 'add', after: expect.objectContaining({}) }]);
		expect(await scxStore.count()).toBe(0);
	});

	it('shows a record deleted in the source as a delete, when this device still has it', async () => {
		await scxStore.addMany([{ ...scx('Rent'), id: 'a' }]);
		// A source whose scx document never held "a": merging it would delete the record here.
		const source = scxSource({});
		expect(await sourceChanges('scx', source)).toEqual([
			{ id: 'a', action: 'delete', before: expect.objectContaining({}) }
		]);
	});
});

describe('applyPartialRestore', () => {
	it('writes only the chosen records, as new changes', async () => {
		const source = scxSource({ a: 'Rent', b: 'Gym' });
		const outcome = await applyPartialRestore('scx', source, new Set(['a']));
		expect(outcome).toEqual({ added: 1, changed: 0, deleted: 0 });
		expect((await scxStore.list()).map((s) => s.transaction?.payee)).toEqual(['Rent']);
	});

	it('brings back a record this device no longer has', async () => {
		await scxStore.addMany([{ ...scx('Rent'), id: 'a' }]);
		await scxStore.remove('a');
		const source = scxSource({ a: 'Rent' });

		await applyPartialRestore('scx', source, new Set(['a']));

		expect((await scxStore.list()).map((s) => s.transaction?.payee)).toEqual(['Rent']);
	});

	it('for settings, overwrites the chosen key and leaves the rest', async () => {
		await settingsStore.put([new Setting('currency', '"EUR"'), new Setting('theme', '"dark"')]);
		const doc = new Y.Doc();
		doc.getMap('settings').set('currency', { key: 'currency', value: '"USD"' });
		const source: SourceInfo = {
			kind: 'file',
			label: 'test',
			states: { settings: Y.encodeStateAsUpdate(doc) }
		};

		await applyPartialRestore('settings', source, new Set(['currency']));

		const entries = Object.fromEntries(
			(await settingsStore.entries()).map((s) => [s.key, s.value])
		);
		expect(entries).toEqual({ currency: '"USD"', theme: '"dark"' });
	});
});

describe('applyFullRestore', () => {
	it('destroys the local store, then loads the source, with a safety snapshot', async () => {
		let snapshotsSaved: string[] = [];
		setSafetyHook(async (operation) => void snapshotsSaved.push(operation));
		await scxStore.addMany([{ ...scx('Old'), id: 'old' }]);

		await applyFullRestore('scx', scxSource({ a: 'Rent' }));

		expect((await scxStore.list()).map((s) => s.transaction?.payee)).toEqual(['Rent']);
		expect(snapshotsSaved).toEqual(['destroy']);
	});
});

describe('applyInitialize', () => {
	it('merges a source into a device that has no data', async () => {
		const outcome = await applyInitialize('scx', scxSource({ a: 'Rent' }));
		expect(outcome.added).toBe(1);
		expect((await scxStore.list()).map((s) => s.transaction?.payee)).toEqual(['Rent']);
	});

	it('for settings made separately, asks instead of merging', async () => {
		await settingsStore.put([new Setting('currency', '"EUR"')]);
		const doc = new Y.Doc();
		doc.getMap('settings').set('currency', { key: 'currency', value: '"USD"' });
		doc.getMap('origins').set('other-doc', true);
		const source: SourceInfo = {
			kind: 'file',
			label: 'another device',
			states: { settings: Y.encodeStateAsUpdate(doc) }
		};

		const outcome = await applyInitialize('settings', source);

		expect(outcome).toEqual({ added: 0, changed: 0, deleted: 0 });
		expect(get(settingsQuestion)).not.toBeNull();
		expect(get(settingsQuestion)?.source).toBe('another device');
		settingsQuestion.set(null);
	});
});

describe('safety snapshot', () => {
	let saved: string[];
	beforeEach(() => {
		saved = [];
		setSafetyHook(async (operation) => void saved.push(operation));
	});

	it('is saved before a partial restore writes anything', async () => {
		let countThen: number | undefined;
		setSafetyHook(async (operation) => {
			saved.push(operation);
			countThen = await scxStore.count();
		});
		await applyPartialRestore('scx', scxSource({ a: 'Rent' }), new Set(['a']));
		expect(saved).toEqual(['restore']);
		expect(countThen).toBe(0);
	});

	it('is not made when nothing is chosen', async () => {
		await applyPartialRestore('scx', scxSource({ a: 'Rent' }), new Set());
		expect(saved).toEqual([]);
	});

	it('that fails stops the partial restore', async () => {
		setSafetyHook(async () => {
			throw new Error('disk full');
		});
		await expect(
			applyPartialRestore('scx', scxSource({ a: 'Rent' }), new Set(['a']))
		).rejects.toThrow('disk full');
		expect(await scxStore.count()).toBe(0);
	});
});

describe('a source that lacks a section', () => {
	it('shows no changes, and is refused by a full restore, which keeps the data', async () => {
		await scxStore.addMany([{ ...scx('Rent'), id: 'a' }]);
		const source: SourceInfo = { kind: 'remote', label: 'empty storage', states: {} };

		expect(await sourceChanges('scx', source)).toEqual([]);
		await expect(applyFullRestore('scx', source)).rejects.toThrow('does not hold');
		expect(await scxStore.count()).toBe(1);
	});
});

describe('files of formats 1 and 2', () => {
	const open = (name: string) =>
		openFileSource(name, readFileSync(`tests/data/backup/${name}.json`, 'utf8'));
	const payees = async () => (await scxStore.list()).map((s) => s.transaction?.payee).sort();
	const settingKeys = async () => (await settingsStore.entries()).map((s) => s.key);

	it.each(['v1', 'v2'])('%s: brings back exactly the chosen entry of its list', async (name) => {
		const source = await open(name);
		const changes = await sourceChanges('scx', source);
		expect(changes.length).toBeGreaterThan(1);
		// The second one, so that a mix-up of positions would show.
		const chosen = changes[1];

		await applyPartialRestore('scx', source, new Set([chosen.id]));

		const wanted = (chosen.after as ReturnType<typeof scx>).transaction.payee;
		expect(await payees()).toEqual([wanted]);
	});

	it('keeps the keys of entries without an ID apart when some are here already', async () => {
		const list = [scx('Rent'), scx('Gym'), scx('Phone')];
		const source: SourceInfo = { kind: 'file', label: 'old', states: {}, scxList: list };
		await scxStore.addMany([list[0]]);
		const gym = (await sourceChanges('scx', source))[0];

		await applyPartialRestore('scx', source, new Set([gym.id]));

		expect(await payees()).toEqual(['Gym', 'Rent']);
	});

	it('offers an entry that differs here, and writes the version of the list', async () => {
		await scxStore.addMany([
			{ ...scx('Rent, edited'), id: 'a' },
			{ ...scx('Gym'), id: 'b' },
			{ ...scx('Only here'), id: 'c' }
		]);
		const list = [
			{ ...scx('Rent'), id: 'a' },
			{ ...scx('Gym'), id: 'b' }
		] as unknown as SourceInfo['scxList'];
		const source: SourceInfo = { kind: 'file', label: 'old', states: {}, scxList: list };

		// Neither the equal entry nor what only this device has is offered.
		const changes = await sourceChanges('scx', source);
		expect(changes.map((c) => [c.id, c.action])).toEqual([['a', 'update']]);

		const outcome = await applyPartialRestore('scx', source, new Set(['a']));

		expect(outcome).toEqual({ added: 0, changed: 1, deleted: 0 });
		expect(await payees()).toEqual(['Gym', 'Only here', 'Rent']);
		expect(await sourceChanges('scx', source)).toEqual([]);
	});

	it('v2: after an edit, offers the entry of the file again', async () => {
		const source = await open('v2');
		await applyInitialize('scx', source);
		expect(await sourceChanges('scx', source)).toEqual([]);
		const rent = (await scxStore.list()).find((s) => s.transaction?.payee === 'Sample Rent')!;
		await scxStore.save({ ...rent, nextDate: '2030-05-05' });

		const changes = await sourceChanges('scx', source);
		expect(changes.map((c) => [c.id, c.action])).toEqual([[rent.id, 'update']]);
		await applyPartialRestore('scx', source, new Set([rent.id]));

		expect((await scxStore.get(rent.id))?.nextDate).toBe('2026-01-01');
	});

	it('takes the first of two entries with the same ID', async () => {
		await scxStore.addMany([{ ...scx('Here'), id: 'a' }]);
		const list = [
			{ ...scx('First'), id: 'a' },
			{ ...scx('Second'), id: 'a' }
		] as unknown as SourceInfo['scxList'];
		const source: SourceInfo = { kind: 'file', label: 'old', states: {}, scxList: list };

		await applyPartialRestore('scx', source, new Set(['a']));

		expect(await payees()).toEqual(['First']);
	});

	it('Initialize and the restore of a whole file change no entry that is here', async () => {
		await scxStore.addMany([{ ...scx('Here'), id: 'a' }]);
		const list = [{ ...scx('From the list'), id: 'a' }] as unknown as SourceInfo['scxList'];

		await applyInitialize('scx', { kind: 'file', label: 'old', states: {}, scxList: list });

		expect(await payees()).toEqual(['Here']);
	});

	it.each(['v1', 'v2'])('%s: offers its shared settings, which delete nothing', async (name) => {
		await settingsStore.put([new Setting('theme', '"dark"'), new Setting('currency', '"USD"')]);
		const source = await open(name);

		const changes = await sourceChanges('settings', source);
		expect(changes.map((c) => c.action)).not.toContain('delete');
		await applyPartialRestore('settings', source, new Set(changes.map((c) => c.id)));

		expect(await settingKeys()).toContain('theme');
		expect(await settingsStore.value('currency')).toBe('"EUR"');
		expect(await sourceChanges('settings', source)).toEqual([]);
	});

	it('a full restore of the settings leaves only what the list holds', async () => {
		await settingsStore.put([new Setting('theme', '"dark"')]);
		const source = await open('v2');

		await applyFullRestore('settings', source);

		expect(await settingKeys()).toEqual(source.settingsList!.map((s) => s.key).sort());
	});

	it('Initialize loads the list of settings', async () => {
		const source = await open('v2');
		const outcome = await applyInitialize('settings', source);
		expect(outcome.added).toBe(source.settingsList!.length);
	});
});

describe('sources from before and after a store reset', () => {
	const stateSource = async (): Promise<SourceInfo> => ({
		kind: 'snapshot',
		label: 'snapshot',
		states: { scx: await scxStore.exportState() }
	});
	const payees = async () => (await scxStore.list()).map((s) => s.transaction?.payee);

	/** A source made before the reset, and one made after it. */
	async function aroundReset() {
		await scxStore.addMany([{ ...scx('Before'), id: 'a' }]);
		const before = await stateSource();
		await scxStore.remove('a');
		await scxStore.reset();
		await scxStore.addMany([{ ...scx('After'), id: 'b' }]);
		return { before, after: await stateSource() };
	}

	it('brings back a record from before the reset', async () => {
		const { before } = await aroundReset();
		await applyPartialRestore('scx', before, new Set(['a']));
		expect((await payees()).sort()).toEqual(['After', 'Before']);
	});

	it('fully restores either one', async () => {
		const { before, after } = await aroundReset();
		await applyFullRestore('scx', before);
		expect(await payees()).toEqual(['Before']);
		await applyFullRestore('scx', after);
		expect(await payees()).toEqual(['After']);
	});
});

describe('with sync', () => {
	let remote: MemoryRemoteStore;
	let other: CrdtScxStore;

	const syncOf = (id: string, store: CrdtScxStore) =>
		getDeltaSync({
			kind: 'scx',
			deviceId: id,
			store,
			remote,
			remoteId: `restore-${counter}-${id}`
		});
	const here = () => syncOf('A', scxStore);
	const there = () => syncOf('B', other);
	const payeesThere = async () => (await other.list()).map((s) => s.transaction?.payee).sort();

	beforeEach(async () => {
		resetDeltaSyncRegistry();
		await db.peers.clear();
		for (const id of ['A', 'B']) {
			const peer = new TrustedPeer();
			peer.id = id;
			await db.peers.put(peer);
		}
		remote = new MemoryRemoteStore();
		other = new CrdtScxStore(`restore-test-other-${counter}`);
		await other.initialize();
	});

	/** Both devices have 'Rent' and 'Gym', and a source was made of that. */
	async function bothSynced(): Promise<SourceInfo> {
		await scxStore.addMany([
			{ ...scx('Rent'), id: 'a' },
			{ ...scx('Gym'), id: 'b' }
		]);
		await (await here()).upload();
		await (await there()).download();
		return {
			kind: 'snapshot',
			label: 'snapshot',
			states: { scx: await scxStore.exportState() }
		};
	}

	it('carries a deleted and an edited record, brought back, to the other device', async () => {
		const source = await bothSynced();
		await other.remove('a');
		await other.save({ ...scx('Gym, edited'), id: 'b' });
		await (await there()).upload();
		await (await here()).download();
		expect((await scxStore.list()).map((s) => s.transaction?.payee)).toEqual(['Gym, edited']);

		await applyPartialRestore('scx', source, new Set(['a', 'b']));
		await (await here()).upload();
		await (await there()).download();

		expect(await payeesThere()).toEqual(['Gym', 'Rent']);
	});

	it('brings the later changes back after a full restore, and sends nothing old', async () => {
		const source = await bothSynced();
		await other.remove('a');
		await other.addMany([{ ...scx('Later'), id: 'c' }]);
		await (await there()).upload();
		await (await here()).download();

		await applyFullRestore('scx', source);
		await (await here()).download();
		await (await here()).upload();
		await (await there()).download();

		expect((await scxStore.list()).map((s) => s.transaction?.payee).sort()).toEqual([
			'Gym',
			'Later'
		]);
		expect(await payeesThere()).toEqual(['Gym', 'Later']);
	});
});

describe('Initialize all', () => {
	const open = (name: string) =>
		openFileSource(name, readFileSync(`tests/data/backup/${name}.json`, 'utf8'));

	it('knows a device without data, and one that only had data once', async () => {
		expect(await deviceHasNoData()).toBe(true);
		await scxStore.addMany([{ ...scx('Rent'), id: 'a' }]);
		await scxStore.remove('a');
		expect(await deviceHasNoData()).toBe(false);
	});

	it('loads everything a file holds, This device included', async () => {
		const result = await applyInitializeAll(await open('v1'), ['settings', 'scx', 'device']);

		expect(result.restored).toEqual(['settings', 'scx', 'device']);
		expect(await scxStore.count()).toBe(2);
		expect(await settingsStore.recordCount()).toBeGreaterThan(0);
		expect(await db.deviceSettings.get('webdav-settings')).toBeDefined();
	});

	it('loads only what was chosen', async () => {
		await applyInitializeAll(await open('v1'), ['scx']);

		expect(await scxStore.count()).toBe(2);
		expect(await settingsStore.recordCount()).toBe(0);
		expect(await db.deviceSettings.get('webdav-settings')).toBeUndefined();
	});

	it('loads the chosen sections of a source that is not a file', async () => {
		const source: SourceInfo = { ...scxSource({ a: 'Rent' }), kind: 'peer' };

		const result = await applyInitializeAll(source, ['settings', 'workingSet', 'scx']);

		expect(result.restored).toEqual(['scx']);
		expect(result.stores.scx).toEqual({ added: 1, changed: 0, deleted: 0 });
	});

	it('is refused once the device has data', async () => {
		await scxStore.addMany([{ ...scx('Mine'), id: 'mine' }]);

		await expect(applyInitializeAll(await open('v1'), ['scx'])).rejects.toThrow('has data');
		expect(await scxStore.count()).toBe(1);
	});
});

describe('restoring This device', () => {
	it('writes nothing into the synced stores, whatever is asked for', async () => {
		const source = await openFileSource('v1', readFileSync('tests/data/backup/v1.json', 'utf8'));

		const result = await applyDeviceRestore(source, ['device', 'scx', 'settings']);

		expect(result.restored).toEqual(['device']);
		expect(await scxStore.count()).toBe(0);
		expect(await settingsStore.recordCount()).toBe(0);
	});
});
