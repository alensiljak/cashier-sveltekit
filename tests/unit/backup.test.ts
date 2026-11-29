/*
    Backup/restore of settings and scheduled transactions (JSON file), against
    fake IndexedDB. The important properties: a backup restores what it saved,
    and a bad file never destroys existing data.
*/
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { get } from 'svelte/store';

vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/sync/ydocDevices', async (orig) => ({
	...(await orig<typeof import('#lib/sync/ydocDevices')>()),
	getDeviceId: vi.fn(async () => 'this-device')
}));

import db from '#lib/data/db';
import { DateFormatStore, DefaultCurrencyStore, ShortDateFormatStore } from '#lib/data/mainStore';
import { Setting } from '#lib/data/model';
import { DeviceSettingKeys, deviceSettings, SettingKeys } from '#lib/settings';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import {
	BACKUP_VERSION,
	compressBackup,
	createBackup,
	createBackupFile,
	decodeBackup,
	encodeBackup,
	fileLock,
	getBackupFilename,
	inspectBackup,
	previewRestore,
	previewRestoredPeers,
	restoreBackup,
	type BackupOptions,
	WrongFileKeyError
} from '#lib/services/backup';
import { createKeyParams, encrypt, fromBase64, toBase64 } from '#lib/services/s3Crypto';
import { hashSecurityKey, verifySecurityKey } from '#lib/services/securityKey';
import { loadImporterConfig, resetImporterConfig, saveImporterConfig } from '#lib/importers/config';
import { getRestoreMissing } from '#lib/services/restoreMissing';
import { getRestoredDevice } from '#lib/services/restoredDevice';

/** The part of a backup the tests below inspect in isolation: no working set, no device. */
const basic = { sections: ['settings', 'scx'] } satisfies BackupOptions;

const scx = (payee: string, nextDate = '2026-01-01') => ({
	nextDate,
	period: 'months',
	count: 1,
	endDate: null,
	transaction: { date: nextDate, payee, postings: [], meta: {} }
});

let scxCounter = 0;
let scxStore: CrdtScxStore;
let settingsStore: CrdtSettingsStore;

const settingKeys = async () => (await settingsStore.entries()).map((s) => s.key);

async function seed() {
	// A fresh store per test, so tests never share records.
	scxStore = new CrdtScxStore(`backup-test-${scxCounter++}`);
	setScxStore(scxStore);
	settingsStore = new CrdtSettingsStore(`backup-test-settings-${scxCounter}`);
	setSettingsStore(settingsStore);
	await settingsStore.put([new Setting('currency', '"EUR"'), new Setting('theme', '"dark"')]);
	await scxStore.addMany([scx('Rent'), scx('Gym', '2026-02-01')]);
}

const payees = async () => (await scxStore.list()).map((s) => s.transaction?.payee);

/** The shared settings in a backup file, which holds their document's state. */
function backedUpSettings(file: { settings: string }) {
	const doc = new Y.Doc();
	Y.applyUpdate(doc, fromBase64(file.settings));
	return [...doc.getMap<{ key: string; value: string }>('settings').values()].sort((a, b) =>
		a.key.localeCompare(b.key)
	);
}

/** A saved state of shared settings with these records, whatever they are. */
function settingsState(records: Record<string, unknown>): string {
	const doc = new Y.Doc();
	for (const [key, record] of Object.entries(records)) doc.getMap('settings').set(key, record);
	return toBase64(Y.encodeStateAsUpdate(doc));
}

/** The payees of the scheduled transactions in a backup file, which holds the store's state. */
async function backedUpPayees(file: { scx: string }): Promise<unknown[]> {
	const store = new CrdtScxStore(`backup-test-read-${scxCounter++}`);
	await store.importState(fromBase64(file.scx));
	return (await store.list()).map((s) => s.transaction?.payee);
}

beforeEach(seed);
afterEach(() => vi.restoreAllMocks());

describe('importer configs', () => {
	it('travel in the backup and come back on restore', async () => {
		const config = { cashAccount: 'Assets:IB:Cash-{currency}', transferAccounts: { EUR: 'A:B' } };
		await saveImporterConfig('ibkr', config);

		const backup = await createBackup(basic);
		expect(backedUpSettings(JSON.parse(backup)).map((s) => s.key)).toContain('importer.ibkr');

		await resetImporterConfig('ibkr');
		expect(await loadImporterConfig('ibkr')).toBeNull();
		await restoreBackup(backup, basic);
		expect(await loadImporterConfig('ibkr')).toEqual(config);
	});
});

describe('display settings', () => {
	it('apply right after a restore, without a reload', async () => {
		await settingsStore.put([
			new Setting(SettingKeys.dateFormat, '"D.M.YYYY"'),
			new Setting(SettingKeys.shortDateFormat, '"D.M."')
		]);
		const backup = await createBackup(basic);
		await settingsStore.destroy();
		DefaultCurrencyStore.set('USD');

		await restoreBackup(backup, basic);

		expect(get(DateFormatStore)).toBe('D.M.YYYY');
		expect(get(ShortDateFormatStore)).toBe('D.M.');
		expect(get(DefaultCurrencyStore)).toBe('EUR');
	});
});

describe('getBackupFilename', () => {
	it('embeds the date and time', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 7, 15, 9, 5, 7));

		expect(getBackupFilename()).toBe('cashier-backup_2026-08-15_090507.json.gz');
		expect(getBackupFilename(true)).toBe('cashier-backup_2026-08-15_090507.json.gz.enc');

		vi.useRealTimers();
	});
});

describe('createBackup', () => {
	it('serializes settings and scheduled transactions', async () => {
		const backup = JSON.parse(await createBackup(basic));

		expect(backup.version).toBe(BACKUP_VERSION);
		expect(backedUpSettings(backup)).toEqual([
			{ key: 'currency', value: '"EUR"' },
			{ key: 'theme', value: '"dark"' }
		]);
		expect(await backedUpPayees(backup)).toEqual(['Rent', 'Gym']);
	});

	it('produces an empty but valid backup for an empty database', async () => {
		await settingsStore.destroy();
		await scxStore.clear();

		expect(JSON.parse(await createBackup(basic))).toEqual({
			version: BACKUP_VERSION,
			settings: expect.any(String),
			scx: expect.any(String),
			createdAt: expect.any(String)
		});
	});

	it('holds only the chosen sections', async () => {
		const backup = JSON.parse(await createBackup({ sections: ['scx'] }));

		expect(Object.keys(backup).sort()).toEqual(['createdAt', 'scx', 'version']);
	});
});

