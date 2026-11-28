/*
    The storage of a channel, the same for S3 and WebDAV: the marker and the encryption it records,
    what is asked before the storage is used, converting it, storage made earlier with its own
    passphrase, lost storage, and the Beancount files on top of it.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	/** The S3 bucket: key -> content. */
	bucket: new Map<string, Uint8Array>(),
	/** The Beancount files of this device: path -> text. */
	local: new Map<string, string>(),
	/** Set to make the PUT of this name fail, once. */
	failPut: ''
}));

vi.mock('#lib/services/s3Client', () => ({
	listObjectInfos: async (_cfg: unknown, prefix: string) =>
		[...mocks.bucket]
			.filter(([key]) => key.startsWith(prefix))
			.map(([key, body]) => ({ key, size: body.length, lastModified: new Date() }))
			.sort((a, b) => a.key.localeCompare(b.key)),
	getObject: async (_cfg: unknown, key: string) => mocks.bucket.get(key)?.slice() ?? null,
	putObject: async (
		_cfg: unknown,
		key: string,
		body: Uint8Array,
		opts: { onlyIfAbsent?: boolean } = {}
	) => {
		if (key === mocks.failPut) {
			mocks.failPut = '';
			throw new Error('Interrupted');
		}
		if (opts.onlyIfAbsent && mocks.bucket.has(key)) return false;
		mocks.bucket.set(key, body.slice());
		return true;
	},
	deleteObject: async (_cfg: unknown, key: string) => void mocks.bucket.delete(key)
}));
vi.mock('#lib/utils/opfsExport', () => ({
	collectExportableFiles: async () =>
		[...mocks.local].map(([path, text]) => ({
			path,
			handle: {
				getFile: async () => ({
					arrayBuffer: async () => new TextEncoder().encode(text).buffer
				})
			}
		}))
}));
vi.mock('#lib/utils/opfslib', () => ({
	saveBinaryFile: async (path: string, bytes: Uint8Array) => {
		mocks.local.set(path, new TextDecoder().decode(bytes));
		return bytes;
	},
	deleteFile: async (path: string) => mocks.local.delete(path)
}));
vi.mock('#lib/services/webdavAutoBackupService', () => ({ scheduleBackup: vi.fn() }));

import { get } from 'svelte/store';
import db from '#lib/data/db';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { syncFiles } from '#lib/services/folder/files';
import { openSession } from '#lib/services/folder/fileSession';
import { s3Folder, webDavFolder } from '#lib/services/folder/folders';
import { MARKER_NAME, parseMarker } from '#lib/services/folder/marker';
import { sealedKeyId } from '#lib/services/folder/sealing';
import {
	acceptReadable,
	finishConversion,
	folderStatus,
	openFolder,
	setFolderEncryption,
	StorageError,
	takeOverEarlier,
	useStorage,
	type Folder
} from '#lib/services/folder/storage';
import { storageQuestion } from '#lib/services/folder/storageQuestion';
import { loadStorageState } from '#lib/services/folder/storageState';
import { emptyS3Config, loadS3Config } from '#lib/services/s3Config';
import { createKeyParams, encrypt, WrongPassphraseError } from '#lib/services/s3Crypto';
import { setSecurityKey } from '#lib/services/securityKey';
import { deviceSettingsStateStorage } from '#lib/sync/deltaStateStorage';
import type { WebDavClient } from '#lib/utils/webdav';
import { FakeWebDavServer } from '../helpers/fakeWebDav';

const KEY = 'a long security key';
const NEW_KEY = 'another security key';
const DELTA = 'crdt/xacts/dev1.000001.upd';
const SECOND = 'crdt/xacts/dev1.000002.upd';

const bytes = (text: string) => new TextEncoder().encode(text);
const text = (b: Uint8Array | null | undefined) => (b ? new TextDecoder().decode(b) : null);

interface Storage {
	/** The files as they are stored. */
	files: () => Map<string, Uint8Array>;
	folder: (encrypt?: boolean) => Promise<Folder>;
	seed: (name: string, body: Uint8Array) => void;
	failPut: (name: string) => void;
	/** Saves the connection, as the configuration page does. */
	configure: () => Promise<void>;
	/** Empties the storage. */
	clear: () => void;
	earlierKeyFile: string;
}

