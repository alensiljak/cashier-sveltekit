/*
    The upload queue: when an upload goes, what waits and how it is previewed without a connection,
    the queue across a restart and while offline, and retries. Settings run on fake IndexedDB; the
    WebDAV folder is in memory; the stores are real.
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const mocks = vi.hoisted(() => ({
	/** The WebDAV folder, a FakeWebDavServer. */
	server: undefined as unknown,
	clientArgs: [] as unknown[][],
	getXactStore: vi.fn(),
	notify: vi.fn(),
	notifyFailure: vi.fn()
}));
vi.mock('#lib/utils/webdav', () => ({
	WebDavClient: class {
		constructor(...args: unknown[]) {
			mocks.clientArgs.push(args);
			// Every client talks to the one folder.
			return mocks.server as object;
		}
	}
}));
vi.mock('#lib/storage/xactStoreRegistry', () => ({ getXactStore: mocks.getXactStore }));
vi.mock('#lib/utils/notifier', () => ({
	default: { success: mocks.notify, error: mocks.notifyFailure, warning: vi.fn(), info: vi.fn() }
}));

import db from '#lib/data/db';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { setHistoryFiles } from '#lib/services/history/history';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';
import {
	flush,
	refreshWaiting,
	resetUploadQueue,
	RETRY_DELAYS_MS,
	scheduleUpload,
	startUploadQueue,
	uploadQueue,
	waitingCount
} from '#lib/services/uploadQueue';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { resetDeltaSyncRegistry } from '#lib/sync/deltaSyncRegistry';
import { getDeviceId } from '#lib/sync/ydocDevices';
import { FakeWebDavServer } from '../helpers/fakeWebDav';

// Unencrypted, so that no security key is needed (see folderStorage.test.ts for encryption).
const CFG = { url: 'https://dav.example.com/', username: 'alice', password: 'pw', encrypt: false };
const MINUTE = 60_000;
/** The first upload in the file lazily imports the sync modules, which is slow on a cold run. */
const SLOW = { timeout: 10_000 };

const xact = (payee = 'Shop') => `2025-01-01 * "${payee}" "Food"
  Expenses:Groceries   10.00 EUR
  Assets:Bank:Checking
`;

let dbCounter = 0;
let dbName = '';
let store: CrdtXactStore;
let server: FakeWebDavServer;
let stop: (() => void) | undefined;

async function openStore() {
	const opened = new CrdtXactStore(dbName, async () => 'A');
	await opened.initialize();
	mocks.getXactStore.mockResolvedValue(opened);
	return opened;
}

async function configure({ auto = true, cfg = CFG as unknown } = {}) {
	await deviceSettings.set(DeviceSettingKeys.webdavAutoUpload, auto);
	await deviceSettings.set(DeviceSettingKeys.webdavSettings, cfg);
}

const deltaPuts = () => [...server.files.keys()].filter((n) => n.endsWith('.upd')).sort();
const queue = () => get(uploadQueue).webdav;
const waiting = async () => {
	await refreshWaiting('webdav');
	return queue().waiting;
};
const changesOf = async () => (await waiting()).flatMap((s) => s.changes);

/** Lets the app run until the upload timer is set, which waits for a setting to be read. */
async function scheduled() {
	await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThanOrEqual(2), SLOW);
}

beforeEach(async () => {
	server = new FakeWebDavServer();
	mocks.server = server;
	mocks.clientArgs.length = 0;
	mocks.notify.mockReset();
	mocks.notifyFailure.mockReset();
	// What a previous test left as the delta-sync progress would say the folder holds more than it does.
	await db.deviceSettings.clear();
	resetDeltaSyncRegistry();
	// No snapshots, unless a test makes one (see historyCopies.test.ts).
	setHistoryFiles(new MemoryRemoteStore());
	dbName = `test-upload-queue-${++dbCounter}`;
	store = await openStore();
	await store.append(xact());
	await configure();
	resetUploadQueue();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
	stop?.();
	stop = undefined;
	resetUploadQueue();
	vi.useRealTimers();
	// An upload may still be awaiting its lazy imports; let it finish under this test's settings.
	await new Promise((resolve) => setTimeout(resolve, 50));
	vi.restoreAllMocks();
});

describe('the delay', () => {
	it('is 2 minutes after the last change', async () => {
		scheduleUpload();
		await scheduled();
		await vi.advanceTimersByTimeAsync(MINUTE);
		scheduleUpload();
		await scheduled();
		await vi.advanceTimersByTimeAsync(2 * MINUTE - 1);

		expect(deltaPuts()).toEqual([]);

		await vi.advanceTimersByTimeAsync(1);
		await vi.waitFor(() => expect(mocks.notify).toHaveBeenCalledTimes(1), SLOW);
		expect(deltaPuts()).toEqual([`crdt/xacts/${await getDeviceId()}.000001.upd`]);
		expect(mocks.notify).toHaveBeenCalledWith('Working set uploaded to WebDAV');
		expect(mocks.clientArgs[0]).toEqual([CFG.url, CFG.username, CFG.password]);
		expect(queue().lastUpload).toBeInstanceOf(Date);
	});

	it('can be set', async () => {
		await deviceSettings.set(DeviceSettingKeys.uploadDelayMinutes, 10);
		scheduleUpload();
		await scheduled();
		await vi.advanceTimersByTimeAsync(9 * MINUTE);

		expect(deltaPuts()).toEqual([]);

		await vi.advanceTimersByTimeAsync(MINUTE);
		await vi.waitFor(() => expect(deltaPuts()).toHaveLength(1), SLOW);
	});
});