describe('restoreBackup', () => {
	it('round-trips: destroying and restoring a backup brings back exactly what it saved', async () => {
		const backup = await createBackup(basic);
		await settingsStore.destroy();
		await scxStore.destroy();

		await restoreBackup(backup);

		expect(await settingKeys()).toEqual(['currency', 'theme']);
		expect(await payees()).toEqual(['Rent', 'Gym']);
		// Apart from the time it was made.
		const { createdAt: _, ...saved } = JSON.parse(backup);
		expect(JSON.parse(await createBackup(basic))).toMatchObject(saved);
	});

	it('overwrites shared settings and deletes none', async () => {
		const backup = await createBackup({ sections: ['settings'] });
		await settingsStore.put([new Setting('currency', '"USD"'), new Setting('other', '"x"')]);

		await restoreBackup(backup);

		expect(await settingKeys()).toEqual(['currency', 'other', 'theme']);
		expect(await settingsStore.value('currency')).toBe('"EUR"');
	});

	it('loads the saved state into settings that hold nothing, with its history', async () => {
		const backup = await createBackup({ sections: ['settings'] });
		const origins = await settingsStore.origins();
		await settingsStore.destroy();

		await restoreBackup(backup);

		expect(await settingKeys()).toEqual(['currency', 'theme']);
		expect(await settingsStore.origins()).toEqual(origins);
	});

	it('writes the values as new changes into settings that hold something', async () => {
		const backup = await createBackup({ sections: ['settings'] });
		await settingsStore.destroy();
		await settingsStore.put([new Setting('currency', '"USD"')]);
		const origins = await settingsStore.origins();

		await restoreBackup(backup);

		expect(await settingsStore.value('currency')).toBe('"EUR"');
		// The file's document was not merged into this one.
		expect(await settingsStore.origins()).toEqual(origins);
	});

	it('refuses a saved state with a device setting, before anything is written', async () => {
		const file = JSON.stringify({
			version: 3,
			settings: settingsState({ peerId: { key: 'peerId', value: '"intruder"' } }),
			scx: JSON.parse(await createBackup({ sections: ['scx'] })).scx
		});
		await settingsStore.destroy();
		await scxStore.destroy();

		await expect(restoreBackup(file)).rejects.toThrow('device setting');

		expect(await settingKeys()).toEqual([]);
		expect(await payees()).toEqual([]);
	});

	it('restores a version 1 file (settings and scheduled transactions only)', async () => {
		const result = await restoreBackup(
			JSON.stringify({ settings: [new Setting('a', '1')], scx: [scx('Old')] })
		);

		expect(result.restored).toEqual(['settings', 'scx']);
		expect(await payees()).toEqual(['Rent', 'Old', 'Gym']);
	});

	it('restores only the sections asked for', async () => {
		const backup = await createBackup(basic);
		await settingsStore.destroy();
		await scxStore.destroy();

		await restoreBackup(backup, { sections: ['scx'] });

		expect(await settingKeys()).toEqual([]);
		expect(await payees()).toEqual(['Rent', 'Gym']);
	});

	it('merges scheduled transactions, keeping later changes', async () => {
		const backup = await createBackup(basic);
		const [rent, gym] = await scxStore.list();
		await scxStore.save({ ...rent, nextDate: '2026-03-01' });
		await scxStore.remove(gym.id);
		await scxStore.addMany([scx('Phone', '2026-04-01')]);

		await restoreBackup(backup, { sections: ['scx'] });

		expect((await scxStore.list()).map((s) => [s.transaction?.payee, s.nextDate])).toEqual([
			['Rent', '2026-03-01'],
			['Phone', '2026-04-01']
		]);
	});

	it('adds only the missing entries of an older file, which has a list', async () => {
		const [rent, gym] = await scxStore.list();
		await scxStore.save({ ...rent, nextDate: '2026-03-01' });
		await scxStore.remove(gym.id);
		const phone = { ...scx('Phone', '2026-04-01'), id: 'phone' };
		const file = JSON.stringify({ version: 2, scx: [rent, gym, phone, phone] });

		const result = await restoreBackup(file);

		expect(result.stores.scx).toEqual({ added: 2, changed: 0, deleted: 0 });
		expect((await scxStore.list()).map((s) => [s.transaction?.payee, s.nextDate])).toEqual([
			['Gym', '2026-02-01'],
			['Rent', '2026-03-01'],
			['Phone', '2026-04-01']
		]);
		expect((await restoreBackup(file)).stores.scx).toEqual({ added: 0, changed: 0, deleted: 0 });
	});

	it('does not add a list entry without a store ID a second time', async () => {
		const file = JSON.stringify({
			settings: [new Setting('a', '1')],
			scx: [{ id: 7, ...scx('Old') }]
		});

		expect((await restoreBackup(file)).stores.scx?.added).toBe(1);
		expect((await restoreBackup(file)).stores.scx?.added).toBe(0);

		expect(await payees()).toEqual(['Rent', 'Old', 'Gym']);
	});

	it('refuses to erase the settings with an empty list, before anything is written', async () => {
		const file = JSON.stringify({ settings: [], scx: [scx('New')] });

		await expect(restoreBackup(file)).rejects.toThrow('empty');

		expect(await settingKeys()).toEqual(['currency', 'theme']);
		expect(await payees()).toEqual(['Rent', 'Gym']);
		await restoreBackup(file, { sections: ['scx'] });
		expect(await payees()).toEqual(['Rent', 'New', 'Gym']);
	});

	it.each([
		['not JSON', 'this is not json'],
		['JSON null', 'null'],
		['a JSON array', '[]'],
		['missing scx', JSON.stringify({ settings: [] })],
		['missing settings', JSON.stringify({ scx: [] })],
		['wrong types', JSON.stringify({ settings: {}, scx: 'x' })],
		['a newer format', JSON.stringify({ version: BACKUP_VERSION + 1, settings: [] })],
		['version 2 without sections', JSON.stringify({ version: 2 })],
		['a damaged section', JSON.stringify({ version: 2, peers: { peers: 'x', revocations: [] } })],
		['a list where saved state belongs', JSON.stringify({ version: 3, scx: [] })],
		['a list of settings in format 3', JSON.stringify({ version: 3, settings: [] })],
		['a damaged state', JSON.stringify({ version: 3, scx: 'AQIDBA==' })],
		['a state that is not base64', JSON.stringify({ version: 3, scx: '%%%' })],
		[
			'a saved setting under another name',
			JSON.stringify({
				version: 3,
				settings: settingsState({ a: { key: 'b', value: '1' } })
			})
		],
		['damaged credentials', JSON.stringify({ version: 3, credentials: ['mistral'] })],
		[
			'a damaged credentials block',
			JSON.stringify({ version: 2, settings: [], secrets: { v: 1 } })
		],
		['an invalid setting', JSON.stringify({ settings: [{ key: 'a' }], scx: [] })],
		[
			'a setting twice',
			JSON.stringify({ settings: [new Setting('a', '1'), new Setting('a', '2')], scx: [] })
		],
		['an invalid list entry', JSON.stringify({ version: 2, scx: [scx('New'), null] })]
	])('rejects %s and keeps the existing data', async (_name, content) => {
		await expect(restoreBackup(content)).rejects.toThrow();

		expect(await settingKeys()).toEqual(['currency', 'theme']);
		expect(await payees()).toEqual(['Rent', 'Gym']);
	});

	it('goes no further when writing the shared settings fails', async () => {
		vi.spyOn(settingsStore, 'put').mockRejectedValueOnce(new Error('disk full'));
		const file = JSON.stringify({ settings: [new Setting('a', '1')], scx: [scx('New')] });

		await expect(restoreBackup(file)).rejects.toThrow('disk full');

		expect(await settingKeys()).toEqual(['currency', 'theme']);
		expect(await payees()).toEqual(['Rent', 'Gym']);
	});
});

