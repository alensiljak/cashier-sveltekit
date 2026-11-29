/*
    The operations on a source's three CRDT sections (doc/backup.md#the-operations): Initialize,
    Partial restore and Full restore. `restore.ts` is tested directly against hand-built
    `SourceInfo` objects, so these tests do not depend on how a source was opened. The stores are
    real, against fake IndexedDB.
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import * as Y from 'yjs';

vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/utils/notifier', () => ({ default: { warning: vi.fn() } }));

import db from '#lib/data/db';
import { Setting } from '#lib/data/model';
import {
	applyFullRestore,
	applyInitialize,
	applyPartialRestore,
	sourceChanges
} from '#lib/services/restore';
import type { SourceInfo } from '#lib/services/source';
import { setSafetyHook } from '#lib/storage/safetyHook';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { toRecord as toScxRecord } from '#lib/storage/crdtScxRecord';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { settingsQuestion } from '#lib/sync/settingsQuestion';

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
