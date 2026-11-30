/*
    Signing out (doc/backup.md#signing-out): each row of the table there, and what a removed device
    loses. The stores, signatures and delta sync are real; the WebDAV folder is in memory.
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
import { configuredFolders, saveWebDavSettings } from '#lib/services/folder/folders';
import { openFolder } from '#lib/services/folder/storage';
import { loadStorageState, updateStorageState } from '#lib/services/folder/storageState';
import { setHistoryFiles } from '#lib/services/history/history';
import { removeDevice } from '#lib/services/removal';
import {
	loadSignedOut,
	noteSecretsEntered,
	removalCounts,
	SignedOutError
} from '#lib/services/signOut';
import { resetUploadQueue } from '#lib/services/uploadQueue';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { resetDeltaSyncRegistry } from '#lib/sync/deltaSyncRegistry';
import { deviceIdFromPublicKey, signMessage } from '#lib/sync/deviceKey';
import { signDeviceRecord } from '#lib/sync/deviceRecords';
import { toBase64 } from '#lib/sync/encoding';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';
import { revocationKey, signRevocation } from '#lib/sync/revocations';
import { getDeviceId } from '#lib/sync/ydocDevices';
import { FakeWebDavServer } from '../helpers/fakeWebDav';

const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));

let counter = 0;
let server: FakeWebDavServer;
let settingsStore: CrdtSettingsStore;
let me: string;

const folder = async () => (await configuredFolders()).find((f) => f.channel === 'webdav')!;
const names = () => [...server.files.keys()];
const password = async () =>
	(await deviceSettings.get<{ password: string }>(DeviceSettingKeys.webdavSettings))?.password;

/** A device this one has never heard of. */
async function stranger(name = 'New phone') {
	const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, [
		'sign',
		'verify'
	]);
	const publicKey = toBase64(new Uint8Array(await crypto.subtle.exportKey('spki', pair.publicKey)));
	const id = await deviceIdFromPublicKey(publicKey);
	return { id, name, publicKey, key: { publicKey, privateKey: pair.privateKey } };
}

/** The stranger removes `revoked`: its device record and the signed removal are in the folder. */
async function removalInStorage(
	revoked: string,
	{ at = Date.now(), record = true }: { at?: number; record?: boolean } = {}
) {
	const by = await stranger();
	if (record) {
		const self = { id: by.id, privateKey: by.key.privateKey };
		const info = { name: by.name, publicKey: by.publicKey };
		server.seed(`devices/${by.id}.json`, encode(await signDeviceRecord(self, info)));
	}
	const removal = await signRevocation(by.key, by.id, revoked, at);
	server.seed(revocationKey(revoked), encode(removal));
	return { by, removal };
}

/** Everything a device can hold that signing out concerns. */
async function saveSecrets() {
	await deviceSettings.set(DeviceSettingKeys.s3Settings, {
		endpoint: 'https://s3.example.com',
		bucket: 'b',
		prefix: '',
		accessKeyId: 'id',
		secretAccessKey: 'secret'
	});
	await deviceSettings.set(DeviceSettingKeys.proxy, { url: 'https://p.example.com', key: 'k' });
	await deviceSettings.set(DeviceSettingKeys.mistralApiKey, 'mistral');
	await deviceSettings.set(DeviceSettingKeys.securityKey, 'a long security key');
	await deviceSettings.set(DeviceSettingKeys.securityKeyHash, { v: 1 });
	await deviceSettings.set(DeviceSettingKeys.syncGroupSecret, 'group');
	await deviceSettings.set(DeviceSettingKeys.s3EarlierPassphrase, 'earlier');
	await updateStorageState('other', {
		storageId: 'kept',
		rekeyFrom: 'old key',
		converting: { from: 'old key', to: 'a long security key' }
	});
}

beforeEach(async () => {
	await Promise.all([db.deviceSettings.clear(), db.peers.clear(), db.revocations.clear()]);
	resetDeltaSyncRegistry();
	resetUploadQueue();
	counter++;
	server = new FakeWebDavServer();
	mocks.server = server;
	setHistoryFiles(new MemoryRemoteStore());
	settingsStore = new CrdtSettingsStore(`signout-test-settings-${counter}`);
	setSettingsStore(settingsStore);
	setScxStore(new CrdtScxStore(`signout-test-scx-${counter}`));
	setXactStore(new CrdtXactStore(`signout-test-xacts-${counter}`, async () => 'A'));
	await settingsStore.initialize();
	await deviceSettings.set(DeviceSettingKeys.webdavSettings, {
		url: 'https://dav.example.com/',
		username: 'alice',
		password: 'pw',
		encrypt: false
	});
	me = await getDeviceId();
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	// Sets the storage up first: files in a folder without a marker are asked about.
	await openFolder(await folder());
});

afterEach(() => {
	resetUploadQueue();
	settingsStore.close();
	vi.restoreAllMocks();
});