describe('previewRestore', () => {
	const only = (counts: Partial<{ added: number; changed: number; deleted: number }>) => ({
		scx: { added: 0, changed: 0, deleted: 0, ...counts }
	});

	it('says what a restore would do, without doing it', async () => {
		const file = await createBackup({ sections: ['scx'] });
		await scxStore.destroy();

		expect(await previewRestore(file)).toEqual(only({ added: 2 }));

		expect(await payees()).toEqual([]);
		expect((await restoreBackup(file)).stores).toEqual(only({ added: 2 }));
	});

	it('counts the missing entries of a list', async () => {
		const [rent] = await scxStore.list();
		const file = JSON.stringify({ version: 2, scx: [rent, { ...scx('New'), id: 'new' }] });

		expect(await previewRestore(file)).toEqual(only({ added: 1 }));
		expect(await payees()).toEqual(['Rent', 'Gym']);
	});

	it('says that a backup made before a reset is ignored', async () => {
		const file = await createBackup({ sections: ['scx'] });
		await scxStore.clear();
		await scxStore.reset();
		const ignored = { scx: { added: 0, changed: 0, deleted: 0, ignored: true } };

		expect(await previewRestore(file)).toEqual(ignored);
		expect((await restoreBackup(file)).stores).toEqual(ignored);
		expect(await payees()).toEqual([]);
	});

	it('keeps what the other device had not seen when the backup holds a reset', async () => {
		const other = new CrdtScxStore(`backup-test-other-${scxCounter++}`);
		await other.importState(await scxStore.exportState());
		await other.clear();
		await other.reset();
		const file = JSON.stringify({
			version: 3,
			scx: toBase64(await other.exportState())
		});
		await scxStore.addMany([scx('Unseen', '2026-04-01')]);

		expect(await previewRestore(file)).toEqual(only({ deleted: 2 }));
		expect((await restoreBackup(file)).stores).toEqual(only({ deleted: 2 }));
		expect(await payees()).toEqual(['Unseen']);
	});
});

describe('WebDAV password', () => {
	const webdav = (password: string, overrides: Record<string, string> = {}) =>
		new Setting(
			DeviceSettingKeys.webdavSettings,
			JSON.stringify({ url: 'https://dav.example.com', username: 'alice', password, ...overrides })
		);
	const stored = async () =>
		(await deviceSettings.get<Record<string, string>>(DeviceSettingKeys.webdavSettings))!;
	const device = { sections: ['device'] } satisfies BackupOptions;

	beforeEach(async () => {
		await db.deviceSettings.clear();
		await db.deviceSettings.put(webdav('s3cret'));
	});

	it('is left out of the backup, keeping the rest of the WebDAV settings', async () => {
		const text = await createBackup(device);

		expect(text).not.toContain('s3cret');
		const entry = JSON.parse(text).device.settings.find(
			(s: Setting) => s.key === DeviceSettingKeys.webdavSettings
		);
		expect(JSON.parse(entry.value)).toEqual({
			url: 'https://dav.example.com',
			username: 'alice',
			password: ''
		});
	});

	it('does not change the stored setting when a backup is made', async () => {
		await createBackup(device);

		expect((await stored()).password).toBe('s3cret');
	});

	it('is kept on this device when restoring a backup for the same server and user', async () => {
		const backup = await createBackup(device);

		await restoreBackup(backup);

		expect(await stored()).toMatchObject({ username: 'alice', password: 's3cret' });
	});

	it('is not carried over to a different server or user', async () => {
		const other = JSON.stringify({
			settings: [webdav('', { url: 'https://other.example.com' })],
			scx: []
		});

		await restoreBackup(other);

		expect((await stored()).password).toBe('');
	});

	it('is left blank on a device that has no password yet', async () => {
		const backup = await createBackup(device);
		await db.deviceSettings.clear();

		await restoreBackup(backup);

		expect((await stored()).password).toBe('');
	});

	it('an explicit password in a backup file is restored as written', async () => {
		await restoreBackup(JSON.stringify({ settings: [webdav('from-file')], scx: [] }));

		expect((await stored()).password).toBe('from-file');
	});

	it('tolerates a WebDAV setting that is not valid JSON', async () => {
		await db.deviceSettings.put(new Setting(DeviceSettingKeys.webdavSettings, 'not json'));

		const backup = JSON.parse(await createBackup(device));

		expect(backup.device.settings.map((s: Setting) => s.value)).toContain('not json');
	});
});

