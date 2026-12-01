/*
    The copies of the history in the channels (doc/backup.md#where-they-are): which snapshots are
    uploaded and removed, the form they have there, converting them, and downloading one. The
    stores, signatures and encryption are real; the WebDAV folder and the history are in memory.
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const mocks = vi.hoisted(() => ({
	/** The WebDAV folder, a FakeWebDavServer. */
	server: undefined as unknown,
	notify: vi.fn(),
	notifyFailure: vi.fn()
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
	default: { success: mocks.notify, error: mocks.notifyFailure, warning: vi.fn(), info: vi.fn() }
}));
vi.mock('#lib/utils/opfsExport', () => ({ collectExportableFiles: async () => [] }));

import db from '#lib/data/db';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { compressBackup, decodeBackup, fileLock } from '#lib/services/backup';
import { syncFolderNow } from '#lib/services/folder/crdtSync';
import { configuredFolders } from '#lib/services/folder/folders';
import { setFolderEncryption, useStorage } from '#lib/services/folder/storage';
import {
	copyLocations,
	copySnapshots,
	downloadSnapshot,
	listCopies,
	waitingSnapshots
} from '#lib/services/history/copies';
import {
	listSnapshots,
	saveSnapshotNow,
	setHistoryFiles,
	setKeep
} from '#lib/services/history/history';
import { setHistoryOption } from '#lib/services/history/options';
import { setSecurityKey } from '#lib/services/securityKey';
import {
	flush,
	refreshWaiting,
	resetUploadQueue,
	startUploadQueue,
	uploadQueue,
	waitingCount
} from '#lib/services/uploadQueue';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { defaultChannels } from '#lib/sync/channels';
import { resetDeltaSyncRegistry } from '#lib/sync/deltaSyncRegistry';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';
import { FakeWebDavServer } from '../helpers/fakeWebDav';

const KEY = 'a long security key';
const NEW_KEY = 'another security key';
const SLOW = { timeout: 10_000 };

let counter = 0;
let server: FakeWebDavServer;
let history: MemoryRemoteStore;
let settingsStore: CrdtSettingsStore;
let scxStore: CrdtScxStore;

const DAY = 24 * 60 * 60 * 1000;
const at = (days: number) => new Date(Date.UTC(2026, 0, 1) + days * DAY);

const addScx = (payee: string) =>
	scxStore.addMany([
		{
			nextDate: '2026-01-01',
			period: 'months',
			count: 1,
			endDate: null,
			transaction: { date: '2026-01-01', payee, postings: [], meta: {} }
		}
	]);

const configure = (encrypt = false) =>
	deviceSettings.set(DeviceSettingKeys.webdavSettings, {
		url: 'https://dav.example.com/',
		username: 'alice',
		password: 'pw',
		encrypt
	});

const folder = async () => (await configuredFolders())[0];
const copy = async () => copySnapshots(await folder());
const copyNames = () =>
	[...server.files.keys()]
		.filter((name) => name.startsWith('history/'))
		.map((name) => name.slice('history/'.length))
		.sort();
const stored = (name: string) => server.files.get(`history/${name}`) as Uint8Array<ArrayBuffer>;
const local = async (name: string) => (await history.get(name)) as Uint8Array<ArrayBuffer>;
const textOf = async (bytes: Uint8Array<ArrayBuffer>, passphrase?: string) =>
	(await decodeBackup(bytes, passphrase)).content;
const waitingNames = async () => (await waitingSnapshots((await folder()).id)).map((s) => s.name);

/** Saves a snapshot with Keep off, so that it can be removed. */
async function saveUnkept(day: number) {
	const name = (await saveSnapshotNow(at(day)))!;
	await setKeep(name, false);
	return name;
}

beforeEach(async () => {
	await db.deviceSettings.clear();
	resetDeltaSyncRegistry();
	resetUploadQueue();
	counter++;
	server = new FakeWebDavServer();
	mocks.server = server;
	mocks.notify.mockReset();
	mocks.notifyFailure.mockReset();
	history = new MemoryRemoteStore();
	setHistoryFiles(history);
	settingsStore = new CrdtSettingsStore(`copies-test-settings-${counter}`);
	scxStore = new CrdtScxStore(`copies-test-scx-${counter}`);
	setSettingsStore(settingsStore);
	setScxStore(scxStore);
	setXactStore(new CrdtXactStore(`copies-test-xacts-${counter}`, async () => 'A'));
	await settingsStore.initialize();
	await configure();
	await addScx('First');
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	resetUploadQueue();
	settingsStore.close();
	vi.restoreAllMocks();
});