describe('a removal of this device in its storage', () => {
	it('signs out, also from a signer that is not trusted here', async () => {
		await saveSecrets();
		const { by } = await removalInStorage(me);

		await expect(openFolder(await folder())).rejects.toThrow(SignedOutError);

		expect(await password()).toBe('');
		expect(await loadSignedOut()).toMatchObject({ byName: by.name, seen: false });
	});

	it('removes every credential and keeps the rest', async () => {
		await saveSecrets();
		await removalInStorage(me);

		await expect(openFolder(await folder())).rejects.toThrow(SignedOutError);

		const get = <T>(key: string) => deviceSettings.get<T>(key);
		expect(await get(DeviceSettingKeys.webdavSettings)).toMatchObject({
			url: 'https://dav.example.com/',
			username: 'alice',
			password: ''
		});
		expect(await get(DeviceSettingKeys.s3Settings)).toMatchObject({
			bucket: 'b',
			accessKeyId: '',
			secretAccessKey: ''
		});
		expect(await get(DeviceSettingKeys.proxy)).toEqual({ url: 'https://p.example.com', key: '' });
		for (const key of [
			DeviceSettingKeys.mistralApiKey,
			DeviceSettingKeys.securityKey,
			DeviceSettingKeys.syncGroupSecret,
			DeviceSettingKeys.s3EarlierPassphrase
		]) {
			expect(await get(key), key).toBeNull();
		}
		expect(await get(DeviceSettingKeys.securityKeyHash)).toEqual({ v: 1 });
		expect(await loadStorageState('other')).toEqual({ storageId: 'kept' });
	});

	it('is found before anything is uploaded', async () => {
		await removalInStorage(me);
		const before = names();

		const { lines, session } = await syncFolderNow(await folder());

		expect(lines).toMatchObject([{ outcome: 'error', signedOut: true }]);
		expect(session).toBeNull();
		expect(names()).toEqual(before);
	});

	it('is signed so that the removed device can check it, by the device that removes it', async () => {
		await removeDevice('gone');

		expect(names()).toContain(`devices/${me}.json`);
	});

	it('does nothing when the signature cannot be checked', async () => {
		await removalInStorage(me, { record: false });

		await openFolder(await folder());

		expect(await password()).toBe('pw');
	});

	it('does nothing when the signature is wrong', async () => {
		const { by, removal } = await removalInStorage(me);
		const sig = await signMessage(by.key.privateKey, new TextEncoder().encode('something else'));
		server.seed(revocationKey(me), encode({ ...removal, sig }));

		await openFolder(await folder());

		expect(await password()).toBe('pw');
	});

	it('does nothing when it names another device under the name of this one', async () => {
		const { removal } = await removalInStorage('another');
		server.seed(revocationKey(me), encode(removal));

		await openFolder(await folder());

		expect(await password()).toBe('pw');
	});

	it('is not looked for by a screen that only looks', async () => {
		await removalInStorage(me);

		await openFolder(await folder(), { passive: true });

		expect(await password()).toBe('pw');
	});
});

describe('entering the secrets again', () => {
	it('makes an older removal count no more', async () => {
		await removalInStorage(me, { at: Date.now() - 1000 });
		await expect(openFolder(await folder())).rejects.toThrow(SignedOutError);

		await saveWebDavSettings({
			url: 'https://dav.example.com/',
			username: 'alice',
			password: 'pw',
			encrypt: false
		});

		await openFolder(await folder());
		expect(await password()).toBe('pw');
	});

	it('also counts when the clock of the removing device is ahead', async () => {
		const { removal } = await removalInStorage(me, { at: Date.now() + 3_600_000 });
		await expect(openFolder(await folder())).rejects.toThrow(SignedOutError);

		await noteSecretsEntered();

		expect(await removalCounts(removal)).toBe(false);
	});

	it('leaves a later removal in force', async () => {
		await noteSecretsEntered();
		await removalInStorage(me, { at: Date.now() + 1000 });

		await expect(openFolder(await folder())).rejects.toThrow(SignedOutError);
	});

	it('is not what saving the same connection does', async () => {
		await saveWebDavSettings({
			url: 'https://dav.example.com/',
			username: 'alice',
			password: 'pw',
			encrypt: false
		});

		expect(await deviceSettings.get(DeviceSettingKeys.secretsEnteredAt)).toBeNull();
	});
});

describe('what does not sign a device out', () => {
	it('a removal of another device by a signer that is not trusted', async () => {
		await db.peers.put(Object.assign(new TrustedPeer(), { id: 'other', name: 'Other' }));
		await removalInStorage('other');

		await syncFolderNow(await folder());

		expect(await password()).toBe('pw');
		expect(await db.peers.get('other')).toBeDefined();
	});

	it('storage that is empty: it pauses and keeps the secrets', async () => {
		server.files.clear();

		await expect(openFolder(await folder())).rejects.toThrow('is gone');

		expect(await password()).toBe('pw');
	});

	it('storage that cannot be reached', async () => {
		await removalInStorage(me);
		vi.spyOn(server, 'get').mockRejectedValue(new Error('Offline'));

		await expect(openFolder(await folder())).rejects.toThrow('Offline');

		expect(await password()).toBe('pw');
	});
});