describe('settings of an older file that are device settings now', () => {
	const moved = [
		new Setting('webdav-settings', JSON.stringify({ url: 'https://dav.example.com' })),
		new Setting('netWorth.period', '"ytd"'),
		new Setting('expensesCard.periodType', '"rolling-days"'),
		new Setting('expensesCard.rollingDays', '14'),
		new Setting('prices.skippedProviders', '["yahoo"]')
	];
	const file = (list: Setting[]) => JSON.stringify({ version: 2, settings: list });

	beforeEach(() => db.deviceSettings.clear());

	it('are restored with This device, not as shared settings', async () => {
		const text = file([...moved, new Setting('currency', '"USD"')]);
		expect(inspectBackup(text)).toMatchObject({
			sections: ['settings', 'device'],
			counts: { settings: 1 }
		});

		const result = await restoreBackup(text);

		expect(result.predecessor).toBeUndefined();
		expect(await settingKeys()).toEqual(['currency', 'theme']);
		expect(await settingsStore.value('currency')).toBe('"USD"');
		for (const { key, value } of moved) {
			expect((await db.deviceSettings.get(key))?.value).toBe(value);
		}
	});

	it('leave a file that has nothing else without shared settings', async () => {
		const result = await restoreBackup(file(moved));

		expect(result.restored).toEqual(['device']);
		expect(await settingKeys()).toEqual(['currency', 'theme']);
	});

	it('stay out when This device is not restored', async () => {
		await restoreBackup(file([...moved, new Setting('currency', '"USD"')]), {
			sections: ['settings']
		});

		expect(await db.deviceSettings.get('webdav-settings')).toBeUndefined();
		expect(await settingsStore.value('webdav-settings')).toBeUndefined();
	});
});

describe('createBackupFile', () => {
	it('downloads the backup under the given file name', async () => {
		const createObjectURL = vi.fn(() => 'blob:fake');
		const revokeObjectURL = vi.fn();
		vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
		const clicked: { href: string; download: string }[] = [];
		vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
			this: HTMLAnchorElement
		) {
			clicked.push({ href: this.href, download: this.download });
		});

		await createBackupFile('my-backup.json', basic);

		expect(clicked).toEqual([{ href: 'blob:fake', download: 'my-backup.json' }]);
		const blob = (createObjectURL.mock.calls[0] as unknown as [Blob])[0];
		const file = await decodeBackup(new Uint8Array(await blob.arrayBuffer()));
		expect(file.compressed).toBe(true);
		expect(backedUpSettings(JSON.parse(file.content))).toHaveLength(2);
		expect(document.querySelector('a[download]')).toBeNull();
		vi.unstubAllGlobals();
	});
});

const PASSPHRASE = 'correct horse battery staple';
const sync = ['settings', 'device'] as const;
const encryption = { passphrase: PASSPHRASE, lock: 'passphrase' } as const;

/** The encrypted block of credentials, as format 2 has it. */
async function sealSecrets(secrets: Record<string, unknown>) {
	const { params, key } = await createKeyParams(PASSPHRASE);
	const data = await encrypt(key, new TextEncoder().encode(JSON.stringify(secrets)));
	return { v: 1, params, data: toBase64(data) };
}

/** A format 2 file of this device's S3 connection, with its secret in the encrypted block. */
const format2 = async () =>
	JSON.stringify({
		version: 2,
		device: {
			id: 'this-device',
			settings: [
				{
					key: DeviceSettingKeys.s3Settings,
					value: JSON.stringify({ ...s3, secretAccessKey: '' })
				}
			]
		},
		withheld: ['s3.secretAccessKey'],
		secrets: await sealSecrets({
			[`device:${DeviceSettingKeys.s3Settings}`]: { secretAccessKey: s3.secretAccessKey }
		})
	});

const s3 = {
	endpoint: 'https://s3.example.com',
	region: 'auto',
	bucket: 'books',
	prefix: '',
	accessKeyId: 'AKIAEXAMPLE',
	secretAccessKey: 'sekrit-key',
	passphrase: 'bucket-passphrase'
};

async function seedCredentials() {
	await deviceSettings.set(DeviceSettingKeys.s3Settings, s3);
	await deviceSettings.set(DeviceSettingKeys.peerName, 'Phone');
	await deviceSettings.set(DeviceSettingKeys.webdavSettings, {
		url: 'https://dav.example.com',
		username: 'alice',
		password: 'dav-pass'
	});
}

const s3Stored = async () => (await deviceSettings.get<typeof s3>(DeviceSettingKeys.s3Settings))!;

/** Simulates a clean device: nothing stored. */
async function wipe() {
	await settingsStore.destroy();
	await db.deviceSettings.clear();
	await db.peers.clear();
	await db.revocations.clear();
}

