/*
    Sync of the shared settings (doc/backup.md, "Shared settings"): delta sync through a remote
    store and the exchange with a peer, the question when two separately made documents first
    meet, and the checks on what comes in. Runs through the registry and the saved progress in the
    device settings, as the app does.

    A is "this device", B and C are others.
*/
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import * as Y from 'yjs';

vi.mock('#lib/utils/notifier', () => ({ default: { warning: vi.fn() } }));
vi.mock('#lib/services/webdavAutoBackupService', () => ({ scheduleBackup: vi.fn() }));
// Nothing is configured, so no sync is attached on its own: the tests set up the ones they use.
vi.mock('#lib/services/syncOptions.svelte', () => ({ isSyncOptionEnabled: async () => false }));

import db from '#lib/data/db';
import { Setting, TrustedPeer } from '#lib/data/model';
import { restoreBackup } from '#lib/services/backup';
import { DeviceSettingKeys, SettingKeys } from '#lib/settings';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { deltaKey, parseKey, type DeltaSync } from '#lib/sync/deltaSync';
import {
	destroyLocalStore,
	getDeltaSync,
	resetDeltaSyncRegistry
} from '#lib/sync/deltaSyncRegistry';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';
import { answerSettingsQuestion, settingsQuestion } from '#lib/sync/settingsQuestion';
import { trustAndResume, trustRequest } from '#lib/sync/trustRequest';

let counter = 0;
let bucket = 0;
let remote: MemoryRemoteStore;

interface Device {
	id: string;
	store: CrdtSettingsStore;
}

const entry = (key: string, value: unknown) => new Setting(key, JSON.stringify(value));

async function device(id: string, values: Record<string, unknown> = {}): Promise<Device> {
	const store = new CrdtSettingsStore(`settings-sync-test-${++counter}`);
	await store.initialize();
	await store.put(Object.entries(values).map(([key, value]) => entry(key, value)));
	return { id, store };
}

/**
 * The devices share the device settings in a test, so each names the same bucket in its own way,
 * which keeps their saved progress apart.
 */
const syncOf = (d: Device): Promise<DeltaSync> =>
	getDeltaSync({
		kind: 'settings',
		deviceId: d.id,
		store: d.store,
		remote,
		remoteId: d.id === 'A' ? `bucket-${bucket}` : `bucket-${bucket}|${d.id}`
	});

const upload = async (d: Device) => (await syncOf(d)).upload();
const download = async (d: Device) => (await syncOf(d)).download();

const values = async (d: Device) =>
	Object.fromEntries((await d.store.entries()).map((s) => [s.key, JSON.parse(s.value)]));

const objectsOf = (id: string) =>
	[...remote.objects.keys()].filter((key) => {
		const parsed = parseKey('settings', key);
		return !!parsed && parsed.type !== 'snapshot' && parsed.deviceId === id;
	});

/** The state of a copy of `d`'s document after `change` was made to it. */
async function tampered(d: Device, change: (records: Y.Map<unknown>) => void) {
	const doc = new Y.Doc();
	Y.applyUpdate(doc, await d.store.exportState());
	change(doc.getMap('settings'));
	return Y.encodeStateAsUpdate(doc);
}

beforeEach(async () => {
	bucket++;
	remote = new MemoryRemoteStore();
	resetDeltaSyncRegistry();
	settingsQuestion.set(null);
	trustRequest.set(null);
	await db.deviceSettings.clear();
	await db.revocations.clear();
	await db.peers.clear();
	await db.peers.bulkAdd(
		['A', 'B', 'C'].map((id) => Object.assign(new TrustedPeer(), { id, name: id }))
	);
});

