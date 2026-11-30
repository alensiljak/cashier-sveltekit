/*
    Removing a device (doc/backup.md#removing-a-device): its data goes from the channel's folder,
    and what cannot be deleted stays pending. The stores, signatures and delta sync are real; the
    WebDAV folder and the history are in memory. What delta sync keeps complete meanwhile is
    tested in removeDevice.test.ts.
*/
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	/** The WebDAV folder, a FakeWebDavServer. */
	server: undefined as unknown
}));
vi.mock('#lib/utils/webdav', () => ({
	WebDavClient: class {
		constructor() {
			// Every client talks to the one folder.
			return mocks.server as object;
		}
	}
}));
vi.mock('#lib/utils/notifier', () => ({
	default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}));
vi.mock('#lib/utils/opfsExport', () => ({ collectExportableFiles: async () => [] }));

import db from '#lib/data/db';
import { TrustedPeer } from '#lib/data/model';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { syncFolderNow } from '#lib/services/folder/crdtSync';
import { configuredFolders } from '#lib/services/folder/folders';
import { openFolder } from '#lib/services/folder/storage';
import { setHistoryFiles, snapshotName } from '#lib/services/history/history';
import {
	checkRemoval,
	cleanUpRemovals,
	dismissPendingRemoval,
	listPendingCleanUps,
	loadPendingRemovals,
	removeDevice,
	retryPendingRemovals
} from '#lib/services/removal';
import { flush, resetUploadQueue } from '#lib/services/uploadQueue';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { getXactStore, setXactStore } from '#lib/storage/xactStoreRegistry';
import { DeltaSync } from '#lib/sync/deltaSync';
import { deviceIdFromPublicKey, generateDeviceKey } from '#lib/sync/deviceKey';
import { publishDeviceRecord } from '#lib/sync/deviceRecords';
import { SignedRemoteStore } from '#lib/sync/signedObjects';
import { resetDeltaSyncRegistry } from '#lib/sync/deltaSyncRegistry';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';
import { clearTombstones, signRevocation } from '#lib/sync/revocations';
import { getDeviceId, trustDevice } from '#lib/sync/ydocDevices';
import { FakeWebDavServer } from '../helpers/fakeWebDav';

const SNAPSHOT = snapshotName('2026-05-01T10:00:00.000Z', 'gone');
const KEPT_SNAPSHOT = snapshotName('2026-05-01T10:00:00.000Z', 'stays');

let counter = 0;
let server: FakeWebDavServer;
let settingsStore: CrdtSettingsStore;

const folder = async () => (await configuredFolders())[0];
const names = () => [...server.files.keys()];

/** What a removed device left in the folder, under its ID and a legacy one, beside another's. */
async function fillFolder() {
	// Sets the storage up first: files in a folder without a marker are asked about.
	await openFolder(await folder());
	const bytes = new TextEncoder().encode('x');
	for (const key of [
		'crdt/xacts/gone.1.upd',
		'crdt/scx/gone.ack',
		'crdt/settings/gone-old.ydoc',
		'manifests/gone.json',
		'devices/gone.json',
		`history/${SNAPSHOT}`,
		'manifests/stays.json',
		'devices/stays.json',
		`history/${KEPT_SNAPSHOT}`
	]) {
		server.seed(key, bytes);
	}
}

const ofRemoved = () => names().filter((n) => n.includes('gone') && !n.startsWith('revocations/'));

const trustedGone = () =>
	db.peers.put(
		Object.assign(new TrustedPeer(), {
			id: 'gone',
			name: 'Old phone',
			trustedAt: '2026-01-01T00:00:00Z',
			legacyIds: ['gone-old']
		})
	);

const unreachable = () => vi.spyOn(server, 'list').mockRejectedValue(new Error('Offline'));

beforeEach(async () => {
	await Promise.all([db.deviceSettings.clear(), db.peers.clear(), db.revocations.clear()]);
	resetDeltaSyncRegistry();
	resetUploadQueue();
	counter++;
	server = new FakeWebDavServer();
	mocks.server = server;
	setHistoryFiles(new MemoryRemoteStore());
	settingsStore = new CrdtSettingsStore(`removal-test-settings-${counter}`);
	setSettingsStore(settingsStore);
	setScxStore(new CrdtScxStore(`removal-test-scx-${counter}`));
	setXactStore(new CrdtXactStore(`removal-test-xacts-${counter}`, async () => 'A'));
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
	resetUploadQueue();
	settingsStore.close();
	vi.restoreAllMocks();
});