describe('credentials', () => {
	beforeEach(async () => {
		await db.deviceSettings.clear();
		await seedCredentials();
	});

	it('are left out of the file unless asked for', async () => {
		const text = await createBackup({ sections: [...sync] });

		for (const secret of ['AKIAEXAMPLE', 'sekrit-key', 'bucket-passphrase', 'dav-pass']) {
			expect(text).not.toContain(secret);
		}
		const backup = JSON.parse(text);
		expect(backup.credentials).toBeUndefined();
		// Everything else of those settings is in.
		const stored = JSON.parse(
			backup.device.settings.find((x: Setting) => x.key === DeviceSettingKeys.s3Settings).value
		);
		expect(stored).toEqual({ ...s3, accessKeyId: '', secretAccessKey: '', passphrase: '' });
		expect(backup.withheld.sort()).toEqual(
			['s3.accessKeyId', 's3.secretAccessKey', 's3.passphrase', 'webdav.password'].sort()
		);
	});

	it('are refused in a file that is not encrypted', async () => {
		await expect(encodeBackup({ sections: [...sync], credentials: true })).rejects.toThrow(
			'has to be encrypted'
		);
	});

	it('come back from an encrypted file', async () => {
		const { bytes } = await encodeBackup({ sections: [...sync], credentials: true, encryption });
		await wipe();

		const result = await restoreBackup((await decodeBackup(bytes, PASSPHRASE)).content);

		expect(result.secrets).toBe('restored');
		expect(result.missing).toEqual([]);
		expect(await s3Stored()).toEqual(s3);
		expect(await deviceSettings.get(DeviceSettingKeys.webdavSettings)).toMatchObject({
			password: 'dav-pass'
		});
	});

	it('of a format 2 file come back with the right passphrase', async () => {
		const text = await format2();
		await wipe();

		const result = await restoreBackup(text, { secretsPassphrase: PASSPHRASE });

		expect(result.secrets).toBe('restored');
		expect(await s3Stored()).toEqual(s3);
	});

	it.each([
		['wrong-passphrase', 'not the passphrase'],
		['skipped', undefined]
	])('of a format 2 file: %s restores everything else', async (outcome, secretsPassphrase) => {
		const text = await format2();
		await wipe();

		const result = await restoreBackup(text, { secretsPassphrase });

		expect(result.secrets).toBe(outcome);
		expect(await s3Stored()).toEqual({ ...s3, secretAccessKey: '' });
		expect(result.missing).toEqual(['s3.secretAccessKey']);
	});

	it('are reported as missing when the file has none, for the pages to ask for', async () => {
		const text = await createBackup({ sections: [...sync] });
		await wipe();

		const result = await restoreBackup(text);

		expect(result.secrets).toBe('none');
		// No page asks for a passphrase of the channel any more.
		expect([...result.missing].sort()).toEqual(
			['s3.accessKeyId', 's3.secretAccessKey', 'webdav.password'].sort()
		);
		expect((await getRestoreMissing()).sort()).toEqual([...result.missing].sort());
	});

	it('already on this device are kept for the same bucket, not for another', async () => {
		const text = await createBackup({ sections: [...sync] });

		await restoreBackup(text);
		expect(await s3Stored()).toEqual(s3);
		expect((await getRestoreMissing()).filter((id) => id.startsWith('s3.'))).toEqual([]);

		await deviceSettings.set(DeviceSettingKeys.s3Settings, { ...s3, bucket: 'other' });
		await restoreBackup(text);
		expect(await s3Stored()).toMatchObject({ bucket: 'books', secretAccessKey: '' });
	});

	it('need a long enough passphrase', async () => {
		await expect(
			encodeBackup({ sections: [...sync], encryption: { ...encryption, passphrase: 'short' } })
		).rejects.toThrow('at least');
	});
});

describe('device section', () => {
	beforeEach(async () => {
		await db.deviceSettings.clear();
		await deviceSettings.set(DeviceSettingKeys.peerName, 'Phone');
		await deviceSettings.set(DeviceSettingKeys.visibleCards, ['a', 'b']);
		// Tied to this device or to its sync progress: never in the file.
		await deviceSettings.set(DeviceSettingKeys.peerId, 'this-device');
		await deviceSettings.set(DeviceSettingKeys.deltaSyncState, { x: 1 });
		await deviceSettings.set(DeviceSettingKeys.syncGroupSecret, 'group-secret');
	});

	it('holds the portable settings and the device ID only', async () => {
		const backup = JSON.parse(await createBackup({ sections: ['device'] }));

		expect(backup.device.id).toBe('this-device');
		expect(backup.device.settings.map((s: Setting) => s.key).sort()).toEqual(
			[DeviceSettingKeys.peerName, DeviceSettingKeys.visibleCards].sort()
		);
		expect(JSON.stringify(backup)).not.toContain('group-secret');
	});

	it('keeps the device it was made on as the previous device, held until a person decides', async () => {
		const text = await createBackup({ sections: ['device'] });
		await db.deviceSettings.clear();
		const { getDeviceId } = await import('#lib/sync/ydocDevices');
		vi.mocked(getDeviceId).mockResolvedValue('new-device');

		const result = await restoreBackup(text);

		expect(result.predecessor).toBe('this-device');
		expect(await deviceSettings.get(DeviceSettingKeys.previousDeviceId)).toBe('this-device');
		expect(await getRestoredDevice()).toEqual({ id: 'this-device' });
		expect(await deviceSettings.get(DeviceSettingKeys.peerName)).toBe('Phone');
		vi.mocked(getDeviceId).mockResolvedValue('this-device');
	});

	it.each([
		['an S3 sync', () => deviceSettings.set(DeviceSettingKeys.s3LastSync, '2026-01-01')],
		[
			'a sync from the Sync page',
			() => deviceSettings.set(DeviceSettingKeys.syncChannelLastSync, { peer: '2026-01-01' })
		],
		[
			'uploaded changes',
			() => deviceSettings.set(`${DeviceSettingKeys.deltaSyncState}:xacts:b`, { nextSeq: 2 })
		],
		['pairing', () => db.peers.add({ id: 'p', fileSyncInitializedAt: '2026-01-01' } as never)]
	])('records no previous device after %s', async (_name, sync) => {
		const text = await createBackup({ sections: ['device'] });
		await db.deviceSettings.clear();
		await db.peers.clear();
		await sync();
		const { getDeviceId } = await import('#lib/sync/ydocDevices');
		vi.mocked(getDeviceId).mockResolvedValueOnce('new-device');

		const result = await restoreBackup(text);

		expect(result.predecessor).toBeUndefined();
		expect(await getRestoredDevice()).toBeNull();
		expect(await deviceSettings.get(DeviceSettingKeys.peerName)).toBe('Phone');
		await db.peers.clear();
	});

	it('records the previous device when changes only wait for a first sync', async () => {
		const text = await createBackup({ sections: ['device'] });
		await db.deviceSettings.clear();
		await db.peers.clear();
		await deviceSettings.set(`${DeviceSettingKeys.deltaSyncState}:xacts:b`, {
			nextSeq: 1,
			snapId: null,
			applied: {},
			outbox: 'AAA='
		});
		const { getDeviceId } = await import('#lib/sync/ydocDevices');
		vi.mocked(getDeviceId).mockResolvedValueOnce('new-device');

		expect((await restoreBackup(text)).predecessor).toBe('this-device');
	});

	it('restoring on the same device sets no previous device', async () => {
		const text = await createBackup({ sections: ['device'] });

		const result = await restoreBackup(text);

		expect(result.predecessor).toBeUndefined();
		expect(await getRestoredDevice()).toBeNull();
	});

	it('does not touch the settings that stay with this device', async () => {
		const text = await createBackup({ sections: ['device'] });
		await deviceSettings.set(DeviceSettingKeys.deltaSyncState, { x: 2 });

		await restoreBackup(text);

		expect(await deviceSettings.get(DeviceSettingKeys.deltaSyncState)).toEqual({ x: 2 });
		expect(await deviceSettings.get(DeviceSettingKeys.peerId)).toBe('this-device');
	});
});

