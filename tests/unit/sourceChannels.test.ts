/*
    Opening the sources that need a connection (doc/backup.md#the-browser): remote storage's current
    data, a channel's copy of a snapshot, and a peer. The stores, the WebDAV folder's sync and the
    copies are real; the WebDAV server and the history are in memory, and the peer's answers are
    faked at the wire.
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

const mocks = vi.hoisted(() => ({ server: undefined as unknown }));
vi.mock('#lib/utils/webdav', () => ({
	WebDavClient: class {
		constructor() {
			return mocks.server as object;
		}
	}
}));
vi.mock('#lib/utils/notifier', () => ({
	default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}));
vi.mock('#lib/utils/opfsExport', () => ({ collectExportableFiles: async () => [] }));
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));

import db from '#lib/data/db';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { syncFolderNow } from '#lib/services/folder/crdtSync';
import { configuredFolders } from '#lib/services/folder/folders';
import { copySnapshots } from '#lib/services/history/copies';
import { saveSnapshotNow, setHistoryFiles } from '#lib/services/history/history';
import { openChannelSnapshotSource, openPeerSource, openRemoteSource } from '#lib/services/source';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { resetDeltaSyncRegistry } from '#lib/sync/deltaSyncRegistry';
import { peerConnection } from '#lib/sync/peerConnection.svelte';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';
import { FakeWebDavServer } from '../helpers/fakeWebDav';

let counter = 0;
let server: FakeWebDavServer;
let settingsStore: CrdtSettingsStore;
let scxStore: CrdtScxStore;

const scx = (payee: string) => ({
	nextDate: '2026-01-01',
	period: 'months',
	count: 1,
	endDate: null,
	transaction: { date: '2026-01-01', payee, postings: [], meta: {} }
});

const payeesOf = (state: Uint8Array) => {
	const doc = new Y.Doc();
	Y.applyUpdate(doc, state);
	return [...doc.getMap<{ transaction?: { payee?: string } }>('scx').values()].map(
		(r) => r.transaction?.payee
	);
};

const folder = async () => (await configuredFolders())[0];

beforeEach(async () => {
	await db.deviceSettings.clear();
	resetDeltaSyncRegistry();
	counter++;
	server = new FakeWebDavServer();
	mocks.server = server;
	setHistoryFiles(new MemoryRemoteStore());
	settingsStore = new CrdtSettingsStore(`channel-source-settings-${counter}`);
	scxStore = new CrdtScxStore(`channel-source-scx-${counter}`);
	setSettingsStore(settingsStore);
	setScxStore(scxStore);
	setXactStore(new CrdtXactStore(`channel-source-xacts-${counter}`, async () => 'A'));
	await settingsStore.initialize();
	await deviceSettings.set(DeviceSettingKeys.webdavSettings, {
		url: 'https://dav.example.com/',
		username: 'alice',
		password: 'pw',
		encrypt: false
	});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	settingsStore.close();
	vi.restoreAllMocks();
});

describe('openRemoteSource', () => {
	it('holds what the storage has, without writing here, and leaves out the rest', async () => {
		await scxStore.addMany([scx('Rent')]);
		await syncFolderNow(await folder());
		// Changed since: the source shows the storage, and reading it merges nothing.
		await scxStore.removeMany((await scxStore.list()).map((s) => s.id));

		const source = await openRemoteSource(await folder());

		expect(source.kind).toBe('remote');
		expect(payeesOf(source.states.scx!)).toEqual(['Rent']);
		// Nothing was ever uploaded of these: they are not sections that hold nothing.
		expect(source.states.workingSet).toBeUndefined();
		expect(source.states.settings).toBeUndefined();
		expect(await scxStore.count()).toBe(0);
	});
});

describe('openChannelSnapshotSource', () => {
	it('opens the copy in a channel', async () => {
		await scxStore.addMany([scx('Gym')]);
		const name = (await saveSnapshotNow(new Date('2026-01-01T00:00:00Z')))!;
		await copySnapshots(await folder());

		const source = await openChannelSnapshotSource(await folder(), name);

		expect(source.kind).toBe('snapshot');
		expect(payeesOf(source.states.scx!)).toEqual(['Gym']);
	});
});

describe('openPeerSource', () => {
	/** The wire to a peer, answering from `peer` the way its handlers do. */
	function connectTo(peer: CrdtScxStore) {
		const wire = peerConnection as unknown as Record<string, unknown>;
		const nothing = { request: async () => new Uint8Array(0) };
		wire.settingsStateAction = { request: async () => Y.encodeStateAsUpdate(new Y.Doc()) };
		wire.ydocSyncAction = nothing;
		wire.scxSyncAction = { request: (state: Uint8Array) => peer.mergeAndDiff(state) };
	}

	it('gets the whole state of a peer, changing nothing there or here', async () => {
		const peer = new CrdtScxStore(`channel-source-peer-${counter}`);
		await peer.addMany([scx('Rent')]);
		const before = await peer.contentHash();
		connectTo(peer);

		const source = await openPeerSource('peer-id', 'Phone');

		expect(source.label).toBe('Phone');
		expect(payeesOf(source.states.scx!)).toEqual(['Rent']);
		expect(await peer.contentHash()).toBe(before);
		expect(await scxStore.count()).toBe(0);
		// Refused, and never set up there.
		expect(source.states.workingSet).toBeUndefined();
		expect(source.states.settings).toBeUndefined();
	});
});