describe('what is uploaded', () => {
	it('is each of this device’s snapshots, once, as it is in readable storage', async () => {
		const first = (await saveSnapshotNow(at(0)))!;
		const second = (await saveSnapshotNow(at(1)))!;

		const lines = await copy();

		expect(lines.map((l) => [l.path, l.outcome])).toEqual([
			[`history/${first}`, 'uploaded'],
			[`history/${second}`, 'uploaded']
		]);
		expect(stored(first)).toEqual(await local(first));
		expect(await waitingNames()).toEqual([]);
		expect(await copy()).toEqual([]);
		expect(await copyLocations()).toEqual(
			new Map([
				[first, ['webdav']],
				[second, ['webdav']]
			])
		);
	});

	it('does not bring back a copy that was deleted in the storage', async () => {
		const name = (await saveSnapshotNow(at(0)))!;
		await copy();
		server.files.delete(`history/${name}`);

		await copy();

		expect(copyNames()).toEqual([]);
	});

	it('leaves out another device’s snapshots', async () => {
		const mine = (await saveSnapshotNow(at(0)))!;
		const other = `20250101T000000000Z_other-device.json.gz`;
		const file = JSON.parse(await textOf(await local(mine)));
		delete file.signature;
		file.snapshot = { ...file.snapshot, device: 'other-device' };
		await history.put(other, await compressBackup(JSON.stringify(file)));

		await copy();

		expect(copyNames()).toEqual([mine]);
	});

	it('is everything again in storage that took the place of what was lost', async () => {
		const name = (await saveSnapshotNow(at(0)))!;
		await copy();
		server.files.clear();

		expect(await waitingNames()).toEqual([]);
		await useStorage(await folder());
		expect(await waitingNames()).toEqual([name]);
	});

	it('reports a failure, and leaves the snapshot waiting', async () => {
		const name = (await saveSnapshotNow(at(0)))!;
		await copy();
		await saveSnapshotNow(at(1));
		server.putStatus = 507;

		const lines = await copy();

		expect(lines).toMatchObject([{ item: 'history', outcome: 'error' }]);
		expect(await waitingNames()).toHaveLength(1);
		expect(copyNames()).toEqual([name]);
	});
});

describe('removing copies', () => {
	beforeEach(() => setHistoryOption('limit', 1));

	it('follows the removal of this device’s own snapshots', async () => {
		const first = await saveUnkept(0);
		await copy();
		const second = await saveUnkept(1);
		// The third makes the first the one beyond the limit.
		await saveSnapshotNow(at(2));
		expect((await listSnapshots()).map((s) => s.name)).not.toContain(first);

		const lines = await copy();

		expect(lines).toContainEqual(
			expect.objectContaining({ path: `history/${first}`, outcome: 'deleted' })
		);
		expect(copyNames()).toContain(second);
		expect(copyNames()).not.toContain(first);
	});

	it('never uploads one that was removed before', async () => {
		const first = await saveUnkept(0);
		await saveUnkept(1);
		await saveSnapshotNow(at(2));

		await copy();

		expect(copyNames()).not.toContain(first);
	});

	it('does not follow from a history that was lost', async () => {
		const name = (await saveSnapshotNow(at(0)))!;
		await copy();
		setHistoryFiles(new MemoryRemoteStore());
		await saveSnapshotNow(at(1));

		await copy();

		expect(copyNames()).toContain(name);
		expect(copyNames()).toHaveLength(2);
	});
});

describe('the upload queue', () => {
	const queue = () => get(uploadQueue).webdav;
	const uploadChanges = () => flush('webdav', { manual: true });

	it('shows a waiting snapshot, which only Upload now uploads', async () => {
		await uploadChanges();
		const name = (await saveSnapshotNow(at(0)))!;
		await deviceSettings.set(DeviceSettingKeys.webdavAutoUpload, true);
		await addScx('Second');

		await flush('webdav');

		expect(copyNames()).toEqual([]);
		expect(queue().snapshots).toEqual([at(0).toISOString()]);
		expect(waitingCount(queue())).toBe(1);

		mocks.notify.mockClear();
		expect(await flush('webdav', { manual: true })).toEqual([]);

		expect(copyNames()).toEqual([name]);
		expect(waitingCount(queue())).toBe(0);
		expect(mocks.notify).toHaveBeenCalledWith('1 history snapshot uploaded to WebDAV');
	});

	it('shows a snapshot as soon as it is saved', async () => {
		const stop = startUploadQueue();
		try {
			await flush('webdav');
			// The queue watches the history once its module is loaded.
			await new Promise((resolve) => setTimeout(resolve, 0));

			await saveSnapshotNow(at(0));

			await vi.waitFor(() => expect(queue().snapshots).toHaveLength(1), SLOW);
		} finally {
			stop();
		}
	});

	it('reports a snapshot that could not be uploaded', async () => {
		await uploadChanges();
		await saveSnapshotNow(at(0));
		server.putStatus = 507;

		const errors = await flush('webdav', { manual: true });

		expect(errors).toEqual([expect.stringContaining('507')]);
		expect(queue().error).toContain('507');
		// An automatic upload does not retry it, and does not forget that it failed.
		await flush('webdav');
		await refreshWaiting('webdav');
		expect(queue().error).toContain('507');
		expect(queue().snapshots).toHaveLength(1);
	});
});