describe('trusted devices', () => {
	const peer = (id: string, extra: Record<string, unknown> = {}) => ({
		id,
		name: `Device ${id}`,
		trustedAt: '2026-01-01T00:00:00.000Z',
		publicKey: `key-${id}`,
		...extra
	});
	const eviction = (id: string, status: 'evicted' | 'readmitted' = 'evicted') => ({
		id,
		status,
		record: {},
		name: '',
		fingerprint: '',
		byName: '',
		receivedAt: '2026-01-02T00:00:00.000Z',
		seen: false
	});

	beforeEach(async () => {
		await db.peers.clear();
		await db.revocations.clear();
	});

	it('are added on restore, and what is there is not overwritten', async () => {
		await db.peers.bulkAdd([peer('a'), peer('b')] as never);
		const text = await createBackup({ sections: ['device'] });
		await db.peers.clear();
		await db.peers.add(peer('a', { name: 'Renamed here', readOnly: true }) as never);

		await restoreBackup(text);

		expect((await db.peers.toArray()).map((p) => p.id).sort()).toEqual(['a', 'b']);
		expect((await db.peers.get('a'))!.name).toBe('Renamed here');
	});

	it('are added without the mark of a file-sync baseline, which is not restored', async () => {
		await db.peers.add(peer('a', { fileSyncInitializedAt: '2026-01-02' }) as never);
		const text = await createBackup({ sections: ['device'] });
		await db.peers.clear();

		await restoreBackup(text);

		expect(await db.peers.get('a')).toEqual(peer('a'));
	});

	it('do not bring back a device that was evicted, here or in the backup', async () => {
		await db.peers.bulkAdd([peer('a'), peer('b'), peer('c', { legacyIds: ['c-old'] })] as never);
		await db.revocations.add(eviction('b') as never);
		const text = await createBackup({ sections: ['device'] });
		await db.peers.clear();
		await db.revocations.clear();
		await db.revocations.add(eviction('c-old') as never);

		await restoreBackup(text);

		expect((await db.peers.toArray()).map((p) => p.id)).toEqual(['a']);
		// The tombstone from the backup is kept too, so the device cannot return through an introduction.
		expect((await db.revocations.toArray()).map((r) => r.id).sort()).toEqual(['b', 'c-old']);
	});

	it('are counted before a restore: those not here and not evicted', async () => {
		await db.peers.bulkAdd([peer('a'), peer('b'), peer('c')] as never);
		await db.revocations.add(eviction('c') as never);
		const text = await createBackup({ sections: ['device'] });
		await db.peers.clear();
		await db.revocations.clear();
		await db.peers.add(peer('a') as never);

		expect(await previewRestoredPeers(text)).toBe(1);
		// Counting writes nothing.
		expect(await db.peers.count()).toBe(1);
		expect(await db.revocations.count()).toBe(0);
	});

	it('a device that was re-admitted since is not blocked', async () => {
		await db.peers.add(peer('a') as never);
		await db.revocations.add(eviction('a', 'readmitted') as never);
		const text = await createBackup({ sections: ['device'] });
		await db.peers.clear();

		await restoreBackup(text);

		expect((await db.peers.toArray()).map((p) => p.id)).toEqual(['a']);
	});
});

describe('working set', () => {
	it('is exported from the store and merged into it on restore', async () => {
		const doc = new Y.Doc();
		doc.getMap('xacts').set('a', { id: 'a' });
		const state = Y.encodeStateAsUpdate(doc);
		const importState = vi.fn(async () => []);
		const wouldIgnore = async () => false;
		setXactStore({ exportState: async () => state, importState, wouldIgnore } as never);

		const text = await createBackup({ sections: ['workingSet'] });
		const result = await restoreBackup(text);

		expect(result.restored).toEqual(['workingSet']);
		expect(importState).toHaveBeenCalledOnce();
		expect(Array.from((importState.mock.calls[0] as unknown as [Uint8Array])[0])).toEqual(
			Array.from(state)
		);
	});
});

describe('inspectBackup', () => {
	it('reports the version, the sections and the credentials block', async () => {
		await db.deviceSettings.clear();
		await deviceSettings.set(DeviceSettingKeys.mistralApiKey, 'mistral-key');
		const text = await createBackup({
			sections: ['settings', 'scx'],
			credentials: true,
			encryption
		});

		expect(inspectBackup(text)).toEqual({
			version: BACKUP_VERSION,
			sections: ['settings', 'scx', 'credentials'],
			hasSecrets: true,
			secretsNeedPassphrase: false,
			credentials: ['mistral'],
			scxIsList: false,
			counts: { settings: 2, peers: 0 }
		});
	});

	it('reads a version 1 file', () => {
		const info = inspectBackup(JSON.stringify({ settings: [], scx: [] }));

		expect(info).toMatchObject({ version: 1, sections: ['settings', 'scx'], hasSecrets: false });
	});

	it('throws for a file that cannot be restored', () => {
		expect(() => inspectBackup('nope')).toThrow('not valid JSON');
	});
});