const webdavStorage = (): Storage => {
	const dav = new FakeWebDavServer();
	return {
		files: () => dav.files,
		folder: async (encrypt = true) => ({
			...(await webDavFolder(dav as unknown as WebDavClient)),
			encryptNew: encrypt
		}),
		seed: (name, body) => dav.seed(name, body),
		failPut: (name) => {
			const put = dav.put.bind(dav);
			dav.put = async (path, body) => {
				if (path !== name) return put(path, body);
				dav.put = put;
				return new Response('', { status: 500, statusText: 'Interrupted' });
			};
		},
		configure: () =>
			deviceSettings.set(DeviceSettingKeys.webdavSettings, { url: 'https://dav.example.com/' }),
		clear: () => {
			dav.files.clear();
			dav.modified.clear();
		},
		earlierKeyFile: 'cashier-key.json'
	};
};

const bucketStorage = (): Storage => {
	mocks.bucket.clear();
	const cfg = {
		...emptyS3Config(),
		endpoint: 'https://s3.example.com',
		bucket: 'books',
		accessKeyId: 'id',
		secretAccessKey: 'secret'
	};
	return {
		files: () => mocks.bucket,
		folder: async (encrypt = true) => s3Folder({ ...cfg, encrypt }),
		seed: (name, body) => void mocks.bucket.set(name, body),
		failPut: (name) => void (mocks.failPut = name),
		configure: () => deviceSettings.set(DeviceSettingKeys.s3Settings, cfg),
		clear: () => mocks.bucket.clear(),
		earlierKeyFile: 'key.json'
	};
};

const marker = (s: Storage) => parseMarker(s.files().get(MARKER_NAME)!);

const issueOf = async (run: Promise<unknown>) => {
	const error = await run.then(
		() => null,
		(e: unknown) => e
	);
	expect(error).toBeInstanceOf(StorageError);
	return (error as StorageError).issue;
};

/**
 * Another device: nothing of what this one saved about the storage or the security key. The
 * storage stays as it is.
 */
async function otherDevice(securityKey?: string) {
	await db.deviceSettings.clear();
	// A device with a legacy ID signs nothing, so files can be written as `dev1`.
	await deviceSettings.set(DeviceSettingKeys.peerId, 'dev1');
	if (securityKey) await setSecurityKey(securityKey);
}

/** What this device saved, to come back to it after `otherDevice`. */
async function remember() {
	const rows = await db.deviceSettings.toArray();
	return async () => {
		await db.deviceSettings.clear();
		await db.deviceSettings.bulkPut(rows);
	};
}

beforeEach(async () => {
	await otherDevice();
	mocks.local.clear();
	mocks.failPut = '';
	storageQuestion.set(null);
});