describe('delta sync', () => {
	it('names the objects after the settings', async () => {
		const a = await device('A', { currency: 'EUR' });

		await upload(a);

		expect(objectsOf('A')).toEqual([deltaKey('settings', 'A', 1)]);
		expect(deltaKey('settings', 'A', 1)).toBe('crdt/settings/A.000001.upd');
	});

	it('uploads what was written before the sync started, along with what came after', async () => {
		const a = await device('A', { currency: 'EUR' });
		await syncOf(a);
		await a.store.put([entry('dateFormat', 'D.M.YYYY')]);
		const b = await device('B');

		await upload(a);
		await download(b);

		expect(await values(b)).toEqual({ currency: 'EUR', dateFormat: 'D.M.YYYY' });
	});

	it('loads the settings into a device that has none, without a question', async () => {
		const a = await device('A', { currency: 'EUR', dateFormat: 'D.M.YYYY' });
		const b = await device('B');
		await upload(a);

		const result = await download(b);

		expect(result.held).toBeUndefined();
		expect(await values(b)).toEqual(await values(a));
		expect(get(settingsQuestion)).toBeNull();
	});

	it('merges separately made settings that are equal, without a question', async () => {
		const a = await device('A', { currency: 'EUR' });
		const b = await device('B', { currency: 'EUR', 'forecast.days': 14 });
		await upload(a);

		expect((await download(b)).held).toBeUndefined();
		await upload(b);
		expect((await download(a)).held).toBeUndefined();

		expect(await values(a)).toEqual({ currency: 'EUR', 'forecast.days': 14 });
		expect(await values(b)).toEqual(await values(a));
	});

	it('asks about different values before anything is merged or uploaded', async () => {
		const a = await device('A', { currency: 'EUR', dateFormat: 'D.M.YYYY' });
		const b = await device('B', { currency: 'USD', 'forecast.days': 14 });
		await upload(a);
		const before = await b.store.contentHash();

		// The first upload checks too: it does not download first.
		const uploaded = await upload(b);
		const downloaded = await download(b);
		const review = await (await syncOf(b)).review();

		for (const held of [uploaded.held, downloaded.held, review.held]) {
			expect(held?.reason).toBe('choice');
		}
		expect(uploaded.held?.reason === 'choice' && uploaded.held.meeting.differences).toEqual([
			{ key: 'currency', mine: '"USD"', theirs: '"EUR"' }
		]);
		expect(objectsOf('B')).toEqual([]);
		expect(await b.store.contentHash()).toBe(before);
		expect(get(settingsQuestion)?.source).toBe('the S3 bucket');
	});

	it.each([
		['this device', [] as string[], 'USD'],
		['the other side', ['currency'], 'EUR']
	])('keeps the value chosen from %s, on both devices', async (_name, theirs, chosen) => {
		const a = await device('A', { currency: 'EUR', dateFormat: 'D.M.YYYY' });
		const b = await device('B', { currency: 'USD', 'forecast.days': 14 });
		await upload(a);
		await upload(b);
		setSettingsStore(b.store);

		await answerSettingsQuestion(get(settingsQuestion)!, new Set(theirs));

		expect((await download(b)).held).toBeUndefined();
		expect((await upload(b)).seq).toBe(1);
		// A has been to this storage before: whoever came after it did the asking.
		expect((await download(a)).held).toBeUndefined();
		const merged = { currency: chosen, dateFormat: 'D.M.YYYY', 'forecast.days': 14 };
		expect(await values(a)).toEqual(merged);
		expect(await values(b)).toEqual(merged);
		expect(get(settingsQuestion)).toBeNull();
	});

	it('syncs later changes without a question, also after a restart', async () => {
		const a = await device('A', { currency: 'EUR' });
		const b = await device('B');
		await upload(a);
		await download(b);

		await a.store.put([entry('currency', 'CHF')]);
		await upload(a);
		resetDeltaSyncRegistry();

		expect((await download(b)).held).toBeUndefined();
		expect(await values(b)).toEqual({ currency: 'CHF' });
	});

	it('does not ask a device whose settings come from the same document', async () => {
		const a = await device('A', { currency: 'EUR' });
		const c = await device('C');
		await c.store.importState(await a.store.exportState());
		await c.store.put([entry('currency', 'CHF')]);
		await upload(a);

		expect((await download(c)).held).toBeUndefined();
		await upload(c);
		await download(a);

		expect(await values(a)).toEqual({ currency: 'CHF' });
	});

	it('waits while what the storage holds cannot be compared', async () => {
		const a = await device('A', { currency: 'EUR' });
		const b = await device('B', { currency: 'USD' });
		await upload(a);
		await db.peers.delete('A');

		expect((await upload(b)).held?.reason).toBe('unreadable');
		expect(objectsOf('B')).toEqual([]);
		expect(get(settingsQuestion)).toBeNull();

		await db.peers.add(Object.assign(new TrustedPeer(), { id: 'A', name: 'A' }));
		resetDeltaSyncRegistry();
		expect((await upload(b)).held?.reason).toBe('choice');
	});

	it('removes what an ignored device wrote while it waits, and publishes nothing', async () => {
		const a = await device('A', { currency: 'EUR' });
		const b = await device('B', { currency: 'USD' });
		await upload(a);
		await db.peers.delete('A');

		await (await syncOf(b)).forget('A');

		expect([...remote.objects.keys()]).toEqual([]);
	});

	it('never resets the document, however empty', async () => {
		const a = await device('A', { currency: 'EUR' });

		const result = await (await syncOf(a)).resetIfDue({ trusted: [] });

		expect(result).toEqual({ reset: false, reason: 'Never reset' });
		await expect(a.store.reset()).rejects.toThrow('cannot be reset');
	});

	it('uploads no secret, and no device setting', async () => {
		const a = await device('A', {
			currency: 'EUR',
			[DeviceSettingKeys.webdavSettings]: { password: 'dav-secret' },
			[DeviceSettingKeys.s3Settings]: { secretAccessKey: 's3-secret' },
			[DeviceSettingKeys.mistralApiKey]: 'mistral-secret'
		});

		await upload(a);

		for (const { body } of remote.objects.values()) {
			expect(new TextDecoder().decode(body)).not.toContain('secret');
		}
		expect(await values(a)).toEqual({ currency: 'EUR' });
	});
});

