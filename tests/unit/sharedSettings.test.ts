/*
    The shared settings as they travel between devices. The important properties: they hold no
    secrets, and a bad list never damages the settings here.
*/
import { beforeEach, describe, expect, it } from 'vitest';

import db from '#lib/data/db';
import { Setting } from '#lib/data/model';
import {
	DeviceSettingKeys,
	deviceSettings,
	MOVED_TO_DEVICE_KEYS,
	SettingKeys,
	settings
} from '#lib/settings';
import {
	exportSettingsJson,
	importSettingsJson,
	isEmptySettingsJson,
	readableSettingsJson
} from '#lib/services/backup';
import { CREDENTIAL_SETTINGS, SHARED_RULES } from '#lib/services/backup/rules';
import { settingsFile } from '#lib/services/s3Files';
import { getLocalData } from '#lib/sync/peerConnection.svelte';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';

const connection = { url: 'https://dav.example.com', username: 'alice', password: 'local-secret' };
const currency = new Setting('currency', '"EUR"');
/** The WebDAV connection as an older version sends it, among the shared settings. */
const oldWebdav = new Setting(
	'webdav-settings',
	JSON.stringify({ ...connection, password: 'their-secret' })
);

let counter = 0;
let store: CrdtSettingsStore;
const stored = () => store.entries();
const webdav = () => deviceSettings.get(DeviceSettingKeys.webdavSettings);

beforeEach(async () => {
	store = new CrdtSettingsStore(`shared-settings-test-${counter++}`);
	setSettingsStore(store);
	await db.deviceSettings.clear();
	await store.put([currency]);
	await deviceSettings.set(DeviceSettingKeys.webdavSettings, connection);
});

describe('secrets', () => {
	it('belong to no shared setting', () => {
		expect(new Set(Object.values(SHARED_RULES))).toEqual(new Set(['plain']));
		expect(CREDENTIAL_SETTINGS.filter((s) => s.store !== 'device')).toEqual([]);
		for (const key of MOVED_TO_DEVICE_KEYS) {
			expect(Object.values(SettingKeys)).not.toContain(key);
			expect(Object.values(DeviceSettingKeys)).toContain(key);
		}
	});

	it('of this device are sent on no channel', async () => {
		const exported = await exportSettingsJson();
		const peer = (await getLocalData(['settings'])).settings!;
		const s3 = new TextDecoder().decode((await settingsFile().read())!);

		for (const text of [exported, peer, s3]) {
			expect(text).toContain('currency');
			expect(text).not.toContain('local-secret');
			expect(text).not.toContain('dav.example.com');
		}
	});

	it('in a list from an older version are not shown, and equal lists give equal text', () => {
		const old = JSON.stringify([oldWebdav, currency], null, 2);

		expect(readableSettingsJson(old)).not.toContain('their-secret');
		expect(readableSettingsJson(old)).toBe(readableSettingsJson(JSON.stringify([currency])));
	});
});

describe('exportSettingsJson', () => {
	it('is a list that can be imported, also after a value was set to undefined', async () => {
		await settings.set(SettingKeys.userBookFilename, undefined);

		await expect(importSettingsJson(await exportSettingsJson())).resolves.toBeUndefined();
	});
});

describe('upload', () => {
	it('is refused by S3 for an empty list', async () => {
		await store.destroy();
		const file = settingsFile();
		const bytes = (await file.read())!;

		expect(isEmptySettingsJson(new TextDecoder().decode(bytes))).toBe(true);
		expect(() => file.checkUpload!(bytes)).toThrow('empty');
	});

	it('passes for a list with settings', async () => {
		const file = settingsFile();
		const bytes = (await file.read())!;

		expect(() => file.checkUpload!(bytes)).not.toThrow();
	});
});

describe('importSettingsJson', () => {
	it('deletes what the list does not have, as the settings file replaces them', async () => {
		await settings.set(SettingKeys.forecastDays, 14);

		await importSettingsJson(JSON.stringify([currency]));

		expect((await stored()).map((s) => s.key)).toEqual(['currency']);
	});

	const entry = { key: 'currency', value: '"USD"' };

	it.each([
		['not JSON', 'nope', 'not valid JSON'],
		['not a list', '{"a":1}', 'not a list'],
		['an empty list', '[]', 'empty'],
		['an entry that is not an object', JSON.stringify([entry, 5]), 'invalid entry'],
		['an entry that is null', JSON.stringify([null]), 'invalid entry'],
		['an entry without a key', JSON.stringify([{ value: '1' }]), 'invalid entry'],
		['an empty key', JSON.stringify([{ key: '', value: '1' }]), 'invalid entry'],
		['a value that is not text', JSON.stringify([{ key: 'a', value: 1 }]), 'invalid entry'],
		['a key twice', JSON.stringify([entry, entry]), 'more than once']
	])('rejects %s and keeps the settings', async (_name, content, message) => {
		const before = await stored();

		await expect(importSettingsJson(content)).rejects.toThrow(message);

		expect(await stored()).toEqual(before);
	});

	it('replaces the settings', async () => {
		await importSettingsJson(JSON.stringify([entry]));

		expect((await stored()).map((s) => [s.key, s.value])).toEqual([['currency', '"USD"']]);
	});

	it('leaves out what is a device setting now, and keeps the connection here', async () => {
		await importSettingsJson(JSON.stringify([oldWebdav, entry]));

		expect((await stored()).map((s) => s.key)).toEqual(['currency']);
		expect(await webdav()).toEqual(connection);
	});

	it('rejects a list that holds nothing else', async () => {
		const before = await stored();

		await expect(importSettingsJson(JSON.stringify([oldWebdav]))).rejects.toThrow('empty');

		expect(await stored()).toEqual(before);
	});
});