describe.each([
	['WebDAV', webdavStorage],
	['S3', bucketStorage]
])('%s storage', (_name, make) => {
	let s: Storage;
	beforeEach(() => {
		s = make();
	});

	/** Encrypted storage with two files, made by this device with `KEY`. */
	async function encryptedWithFiles() {
		await setSecurityKey(KEY);
		await s.configure();
		const remote = await openFolder(await s.folder());
		await remote.put(DELTA, bytes('first change'));
		await remote.put(SECOND, bytes('second change'));
		return remote;
	}

	const read = async (folder: Folder) => {
		const remote = await openFolder(folder);
		return [text(await remote.get(DELTA)), text(await remote.get(SECOND))];
	};

	describe('new storage', () => {
		it('is encrypted by default, with a marker, and nothing readable in its files', async () => {
			await encryptedWithFiles();

			expect(marker(s).key).not.toBeNull();
			expect(sealedKeyId(s.files().get(DELTA)!)).toBe(marker(s).key!.id);
			expect(text(s.files().get(DELTA))).not.toContain('first change');
			expect(await folderStatus(await s.folder())).toBe('encrypted');
		});

		it('needs a security key to be encrypted, and asks for it', async () => {
			expect(await issueOf(openFolder(await s.folder()))).toBe('needs-key');
			expect(s.files().size).toBe(0);
			expect(get(storageQuestion)?.issue).toBe('needs-key');
		});

		it('stays readable when that is the choice', async () => {
			const remote = await openFolder(await s.folder(false));
			await remote.put(DELTA, bytes('plain'));

			expect(marker(s).key).toBeNull();
			expect(text(s.files().get(DELTA))).toBe('plain');
		});

		it('is not initialized, nor asked about, by a screen that only looks', async () => {
			await setSecurityKey(KEY);

			expect(await issueOf(openFolder(await s.folder(), { passive: true }))).toBe('empty');
			expect(s.files().size).toBe(0);
			expect(get(storageQuestion)).toBeNull();
		});
	});

	describe('what the storage tells another device', () => {
		it('opens with the same key', async () => {
			await encryptedWithFiles();
			await otherDevice(KEY);

			expect(await read(await s.folder())).toEqual(['first change', 'second change']);
		});

		it('asks for the key when the device has another one', async () => {
			await encryptedWithFiles();
			await otherDevice(NEW_KEY);

			expect(await issueOf(openFolder(await s.folder()))).toBe('wrong-key');
		});

		it('asks before readable data is uploaded', async () => {
			await openFolder(await s.folder(false));
			await otherDevice(KEY);

			expect(await issueOf(openFolder(await s.folder()))).toBe('turned-off');
			await acceptReadable(await s.folder());
			await expect(openFolder(await s.folder())).resolves.toBeDefined();
		});

		it('asks when encryption was turned off since', async () => {
			await encryptedWithFiles();
			const back = await remember();
			await setFolderEncryption(await s.folder(), false);
			await back();

			expect(await issueOf(openFolder(await s.folder()))).toBe('turned-off');
		});

		it('refuses a readable file put among the encrypted ones', async () => {
			await encryptedWithFiles();
			s.seed(DELTA, bytes('forged'));

			const remote = await openFolder(await s.folder());
			await expect(remote.get(DELTA)).rejects.toThrow(/not encrypted/);
		});

		it('refuses a file copied over another name', async () => {
			const remote = await encryptedWithFiles();
			s.seed(SECOND, s.files().get(DELTA)!);

			await expect(remote.get(SECOND)).rejects.toThrow();
		});

		it('does not believe an altered marker', async () => {
			await encryptedWithFiles();
			const altered = { ...marker(s), converting: { from: null } };
			s.seed(MARKER_NAME, bytes(JSON.stringify(altered)));

			// Taken as another device converting it: nothing is read or written.
			expect(await issueOf(openFolder(await s.folder()))).toBe('converting');
			await expect(finishConversion(await s.folder())).rejects.toThrow(/altered/);
		});
	});

	describe('converting', () => {
		it('decrypts and encrypts every file, keeping its content', async () => {
			await encryptedWithFiles();
			const progress: string[] = [];

			await setFolderEncryption(await s.folder(), false, (d, t) => progress.push(`${d}/${t}`));
			expect(text(s.files().get(DELTA))).toBe('first change');
			expect(marker(s)).toMatchObject({ key: null });
			expect(progress).toContain('2/2');

			await setFolderEncryption(await s.folder(), true);
			expect(sealedKeyId(s.files().get(SECOND)!)).toBe(marker(s).key!.id);
			expect(await read(await s.folder())).toEqual(['first change', 'second change']);
		});

		it('goes on after an interruption', async () => {
			await encryptedWithFiles();
			s.failPut(SECOND);

			await expect(setFolderEncryption(await s.folder(), false)).rejects.toThrow();
			expect(marker(s).converting).toBeDefined();
			expect(text(s.files().get(DELTA))).toBe('first change');
			expect(sealedKeyId(s.files().get(SECOND)!)).not.toBeNull();

			expect(await read(await s.folder(false))).toEqual(['first change', 'second change']);
			expect(marker(s).converting).toBeUndefined();
			expect((await loadStorageState((await s.folder()).id)).converting).toBeUndefined();
		});

		it('goes on between two keys after an interruption, and with a changed key', async () => {
			await encryptedWithFiles();
			const previous = marker(s).key!.id;
			s.failPut(SECOND);
			await setSecurityKey(NEW_KEY, KEY);

			await expect(openFolder(await s.folder())).rejects.toThrow();
			expect(marker(s).converting?.from?.id).toBe(previous);
			expect(sealedKeyId(s.files().get(DELTA)!)).toBe(marker(s).key!.id);
			expect(sealedKeyId(s.files().get(SECOND)!)).toBe(previous);

			expect(await read(await s.folder())).toEqual(['first change', 'second change']);
			expect(sealedKeyId(s.files().get(SECOND)!)).toBe(marker(s).key!.id);
		});

		it('makes the others wait, and lets one with both keys finish', async () => {
			await encryptedWithFiles();
			s.failPut(SECOND);
			await setSecurityKey(NEW_KEY, KEY);
			await expect(openFolder(await s.folder())).rejects.toThrow();
			await otherDevice(NEW_KEY);

			expect(await issueOf(openFolder(await s.folder()))).toBe('converting');
			await expect(finishConversion(await s.folder())).rejects.toBeInstanceOf(WrongPassphraseError);
			await finishConversion(await s.folder(), KEY);

			expect(await read(await s.folder())).toEqual(['first change', 'second change']);
		});

		it('follows a changed key at the next use, and a device with the old one is asked', async () => {
			await encryptedWithFiles();
			await setSecurityKey(NEW_KEY, KEY);

			expect(await read(await s.folder())).toEqual(['first change', 'second change']);

			await otherDevice(KEY);
			expect(await issueOf(openFolder(await s.folder()))).toBe('wrong-key');
		});

		it('converts on to a key that was changed again during an interrupted conversion', async () => {
			await encryptedWithFiles();
			s.failPut(SECOND);
			await setSecurityKey(NEW_KEY, KEY);
			await expect(openFolder(await s.folder())).rejects.toThrow();
			const interrupted = marker(s).key!.id;
			await setSecurityKey('a third security key', NEW_KEY);

			expect(await read(await s.folder())).toEqual(['first change', 'second change']);
			expect(marker(s).key!.id).not.toBe(interrupted);
			expect(marker(s).converting).toBeUndefined();
		});

		it('keeps the previous key until storage that was not converted yet is', async () => {
			await encryptedWithFiles();
			await setSecurityKey(NEW_KEY, KEY);
			await setSecurityKey('a third security key', NEW_KEY);

			expect(await read(await s.folder())).toEqual(['first change', 'second change']);
		});
	});

	describe('storage made earlier', () => {
		/** As an earlier version wrote it: a key file, and files without a header. */
		async function earlier(passphrase: string) {
			const { params, key } = await createKeyParams(passphrase);
			s.seed(s.earlierKeyFile, bytes(JSON.stringify(params)));
			s.seed(DELTA, await encrypt(key, bytes('first change'), bytes(DELTA)));
			s.seed(SECOND, await encrypt(key, bytes('second change'), bytes(SECOND)));
		}

		it('is taken over as it is when the security key is its passphrase', async () => {
			await earlier(KEY);
			await setSecurityKey(KEY);
			const before = s.files().get(DELTA)!;

			expect(await read(await s.folder())).toEqual(['first change', 'second change']);
			expect(marker(s).key?.earlier).toBe(true);
			expect(s.files().get(DELTA)).toEqual(before);
			expect(s.files().has(s.earlierKeyFile)).toBe(false);

			// New files have the header, next to the earlier ones.
			const remote = await openFolder(await s.folder());
			await remote.put('crdt/xacts/dev1.000003.upd', bytes('third'));
			expect(text(await remote.get('crdt/xacts/dev1.000003.upd'))).toBe('third');
		});

		it('asks when it has a passphrase of its own, and converts it to the security key', async () => {
			await earlier('short');
			await setSecurityKey(KEY);

			expect(await issueOf(openFolder(await s.folder()))).toBe('earlier');
			await expect(takeOverEarlier(await s.folder(), 'wrong')).rejects.toBeInstanceOf(
				WrongPassphraseError
			);
			await takeOverEarlier(await s.folder(), 'short');

			expect(sealedKeyId(s.files().get(DELTA)!)).toBe(marker(s).key!.id);
			expect(marker(s).key?.earlier).toBeUndefined();
			expect(await read(await s.folder())).toEqual(['first change', 'second change']);
		});
	});

	describe('lost storage', () => {
		const saved = async (folder: Folder) => deviceSettingsStateStorage('xacts', folder.id).load();

		async function usedAndSynced() {
			await encryptedWithFiles();
			const folder = await s.folder();
			await deviceSettingsStateStorage('xacts', folder.id).save({
				nextSeq: 3,
				snapId: null,
				applied: { other: 2 },
				bucketSV: { 1: 5 },
				outbox: null
			});
			return folder;
		}

		it('pauses when the storage is empty, and starts over when the user says so', async () => {
			const folder = await usedAndSynced();
			s.clear();

			expect(await issueOf(openFolder(folder))).toBe('empty');
			expect(s.files().size).toBe(0);
			expect(await saved(folder)).toMatchObject({ nextSeq: 3 });

			await useStorage(folder);

			expect(await saved(folder)).toMatchObject({
				nextSeq: 1,
				applied: {},
				bucketSV: {},
				rebuilding: true
			});
			expect(marker(s).key).not.toBeNull();
			await expect(openFolder(folder)).resolves.toBeDefined();
		});

		it('pauses when other storage is in its place, and discards the progress for it', async () => {
			const folder = await usedAndSynced();
			const back = await remember();
			s.clear();
			await otherDevice(KEY);
			await openFolder(folder);
			await back();

			expect(await issueOf(openFolder(folder))).toBe('replaced');
			await useStorage(folder);

			expect(await saved(folder)).toMatchObject({ applied: {}, rebuilding: true });
			await expect(openFolder(folder)).resolves.toBeDefined();
		});

		it('keeps the files it cannot place, and encrypts them when told to use the folder', async () => {
			s.seed(DELTA, bytes('left over'));
			await setSecurityKey(KEY);

			expect(await issueOf(openFolder(await s.folder()))).toBe('unmarked');
			await useStorage(await s.folder());

			const remote = await openFolder(await s.folder());
			expect(text(await remote.get(DELTA))).toBe('left over');
			expect(sealedKeyId(s.files().get(DELTA)!)).not.toBeNull();
		});
	});

	describe('Beancount files', () => {
		const sync = async (direction: 'upload' | 'download') =>
			syncFiles(await openSession(await s.folder()), direction);

		it('are uploaded encrypted and downloaded by another device', async () => {
			await setSecurityKey(KEY);
			mocks.local.set('2025/main.bean', 'open Assets:Bank');

			expect(await sync('upload')).toEqual([
				expect.objectContaining({ path: 'files/2025/main.bean', outcome: 'uploaded' })
			]);
			expect(text(s.files().get('data/files/2025/main.bean'))).not.toContain('Assets');

			await otherDevice(KEY);
			mocks.local.clear();
			expect((await sync('download'))[0].outcome).toBe('downloaded');
			expect(mocks.local.get('2025/main.bean')).toBe('open Assets:Bank');
		});

		it('wait for the user when both sides changed, or one was deleted', async () => {
			await setSecurityKey(KEY);
			mocks.local.set('main.bean', 'one');
			await sync('upload');
			const first = await remember();

			// Another device downloads it, changes it and uploads.
			await otherDevice(KEY);
			await deviceSettings.set(DeviceSettingKeys.peerId, 'dev2');
			await sync('download');
			mocks.local.set('main.bean', 'two');
			await sync('upload');

			await first();
			mocks.local.set('main.bean', 'mine');
			expect((await sync('upload'))[0].outcome).toBe('conflict');
			expect((await sync('download'))[0].outcome).toBe('conflict');

			mocks.local.set('main.bean', 'one');
			await sync('download');
			mocks.local.delete('main.bean');
			expect((await sync('upload'))[0]).toMatchObject({
				outcome: 'pending-delete',
				deletes: 'storage'
			});
			expect(s.files().has('data/files/main.bean')).toBe(true);
		});
	});
});

describe('the S3 passphrase of an earlier version', () => {
	it('is moved out of the connection, and kept until the bucket is opened with it', async () => {
		await deviceSettings.set(DeviceSettingKeys.s3Settings, {
			endpoint: 'https://s3.example.com',
			bucket: 'books',
			passphrase: 'the old one'
		});

		expect(await loadS3Config()).not.toHaveProperty('passphrase');
		expect(await deviceSettings.get(DeviceSettingKeys.s3Settings)).not.toHaveProperty('passphrase');
		expect(await deviceSettings.get(DeviceSettingKeys.s3EarlierPassphrase)).toBe('the old one');
	});
});