describe('removing a device', () => {
	it('deletes everything it has in the folder, its snapshots included, and tells the others', async () => {
		await trustedGone();
		await fillFolder();

		expect(await removeDevice('gone')).toEqual([]);

		expect(ofRemoved()).toEqual([]);
		expect(names()).toEqual(
			expect.arrayContaining([
				'manifests/stays.json',
				'devices/stays.json',
				`history/${KEPT_SNAPSHOT}`,
				'revocations/gone.json'
			])
		);
		expect(await db.peers.get('gone')).toBeUndefined();
		expect((await db.revocations.get('gone'))?.status).toBe('evicted');
		expect(await loadPendingRemovals()).toEqual([]);
	});

	it('removes a device that is not trusted here, under the IDs it was found by', async () => {
		await fillFolder();

		await removeDevice('gone', ['gone-old']);

		expect(ofRemoved()).toEqual([]);
		expect(names()).toContain('revocations/gone.json');
	});

	it('refuses to remove this device', async () => {
		await expect(removeDevice(await getDeviceId())).rejects.toThrow('cannot remove itself');
		expect(await loadPendingRemovals()).toEqual([]);
		expect(await db.revocations.count()).toBe(0);
	});

	it('replaces the record of an earlier removal in the folder', async () => {
		await removeDevice('gone');
		const first = (await db.revocations.get('gone'))!.record;
		await clearTombstones(['gone']);
		await new Promise((resolve) => setTimeout(resolve, 5));

		await removeDevice('gone');

		const stored = server.files.get('revocations/gone.json')!;
		const record = JSON.parse(new TextDecoder().decode(stored as Uint8Array));
		expect(record.at).toBeGreaterThan(first.at);
	});
});

describe('before and after', () => {
	it('counts the snapshots that would go, and changes nothing', async () => {
		await fillFolder();
		// Only what is not a delta, which these made-up files cannot be read as.
		await server.delete('crdt/xacts/gone.1.upd');
		await server.delete('crdt/settings/gone-old.ydoc');
		const before = names();

		const check = await checkRemoval(['gone', 'gone-old']);

		expect(check).toMatchObject({ snapshots: 1, unchecked: [], storage: true });
		expect(names()).toEqual(before);
	});

	it('says what it could not check, with the snapshots it saw', async () => {
		await fillFolder();

		const check = await checkRemoval(['gone', 'gone-old']);

		expect(check.snapshots).toBe(1);
		expect(check.unchecked).toMatchObject([{ channel: 'webdav' }]);
	});

	/** An untrusted device that uploads one transaction to the folder, as delta sync does. */
	async function uploadFromStranger() {
		const key = await generateDeviceKey();
		const id = await deviceIdFromPublicKey(key.publicKey);
		const self = { id, privateKey: key.privateKey };
		const sealed = await openFolder(await folder());
		await publishDeviceRecord(sealed, self, { name: 'Stranger', publicKey: key.publicKey });
		const store = new CrdtXactStore(`removal-test-stranger-${counter}`, async () => id);
		await store.initialize();
		await store.append('2026-01-01 * "Shop" "Food"\n  Expenses:Food  1.00 EUR\n  Assets:Cash\n');
		const sync = new DeltaSync({
			kind: 'xacts',
			deviceId: id,
			doc: store,
			remote: new SignedRemoteStore(sealed, { self, publicKeyOf: async () => key.publicKey }),
			storage: { load: async () => null, save: async () => {} }
		});
		await sync.upload();
		return { id, key };
	}

	const contents = () => new Map(server.files);

	it('counts what an untrusted device has that is not merged here, and writes nothing', async () => {
		const { id } = await uploadFromStranger();
		const before = contents();
		const mine = await (await getXactStore()).contentHash();

		const check = await checkRemoval([id]);

		expect(check).toMatchObject({ unmerged: { settings: 0, xacts: 1, scx: 0 }, unchecked: [] });
		expect(contents()).toEqual(before);
		expect(await (await getXactStore()).contentHash()).toBe(mine);
		expect(await db.peers.count()).toBe(0);
	});

	it('applies no removal while looking, not even one of this device', async () => {
		const { id, key } = await uploadFromStranger();
		const me = await getDeviceId();
		server.seed(
			`revocations/${me}.json`,
			new TextEncoder().encode(JSON.stringify(await signRevocation(key, id, me)))
		);
		const before = contents();

		await checkRemoval([id]);

		expect(contents()).toEqual(before);
		expect(await deviceSettings.get(DeviceSettingKeys.signedOut)).toBeNull();
		expect(await db.revocations.count()).toBe(0);
	});

	it('cannot tell where it would have to set the storage up', async () => {
		server.seed('crdt/xacts/gone.1.upd', new TextEncoder().encode('x'));
		const before = contents();

		const check = await checkRemoval(['gone']);

		expect(check.unchecked).toMatchObject([{ channel: 'webdav' }]);
		expect(contents()).toEqual(before);
	});

	it('says so when there is no storage to check', async () => {
		await db.deviceSettings.delete(DeviceSettingKeys.webdavSettings);

		expect(await checkRemoval(['gone'])).toMatchObject({ storage: false, unchecked: [] });
	});

	it('gives this device no notice of its own removal', async () => {
		await trustedGone();

		await removeDevice('gone');

		expect((await db.revocations.get('gone'))?.seen).toBe(true);
	});

	it('is no longer passed on once the device is trusted again', async () => {
		await removeDevice('gone');

		await trustDevice('gone', 'Old phone');

		expect((await db.revocations.get('gone'))?.status).toBe('readmitted');
	});
});