describe('every credential', () => {
	const whole = [
		[DeviceSettingKeys.mistralApiKey, 'mistral-key'],
		[DeviceSettingKeys.awareApiKey, 'aware-key'],
		[DeviceSettingKeys.scalableTokens, { clientId: 'c', accessToken: 'scalable-token' }],
		[DeviceSettingKeys.enableBankingCredentials, { appId: 'a', privateKeyPem: 'private-pem' }],
		[DeviceSettingKeys.enableBankingSessions, [{ sessionId: 'bank-session' }]]
	] as const;
	const proxy = { url: 'https://proxy.example.com/api/proxy', key: 'proxy-key' };

	beforeEach(async () => {
		await wipe();
		await seedCredentials();
		for (const [key, value] of whole) await deviceSettings.set(key, value);
		await deviceSettings.set(DeviceSettingKeys.proxy, proxy);
	});

	/** A file with the credentials and nothing else. */
	const credentialsOnly = () => createBackup({ sections: [], credentials: true, encryption });
	const restoreCredentials = (text: string) => restoreBackup(text, { sections: ['credentials'] });

	it('is in the credentials, whichever other sections are chosen, and listed', async () => {
		const text = await credentialsOnly();

		expect(inspectBackup(text)).toMatchObject({
			sections: ['credentials'],
			credentials: [
				'webdav',
				's3',
				'proxy',
				'mistral',
				'aware',
				'scalable',
				'enableBanking',
				'enableBankingSessions'
			]
		});
		await wipe();
		expect((await restoreCredentials(text)).restored).toEqual(['credentials']);
		for (const [key, value] of whole) expect(await deviceSettings.get(key)).toEqual(value);
		expect(await deviceSettings.get(DeviceSettingKeys.proxy)).toEqual(proxy);
		expect(await s3Stored()).toEqual(s3);
		expect(await deviceSettings.get(DeviceSettingKeys.webdavSettings)).toMatchObject({
			password: 'dav-pass'
		});
		// Nothing but the credentials.
		expect(await deviceSettings.get(DeviceSettingKeys.peerName)).toBeNull();
	});

	it('is never readable in the file', async () => {
		const { bytes } = await encodeBackup({ credentials: true, encryption });
		const encrypted = new TextDecoder().decode(bytes);
		const plain = await createBackup();

		for (const secret of [
			'mistral-key',
			'aware-key',
			'scalable-token',
			'private-pem',
			'bank-session',
			'proxy-key'
		]) {
			expect(encrypted).not.toContain(secret);
			expect(plain).not.toContain(secret);
		}
		expect(plain).toContain(proxy.url);
	});

	it('replaces a connection as a whole, so a secret keeps its URL', async () => {
		const text = await credentialsOnly();
		await deviceSettings.set(DeviceSettingKeys.proxy, { url: 'https://other.test', key: 'other' });
		await deviceSettings.set(DeviceSettingKeys.s3Settings, { ...s3, bucket: 'other' });

		await restoreCredentials(text);

		expect(await deviceSettings.get(DeviceSettingKeys.proxy)).toEqual(proxy);
		expect(await s3Stored()).toEqual(s3);
	});

	it('leaves alone what the file does not have', async () => {
		await deviceSettings.delete(DeviceSettingKeys.mistralApiKey);
		await deviceSettings.set(DeviceSettingKeys.awareApiKey, '');
		const text = await credentialsOnly();
		await deviceSettings.set(DeviceSettingKeys.mistralApiKey, 'local-mistral');
		await deviceSettings.set(DeviceSettingKeys.awareApiKey, 'local-aware');

		await restoreCredentials(text);

		expect(await deviceSettings.get(DeviceSettingKeys.mistralApiKey)).toBe('local-mistral');
		expect(await deviceSettings.get(DeviceSettingKeys.awareApiKey)).toBe('local-aware');
	});

	it('keeps a local proxy key for the same URL only, without the credentials', async () => {
		const text = await createBackup({ sections: ['device'] });

		await restoreBackup(text);
		expect(await deviceSettings.get(DeviceSettingKeys.proxy)).toEqual(proxy);

		await deviceSettings.set(DeviceSettingKeys.proxy, { url: 'https://other.test', key: 'other' });
		await restoreBackup(text);
		expect(await deviceSettings.get(DeviceSettingKeys.proxy)).toEqual({ url: proxy.url, key: '' });
	});

	it('keeps the local TURN credentials of the same servers', async () => {
		const servers = [
			{ urls: 'stun:stun.example.com' },
			{ urls: 'turn:turn.example.com', username: 'turn-user', credential: 'turn-secret' }
		];
		await deviceSettings.set(DeviceSettingKeys.peerIceServers, servers);
		const text = await createBackup({ sections: ['device'] });

		await restoreBackup(text);

		expect(await deviceSettings.get(DeviceSettingKeys.peerIceServers)).toEqual(servers);
	});

	it('takes the fields it fills in off the list of missing ones', async () => {
		const plain = await createBackup({ sections: ['device'] });
		const text = await credentialsOnly();
		await wipe();
		await restoreBackup(plain);
		expect(await getRestoreMissing()).toContain('s3.secretAccessKey');

		await restoreCredentials(text);

		expect(await getRestoreMissing()).toEqual([]);
	});

	it('is not written for a setting that is no credential, whatever the block holds', async () => {
		const file = JSON.parse(await credentialsOnly());
		file.credentials = {
			'device:peerId': '"intruder"',
			'device:speech.mistral.api-key': '"new-key"'
		};

		await restoreCredentials(JSON.stringify(file));

		expect(await deviceSettings.get(DeviceSettingKeys.peerId)).toBeNull();
		expect(await deviceSettings.get(DeviceSettingKeys.mistralApiKey)).toBe('new-key');
	});
});

describe('credentials of a format 2 file', () => {
	const local = { ...s3, accessKeyId: '', secretAccessKey: '', passphrase: '' };
	const file = async () =>
		JSON.stringify({
			version: 2,
			device: {
				id: 'this-device',
				settings: [{ key: DeviceSettingKeys.s3Settings, value: JSON.stringify(local) }]
			},
			secrets: await sealSecrets({
				[`device:${DeviceSettingKeys.s3Settings}`]: { secretAccessKey: 'from-file' }
			})
		});
	const alone = async () =>
		restoreBackup(await file(), { sections: ['credentials'], secretsPassphrase: PASSPHRASE });

	beforeEach(() => db.deviceSettings.clear());

	it('are added to a local connection that matches the one in the file', async () => {
		await deviceSettings.set(DeviceSettingKeys.s3Settings, local);

		expect((await alone()).unmatched).toBeUndefined();

		expect(await s3Stored()).toEqual({ ...local, secretAccessKey: 'from-file' });
	});

	it('are left out, and reported, for another connection', async () => {
		await deviceSettings.set(DeviceSettingKeys.s3Settings, { ...local, bucket: 'other' });

		expect((await alone()).unmatched).toEqual([DeviceSettingKeys.s3Settings]);

		expect(await s3Stored()).toEqual({ ...local, bucket: 'other' });
	});
});

