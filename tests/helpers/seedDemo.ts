/*
    Seeds the app the way onboarding's "Try demo data" does, minus the worker
    reload: demoDataService.activateDemoData() over the fake OPFS + fake
    IndexedDB, with fresh CRDT stores injected into the registries.

    The test file must mock the two worker-adjacent modules first:

        vi.mock('#lib/services/ledgerReload', async () => (await import('../helpers/renderRoute')).ledgerReloadModule());
        vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
*/
import demoDataService from '#lib/services/demoDataService';
import { DeviceSettingKeys, SettingKeys, deviceSettings, settings } from '#lib/settings';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';

let counter = 0;

export interface SeededDemo {
	store: CrdtXactStore;
	scxStore: CrdtScxStore;
	xactDbName: string;
	scxDbName: string;
}

/** Activates the demo book on fresh stores; returns them for direct assertions. */
export async function seedDemoData(): Promise<SeededDemo> {
	const n = counter++;
	const xactDbName = `seeded-xacts-${n}`;
	const scxDbName = `seeded-scx-${n}`;
	const store = new CrdtXactStore(xactDbName, async () => 'test-device');
	setXactStore(store);
	const scxStore = new CrdtScxStore(scxDbName);
	setScxStore(scxStore);

	// reset the settings demo activation reads/writes
	await settings.set(SettingKeys.accountGroups, null);
	await settings.set(SettingKeys.favouriteAccounts, null);
	await settings.set(SettingKeys.forecastAccounts, null);
	await settings.set(SettingKeys.currency, null);
	await deviceSettings.set(DeviceSettingKeys.demoXactIds, null);
	await deviceSettings.set(DeviceSettingKeys.demoScxIds, null);

	await demoDataService.activateDemoData();
	return { store, scxStore, xactDbName, scxDbName };
}