describe('after destroy', () => {
	it('gets the settings back from the storage, without a question', async () => {
		const a = await device('A', { currency: 'EUR' });
		await upload(a);

		await destroyLocalStore('settings', a.store);

		expect((await download(a)).held).toBeUndefined();
		expect(await values(a)).toEqual({ currency: 'EUR' });
	});

	it('asks about what differs once a list was restored, also from its own uploads', async () => {
		const a = await device('A', { currency: 'EUR', dateFormat: 'D.M.YYYY' });
		await upload(a);
		setSettingsStore(a.store);
		await destroyLocalStore('settings', a.store);
		const list = [entry('currency', 'USD'), entry(SettingKeys.forecastDays, 30)];
		await restoreBackup(JSON.stringify({ version: 2, settings: list }));

		const held = (await upload(a)).held;

		expect(held?.reason === 'choice' && held.meeting.differences).toEqual([
			{ key: 'currency', mine: '"USD"', theirs: '"EUR"' }
		]);
		await answerSettingsQuestion(get(settingsQuestion)!, new Set());
		expect((await download(a)).held).toBeUndefined();
		await upload(a);
		expect(await values(a)).toEqual({
			currency: 'USD',
			dateFormat: 'D.M.YYYY',
			'forecast.days': 30
		});
	});
});

describe('a device that trusts nobody', () => {
	// Unlike above, and like a real device, it is not on its own list either.
	beforeEach(() => db.peers.clear());

	it('syncs with a storage of its own, also after destroy', async () => {
		const a = await device('A', { currency: 'EUR' });

		expect((await upload(a)).held).toBeUndefined();
		await a.store.put([entry('currency', 'CHF')]);
		expect((await upload(a)).held).toBeUndefined();
		await destroyLocalStore('settings', a.store);

		expect((await download(a)).held).toBeUndefined();
		expect(await values(a)).toEqual({ currency: 'CHF' });
	});

	it('does not wait while it has no settings, and merges nothing', async () => {
		// An earlier installation, which the new one does not trust.
		await upload(await device('A', { currency: 'EUR' }));
		const b = await device('B');

		expect((await download(b)).held).toBeUndefined();
		const uploaded = await upload(b);

		expect(uploaded).toEqual({ seq: null, bytes: 0 });
		expect(await values(b)).toEqual({});
		expect(objectsOf('B')).toEqual([]);

		// With settings of its own there is something to compare, so now it waits.
		await b.store.put([entry('currency', 'USD')]);
		expect((await upload(b)).held?.reason).toBe('unreadable');
		expect(objectsOf('B')).toEqual([]);
	});
});

describe('the offer to trust', () => {
	beforeEach(() => db.peers.clear());

	const offered = () => vi.waitFor(() => expect(get(trustRequest)).not.toBeNull());

	/** A has uploaded; B, which trusts nobody, tries to and is offered to trust A. */
	async function meetUntrusted(currency: string) {
		const a = await device('A', { currency: 'EUR' });
		await upload(a);
		const b = await device('B', { currency });
		await upload(b);
		await offered();
		return b;
	}

	it('names the devices that uploaded, and trusts none by itself', async () => {
		await meetUntrusted('USD');

		expect(get(trustRequest)).toMatchObject({
			source: 'the S3 bucket',
			devices: [{ deviceId: 'A', name: 'Device A', readOnly: false }]
		});
		expect(await db.peers.count()).toBe(0);
		expect(get(settingsQuestion)).toBeNull();
	});

	it('goes on to ask about the values that differ, before anything is merged', async () => {
		const b = await meetUntrusted('USD');
		const before = await b.store.contentHash();

		await trustAndResume(get(trustRequest)!, new Set(['A']));

		expect((await db.peers.toArray()).map((p) => p.id)).toEqual(['A']);
		expect(get(trustRequest)).toBeNull();
		expect(get(settingsQuestion)?.meeting.differences).toEqual([
			{ key: 'currency', mine: '"USD"', theirs: '"EUR"' }
		]);
		expect(await b.store.contentHash()).toBe(before);
		expect(objectsOf('B')).toEqual([]);
	});

	it('has nothing more to ask when nothing differs, and then syncs', async () => {
		const b = await meetUntrusted('EUR');

		await trustAndResume(get(trustRequest)!, new Set(['A']));

		expect(get(settingsQuestion)).toBeNull();
		expect((await upload(b)).held).toBeUndefined();
	});

	it('leaves the settings waiting when nothing is chosen, and comes again', async () => {
		const b = await meetUntrusted('USD');

		await trustAndResume(get(trustRequest)!, new Set());
		await offered();

		expect(await db.peers.count()).toBe(0);
		expect((await upload(b)).held?.reason).toBe('unreadable');
		expect(objectsOf('B')).toEqual([]);
	});

	it('says that a device is read-only, which trusting does not change', async () => {
		await db.peers.add(
			Object.assign(new TrustedPeer(), { id: 'A', name: 'Old phone', readOnly: true })
		);

		await meetUntrusted('USD');

		expect(get(trustRequest)?.devices).toMatchObject([{ name: 'Old phone', readOnly: true }]);
		await trustAndResume(get(trustRequest)!, new Set(['A']));
		expect((await db.peers.get('A'))?.readOnly).toBe(true);
	});
});