describe('what waits', () => {
	it('is shown without a connection', async () => {
		const get = vi.spyOn(server, 'get');
		const list = vi.spyOn(server, 'list');

		const [stores] = [await waiting()];

		expect(stores.map((s) => s.kind)).toEqual(['xacts']);
		expect(stores[0].changes).toMatchObject([{ action: 'add', record: { payee: 'Shop' } }]);
		expect(waitingCount(queue())).toBe(1);
		expect(get).not.toHaveBeenCalled();
		expect(list).not.toHaveBeenCalled();
	});

	it('tells new, changed and deleted records apart, a deleted one without its content', async () => {
		const edited = await store.append(xact('Cafe'));
		const removed = await store.append(xact('Bakery'));
		await flush('webdav');
		expect(await waiting()).toEqual([]);

		await store.update(edited.id, xact('Bar'));
		await store.remove(removed.id);
		const added = await store.append(xact('Kiosk'));
		const brief = await store.append(xact('Gone again'));
		await store.remove(brief.id);

		const changes = await changesOf();
		expect(changes).toHaveLength(3);
		expect(changes).toContainEqual(expect.objectContaining({ id: edited.id, action: 'update' }));
		expect(changes).toContainEqual(expect.objectContaining({ id: added.id, action: 'add' }));
		expect(changes).toContainEqual({ id: removed.id, action: 'delete' });
	});

	it('does not list earlier deletions after a failed upload', async () => {
		const removed = await store.append(xact('Bakery'));
		await flush('webdav');
		await store.remove(removed.id);
		await flush('webdav');
		await store.append(xact('Kiosk'));
		server.putStatus = 507;
		await flush('webdav');

		expect((await changesOf()).map((c) => c.action)).toEqual(['add']);
	});

	it('is empty after the upload', async () => {
		await flush('webdav');

		expect(queue().waiting).toEqual([]);
		expect(await waiting()).toEqual([]);
	});
});

describe('across a restart', () => {
	/** As after closing the app: nothing is left but what was saved. */
	async function restart() {
		resetDeltaSyncRegistry();
		resetUploadQueue();
		store = await openStore();
	}

	it('keeps the changes, deletions included, and uploads them at start', async () => {
		await configure({ auto: false });
		const removed = await store.append(xact('Bakery'));
		await flush('webdav', { manual: true });
		await store.remove(removed.id);
		await store.append(xact('Kiosk'));
		await waiting();

		await restart();

		expect((await changesOf()).map((c) => c.action).sort()).toEqual(['add', 'delete']);
		await configure({ auto: true });
		stop = startUploadQueue();
		await vi.waitFor(() => expect(deltaPuts()).toHaveLength(2), SLOW);
		await vi.waitFor(() => expect(queue().waiting).toEqual([]), SLOW);
	});
});

describe('while offline', () => {
	it('waits, and uploads when the connection returns', async () => {
		const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		stop = startUploadQueue();
		await flush('webdav');

		expect(deltaPuts()).toEqual([]);
		expect(waitingCount(queue())).toBe(1);
		expect(mocks.notifyFailure).not.toHaveBeenCalled();

		online.mockReturnValue(true);
		window.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(deltaPuts()).toHaveLength(1), SLOW);
	});

	it('says so on Upload now', async () => {
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);

		expect(await flush('webdav', { manual: true })).toEqual(['This device is offline']);
		expect(queue().error).toBe('This device is offline');
	});
});

describe('leaving the app', () => {
	it('uploads without waiting for the delay', async () => {
		await configure({ auto: false });
		stop = startUploadQueue();
		await flush('webdav');
		await configure({ auto: true });
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');

		document.dispatchEvent(new Event('visibilitychange'));

		await vi.waitFor(() => expect(deltaPuts()).toHaveLength(1), SLOW);
	});
});

describe('automatic upload off', () => {
	beforeEach(() => configure({ auto: false }));

	it('shows what waits and leaves it', async () => {
		await flush('webdav');

		expect(deltaPuts()).toEqual([]);
		expect(waitingCount(queue())).toBe(1);
	});

	it('uploads on Upload now', async () => {
		expect(await flush('webdav', { manual: true })).toEqual([]);

		expect(deltaPuts()).toHaveLength(1);
	});
});

describe('a failed upload', () => {
	it('is reported once, and retried until it succeeds', async () => {
		server.putStatus = 507;

		const errors = await flush('webdav');

		expect(errors[0]).toContain('507');
		expect(queue().error).toContain('507');
		expect(mocks.notify).not.toHaveBeenCalled();
		expect(mocks.notifyFailure).toHaveBeenCalledWith(
			expect.stringMatching(/^Upload to WebDAV failed: .*507/),
			expect.objectContaining({ label: 'Retry' }),
			expect.any(Number)
		);

		await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
		await flush('webdav', {});
		expect(mocks.notifyFailure).toHaveBeenCalledTimes(1);

		server.putStatus = 0;
		await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS.at(-1)!);
		await vi.waitFor(() => expect(deltaPuts()).toHaveLength(1), SLOW);
		await vi.waitFor(() => expect(queue().error).toBeUndefined(), SLOW);
	});

	it('is not retried on a timer when the user has to decide something first', async () => {
		// Encryption is wanted, and there is no security key.
		await configure({ cfg: { ...CFG, encrypt: true } });

		await flush('webdav');

		expect(queue().error).toContain('security key');
		expect(vi.getTimerCount()).toBe(0);
		expect(deltaPuts()).toEqual([]);
	});
});

describe('a channel that is not set up', () => {
	it('has nothing waiting', async () => {
		await configure({ cfg: { url: '', username: '', password: '' } });

		await flush('webdav');

		expect(queue().waiting).toEqual([]);
		expect(deltaPuts()).toEqual([]);
	});
});