describe('storage that cannot be reached', () => {
	it('is pending, with the device removed here already', async () => {
		await trustedGone();
		await fillFolder();
		unreachable();

		const failures = await removeDevice('gone');

		expect(failures).toMatchObject([{ device: 'gone', channel: 'webdav' }]);
		expect(await db.peers.get('gone')).toBeUndefined();
		expect(await loadPendingRemovals()).toMatchObject([
			{ device: 'gone', ids: ['gone', 'gone-old'], folders: [{ channel: 'webdav' }] }
		]);
		expect(ofRemoved()).not.toEqual([]);
	});

	async function pendingRemoval() {
		await trustedGone();
		await fillFolder();
		const spy = unreachable();
		await removeDevice('gone');
		spy.mockRestore();
	}

	it('is cleaned up later', async () => {
		await pendingRemoval();

		expect(await cleanUpRemovals(await folder())).toEqual([]);

		expect(ofRemoved()).toEqual([]);
		expect(await loadPendingRemovals()).toEqual([]);
	});

	it('is cleaned up by Sync now', async () => {
		await pendingRemoval();

		await syncFolderNow(await folder());

		expect(ofRemoved()).toEqual([]);
		expect(await loadPendingRemovals()).toEqual([]);
	});

	it('is cleaned up by the upload queue, also without automatic upload', async () => {
		await pendingRemoval();

		await flush('webdav');

		expect(ofRemoved()).toEqual([]);
		expect(await loadPendingRemovals()).toEqual([]);
	});

	it('is listed, until a person gives up on it', async () => {
		await pendingRemoval();
		expect(await listPendingCleanUps()).toMatchObject([
			{ device: 'gone', name: 'Old phone', folders: [{ channel: 'webdav', configured: true }] }
		]);
		await db.deviceSettings.delete(DeviceSettingKeys.webdavSettings);
		expect((await listPendingCleanUps())[0].folders[0].configured).toBe(false);

		await dismissPendingRemoval('gone');

		expect(await listPendingCleanUps()).toEqual([]);
		expect(ofRemoved()).not.toEqual([]);
		expect((await db.revocations.get('gone'))?.status).toBe('evicted');
	});

	it('is tried again when asked', async () => {
		await pendingRemoval();

		expect(await retryPendingRemovals()).toEqual([]);

		expect(ofRemoved()).toEqual([]);
	});

	it('keeps the data of a device that was approved again meanwhile', async () => {
		await pendingRemoval();
		await clearTombstones(['gone', 'gone-old']);

		await cleanUpRemovals(await folder());

		expect(ofRemoved()).not.toEqual([]);
		expect(await loadPendingRemovals()).toEqual([]);
	});

	it('keeps the data of a device that was trusted again meanwhile', async () => {
		await pendingRemoval();
		await trustDevice('gone', 'Old phone');

		await cleanUpRemovals(await folder());

		expect(ofRemoved()).not.toEqual([]);
		expect(await loadPendingRemovals()).toEqual([]);
	});
});