describe('with a peer', () => {
	it('has nothing to ask for equal settings, and merges both ways', async () => {
		const a = await device('A', { currency: 'EUR', dateFormat: 'D.M.YYYY' });
		const b = await device('B', { currency: 'EUR', 'forecast.days': 14 });

		expect(await a.store.meeting([await b.store.exportState()])).toBeNull();
		const diff = await b.store.mergeAndDiff(await a.store.exportState());
		await a.store.importState(diff);

		expect(await values(a)).toEqual(await values(b));
		expect(Object.keys(await values(a))).toEqual(['currency', 'dateFormat', 'forecast.days']);
	});

	it('asks about different settings, and has nothing left to ask after the choice', async () => {
		const a = await device('A', { currency: 'EUR' });
		const b = await device('B', { currency: 'USD' });

		const meeting = (await a.store.meeting([await b.store.exportState()]))!;
		await a.store.resolveMeeting(meeting, new Set(['currency']));

		// What the other device checks before it merges what it is sent.
		expect(await b.store.meeting([await a.store.exportState()])).toBeNull();
		await a.store.importState(await b.store.mergeAndDiff(await a.store.exportState()));
		expect(await values(a)).toEqual({ currency: 'USD' });
		expect(await values(b)).toEqual({ currency: 'USD' });
	});

	it('keeps a value changed here while the question was open', async () => {
		const a = await device('A', { currency: 'EUR' });
		const b = await device('B', { currency: 'USD' });
		const meeting = (await a.store.meeting([await b.store.exportState()]))!;
		await a.store.put([entry('currency', 'CHF')]);

		await a.store.resolveMeeting(meeting, new Set());

		expect(await values(a)).toEqual({ currency: 'CHF' });
	});
});

describe('what comes in', () => {
	it.each([
		['empties the settings', (r: Y.Map<unknown>) => r.delete('currency'), 'empty'],
		[
			'has an entry that is not a setting',
			(r: Y.Map<unknown>) => r.set('currency', 'USD'),
			'invalid entry'
		],
		[
			'has a value that is not text',
			(r: Y.Map<unknown>) => r.set('currency', { key: 'currency', value: 1 }),
			'invalid entry'
		],
		[
			'has an entry under another key',
			(r: Y.Map<unknown>) => r.set('currency', { key: 'dateFormat', value: '"x"' }),
			'invalid entry'
		],
		[
			'holds a device setting',
			(r: Y.Map<unknown>) =>
				r.set('webdav-settings', { key: 'webdav-settings', value: '"their-secret"' }),
			'device setting'
		]
	])('is refused as a whole when it %s', async (_name, change, message) => {
		const a = await device('A', { currency: 'EUR' });
		const before = await a.store.contentHash();

		await expect(a.store.importState(await tampered(a, change))).rejects.toThrow(message);

		expect(await a.store.contentHash()).toBe(before);
		expect(await values(a)).toEqual({ currency: 'EUR' });
	});

	it('is reported by a download, which changes nothing', async () => {
		const a = await device('A', { currency: 'EUR' });
		const b = await device('B');
		await upload(a);
		await download(b);
		const state = await tampered(a, (r) => r.delete('currency'));
		await remote.put(deltaKey('settings', 'A', 2), state);

		const result = await download(b);

		expect(result.errors.map((e) => e.message).join()).toContain('empty');
		expect(await values(b)).toEqual({ currency: 'EUR' });
	});
});