describe('This device', () => {
	beforeEach(() => db.deviceSettings.clear());
	afterEach(() => vi.unstubAllGlobals());

	it('has no folder names, also from an older file', async () => {
		const folders = [DeviceSettingKeys.importBookDirectory, DeviceSettingKeys.exportBookDirectory];
		for (const key of folders) await deviceSettings.set(key, 'books');
		expect(await createBackup({ sections: ['device'] })).not.toContain('books');
		await db.deviceSettings.clear();

		await restoreBackup(
			JSON.stringify({
				version: 2,
				device: { id: 'this-device', settings: folders.map((key) => ({ key, value: '"books"' })) }
			})
		);

		for (const key of folders) expect(await deviceSettings.get(key)).toBeNull();
	});

	it.each([
		['granted', true],
		['default', false],
		['denied', false]
	])('with the permission %s, restores notifications as on: %s', async (permission, on) => {
		await deviceSettings.set(DeviceSettingKeys.notificationsEnabled, true);
		await deviceSettings.set(DeviceSettingKeys.notificationTime, '07:15');
		const text = await createBackup({ sections: ['device'] });
		await db.deviceSettings.clear();
		vi.stubGlobal('Notification', { permission });

		const result = await restoreBackup(text);

		expect(await deviceSettings.get(DeviceSettingKeys.notificationsEnabled)).toBe(on);
		expect(await deviceSettings.get(DeviceSettingKeys.notificationTime)).toBe('07:15');
		expect(result.notificationsOff).toBe(on ? undefined : true);
	});
});

describe('the security key', () => {
	const KEY = 'the key of the file';
	const OTHER = 'the key of this device';

	async function setKey(key: string) {
		await deviceSettings.set(DeviceSettingKeys.securityKey, key);
		await deviceSettings.set(DeviceSettingKeys.securityKeyHash, await hashSecurityKey(key));
	}

	/** A file of a device whose key is `KEY`. */
	async function fileWithKey(sections: BackupOptions['sections'] = ['device']) {
		await db.deviceSettings.clear();
		await setKey(KEY);
		const text = await createBackup({ sections, credentials: true, encryption });
		await db.deviceSettings.clear();
		return text;
	}

	const savedKey = () => deviceSettings.get(DeviceSettingKeys.securityKey);

	it('is restored to a device that has none, with This device', async () => {
		const result = await restoreBackup(await fileWithKey());

		expect(result.securityKeyKept).toBeUndefined();
		expect(await savedKey()).toBe(KEY);
		expect(await verifySecurityKey(KEY)).toBe(true);
	});

	it('counts as set when the credentials alone are restored', async () => {
		await restoreBackup(await fileWithKey([]));

		expect(await savedKey()).toBe(KEY);
		expect(await verifySecurityKey(KEY)).toBe(true);
	});

	it('does not replace another key that is set, nor its hash', async () => {
		const text = await fileWithKey();
		await setKey(OTHER);

		const result = await restoreBackup(text);

		expect(result.securityKeyKept).toBe(true);
		expect(await savedKey()).toBe(OTHER);
		expect(await verifySecurityKey(OTHER)).toBe(true);
	});

	it('does not replace the hash of a set key without the credentials either', async () => {
		const text = await fileWithKey();
		await setKey(OTHER);

		await restoreBackup(text, { sections: ['device'] });

		expect(await verifySecurityKey(OTHER)).toBe(true);
	});

	it('comes back to a device that knows it by its hash only', async () => {
		const text = await fileWithKey();
		await deviceSettings.set(DeviceSettingKeys.securityKeyHash, await hashSecurityKey(KEY));

		const result = await restoreBackup(text);

		expect(result.securityKeyKept).toBeUndefined();
		expect(await savedKey()).toBe(KEY);
	});
});

describe('encrypted files', () => {
	const options = {
		...basic,
		encryption: { passphrase: PASSPHRASE, lock: 'securityKey' }
	} as const;

	it('hold nothing readable, and say what locked them', async () => {
		const { bytes, encrypted } = await encodeBackup(options);

		expect(encrypted).toBe(true);
		expect(fileLock(bytes)).toBe('securityKey');
		expect(fileLock((await encodeBackup(basic)).bytes)).toBeNull();
		const text = new TextDecoder().decode(bytes);
		expect(text).not.toContain('currency');
		expect(text).not.toContain(PASSPHRASE);
	});

	it('open with what locked them', async () => {
		const { bytes, content } = await encodeBackup(options);

		expect(await decodeBackup(bytes, PASSPHRASE)).toEqual({
			content,
			compressed: true,
			encrypted: true
		});
		await expect(decodeBackup(bytes)).rejects.toThrow('encrypted');
		await expect(decodeBackup(bytes, 'another passphrase')).rejects.toThrow(WrongFileKeyError);
	});

	it.each([
		['the lock', 5],
		['the salt', 12],
		['the content', -1]
	])('do not open when %s was changed', async (_what, at) => {
		const { bytes } = await encodeBackup(options);
		const i = at < 0 ? bytes.length + at : at;
		// 1 and 2 are the locks: each turns into the other.
		bytes[i] ^= 3;

		await expect(decodeBackup(bytes, PASSPHRASE)).rejects.toThrow(WrongFileKeyError);
	});

	it('are refused when cut short', async () => {
		const { bytes } = await encodeBackup(options);

		await expect(decodeBackup(bytes.slice(0, 20), PASSPHRASE)).rejects.toThrow('damaged');
	});
});

describe('decodeBackup', () => {
	it('reads a compressed file and plain JSON, whatever their names', async () => {
		const text = await createBackup(basic);

		expect(await decodeBackup(await compressBackup(text))).toEqual({
			content: text,
			compressed: true,
			encrypted: false
		});
		expect(await decodeBackup(new TextEncoder().encode(text))).toEqual({
			content: text,
			compressed: false,
			encrypted: false
		});
	});

	it('rejects a damaged compressed file', async () => {
		const bytes = await compressBackup(await createBackup(basic));

		await expect(decodeBackup(bytes.slice(0, 20))).rejects.toThrow('damaged');
	});
});