describe('Sync now and the status', () => {
	it('uploads the waiting snapshots, which until then count as changes', async () => {
		await syncFolderNow(await folder());
		const name = (await saveSnapshotNow(at(0)))!;
		const channel = defaultChannels().find((c) => c.id === 'webdav')!;

		expect(await channel.check()).toMatchObject({ status: 'differs', pending: { upload: true } });

		const run = await syncFolderNow(await folder());

		expect(run.lines.filter((l) => l.outcome === 'error')).toEqual([]);
		expect(copyNames()).toEqual([name]);
		expect(await channel.check()).toMatchObject({ status: 'same' });
	});
});

describe('in encrypted storage', { timeout: 60_000 }, () => {
	beforeEach(async () => {
		await configure(true);
		await setSecurityKey(KEY);
	});

	it('has the form of a saved file, locked with the security key', async () => {
		const name = (await saveSnapshotNow(at(0)))!;

		await copy();

		expect(fileLock(stored(name))).toBe('securityKey');
		expect(await textOf(stored(name), KEY)).toBe(await textOf(await local(name)));
	});

	it('is converted with the storage, its content and signature unchanged', async () => {
		const name = (await saveSnapshotNow(at(0)))!;
		await copy();
		const content = await textOf(await local(name));
		expect(content).toContain('"signature"');

		await setSecurityKey(NEW_KEY, KEY);
		await setFolderEncryption(await folder(), true);
		expect(await textOf(stored(name), NEW_KEY)).toBe(content);

		await setFolderEncryption(await folder(), false);
		expect(fileLock(stored(name))).toBeNull();
		expect(await textOf(stored(name))).toBe(content);
		expect(await downloadSnapshot(await folder(), name)).toBe(content);

		await setFolderEncryption(await folder(), true);
		expect(await textOf(stored(name), NEW_KEY)).toBe(content);
		expect(await downloadSnapshot(await folder(), name)).toBe(content);
		// Converting is not uploading again.
		expect(await waitingNames()).toEqual([]);
	});

	it('is refused when readable, and a conversion does not make it look otherwise', async () => {
		const name = (await saveSnapshotNow(at(0)))!;
		await copy();
		const readable = await local(name);
		server.seed(`history/${name}`, readable);

		await expect(downloadSnapshot(await folder(), name)).rejects.toThrow(/not encrypted/);

		await setSecurityKey(NEW_KEY, KEY);
		await setFolderEncryption(await folder(), true);
		expect(stored(name)).toEqual(readable);
	});
});

describe('downloading a snapshot', () => {
	let name = '';
	beforeEach(async () => {
		name = (await saveSnapshotNow(at(0)))!;
		await copy();
	});

	it('returns its content, and adds nothing to the history', async () => {
		const before = history.objects.size;
		setHistoryFiles(history);

		expect(await listCopies(await folder())).toEqual([name]);
		expect(await downloadSnapshot(await folder(), name)).toBe(await textOf(await local(name)));
		expect(history.objects.size).toBe(before);
	});

	it('refuses one whose name does not match its content', async () => {
		const renamed = name.replace('20260101', '20260301');
		server.seed(`history/${renamed}`, stored(name));

		await expect(downloadSnapshot(await folder(), renamed)).rejects.toThrow(/name says/);
	});

	it('refuses one that was changed', async () => {
		const content = await textOf(stored(name));
		server.seed(`history/${name}`, await compressBackup(content.replace('"manual"', '"age"')));

		await expect(downloadSnapshot(await folder(), name)).rejects.toThrow(/signature/);
	});
});
