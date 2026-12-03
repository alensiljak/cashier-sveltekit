/*
    The shared settings as a CRDT document: one record for each setting, no secrets, and the
    conversion of the settings an older version kept in a database table.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import db from '#lib/data/db';
import { Setting } from '#lib/data/model';
import { destroySharedSettings } from '#lib/services/destroySettings';
import { DeviceSettingKeys, SettingKeys, settings } from '#lib/settings';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { TAB_ORIGIN } from '#lib/storage/crdtDocStore';
import { convertTableSettings, setSettingsStore } from '#lib/storage/settingsStoreRegistry';

let counter = 0;
const newStore = (name = `settings-store-test-${counter++}`) => new CrdtSettingsStore(name);
let store: CrdtSettingsStore;

const entry = (key: string, value: unknown) => new Setting(key, JSON.stringify(value));
const keys = async (of = store) => (await of.entries()).map((s) => s.key);

beforeEach(async () => {
	store = newStore();
	setSettingsStore(store);
	await db.settings.clear();
	await db.deviceSettings.clear();
});

describe('one record for each setting', () => {
	it('is what `settings` reads and writes', async () => {
		await settings.set(SettingKeys.currency, 'EUR');
		await settings.set(SettingKeys.forecastDays, 14);

		expect(await settings.get(SettingKeys.currency)).toBe('EUR');
		expect(await keys()).toEqual(['currency', 'forecast.days']);
		await settings.delete(SettingKeys.currency);
		expect(await settings.get(SettingKeys.currency)).toBeNull();
	});

	it('makes no change when the value is there already', async () => {
		await settings.set(SettingKeys.currency, 'EUR');
		const before = await store.contentHash();
		const updates = vi.fn();
		store.onUpdate(updates);

		await settings.set(SettingKeys.currency, 'EUR');
		await settings.delete('importer.none');

		expect(updates).not.toHaveBeenCalled();
		expect(await store.contentHash()).toBe(before);
	});

	it('merges changes to different settings', async () => {
		await settings.set(SettingKeys.currency, 'EUR');
		const other = newStore();
		await other.importState(await store.exportState());
		await settings.set(SettingKeys.dateFormat, 'D.M.YYYY');
		await other.put([entry(SettingKeys.forecastDays, 30)]);

		await store.importState(await other.exportState());

		expect(await keys()).toEqual(['currency', 'dateFormat', 'forecast.days']);
	});

	it('never takes a device setting, so that no secret gets into the document', async () => {
		await store.put([
			entry(DeviceSettingKeys.webdavSettings, { password: 'dav-secret' }),
			entry(DeviceSettingKeys.s3Settings, { secretAccessKey: 's3-secret' }),
			entry(DeviceSettingKeys.scalableTokens, 'token-secret'),
			entry(SettingKeys.currency, 'EUR')
		]);

		expect(await keys()).toEqual(['currency']);
		expect(new TextDecoder().decode(await store.exportState())).not.toContain('secret');
	});
});

describe('origins', () => {
	it('is given to a document with its first change, and goes where the document goes', async () => {
		expect(await store.origins()).toEqual([]);
		await settings.set(SettingKeys.currency, 'EUR');
		const [origin] = await store.origins();
		await settings.set(SettingKeys.currency, 'USD');

		const other = newStore();
		await other.importState(await store.exportState());
		await other.put([entry(SettingKeys.forecastDays, 30)]);

		expect(await store.origins()).toEqual([origin]);
		expect(await other.origins()).toEqual([origin]);
	});

	it('differs between documents made separately, and is gone after destroy', async () => {
		const other = newStore();
		await store.put([entry('currency', 'EUR')]);
		await other.put([entry('currency', 'EUR')]);
		expect(await store.origins()).not.toEqual(await other.origins());

		await store.destroy();

		expect(await store.origins()).toEqual([]);
	});
});

describe('conversion of the settings table', () => {
	const rows = () => [
		entry('currency', 'EUR'),
		entry('importer.ibkr', { a: 1 }),
		entry('webdav-settings', { password: 'dav-secret' })
	];

	it('moves the settings into the document, leaving out device settings', async () => {
		await db.settings.bulkAdd(rows());

		await convertTableSettings(store);

		expect(await store.entries()).toEqual([
			{ key: 'currency', value: '"EUR"' },
			{ key: 'importer.ibkr', value: '{"a":1}' }
		]);
		expect(await db.settings.count()).toBe(0);
		expect(await store.origins()).toHaveLength(1);
	});

	it('does not overwrite what the document has, when it is done again', async () => {
		await store.put([entry('currency', 'USD')]);
		await db.settings.bulkAdd(rows());

		await convertTableSettings(store);

		expect(await store.value('currency')).toBe('"USD"');
	});

	it('is saved, for the next start', async () => {
		const name = `settings-store-saved-${counter++}`;
		await db.settings.bulkAdd(rows());
		await convertTableSettings(newStore(name));

		expect(await keys(newStore(name))).toEqual(['currency', 'importer.ibkr']);
	});
});

describe('another tab', () => {
	it('gets the changes', async () => {
		const name = `settings-store-tabs-${counter++}`;
		const first = newStore(name);
		const second = newStore(name);
		await first.initialize();
		await second.initialize();

		await first.put([entry('currency', 'EUR')]);

		await vi.waitFor(async () => expect(await second.value('currency')).toBe('"EUR"'));
		first.close();
		second.close();
	});

	it('fires the local subscribers in the receiving tab', async () => {
		const name = `settings-store-tab-subscribers-${counter++}`;
		const first = newStore(name);
		const second = newStore(name);
		await first.initialize();
		await second.initialize();
		const changed = vi.fn();
		const updated = vi.fn();
		second.subscribe(changed);
		second.onUpdate(updated);

		await first.put([entry('currency', 'EUR')]);

		await vi.waitFor(async () => {
			expect(await second.value('currency')).toBe('"EUR"');
			expect(changed).toHaveBeenCalled();
			expect(updated.mock.calls.map((call) => call[1])).toContain(TAB_ORIGIN);
		});
		first.close();
		second.close();
	});
});

describe('destroySharedSettings', () => {
	it('empties the store, history included', async () => {
		await settings.set(SettingKeys.currency, 'EUR');

		await destroySharedSettings();

		expect(await keys()).toEqual([]);
		expect(await store.hasHistory()).toBe(false);

		expect(Y.decodeStateVector(await store.stateVector()).size).toBe(0);
	});
});
