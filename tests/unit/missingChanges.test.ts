/*
    The list of changes missing from a storage, which the Sync page shows, from saved sync progress.
*/
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/utils/notifier', () => ({ default: { warning: vi.fn() } }));
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/services/syncOptions.svelte', () => ({
	isSyncOptionEnabled: async (channel: string) => channel === 'webdav'
}));

import db from '#lib/data/db';
import { TrustedPeer } from '#lib/data/model';
import { dismissMissingChanges, loadMissingChanges } from '#lib/services/missingChanges';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { deviceSettingsStateStorage } from '#lib/sync/deltaStateStorage';
import type { DeltaState } from '#lib/sync/deltaSync';
import { resetDeltaSyncRegistry, webDavRemoteId } from '#lib/sync/deltaSyncRegistry';

const url = 'https://dav.example.com/';
const remoteId = webDavRemoteId(url);

const progress = (more: Partial<DeltaState>): DeltaState => ({
	nextSeq: 1,
	snapId: null,
	applied: {},
	bucketSV: {},
	outbox: null,
	...more
});

beforeEach(async () => {
	resetDeltaSyncRegistry();
	await db.deviceSettings.clear();
	await db.peers.clear();
	await db.peers.put(Object.assign(new TrustedPeer(), { id: 'phone', name: 'Phone' }));
	await deviceSettings.set(DeviceSettingKeys.webdavSettings, { url });
});

describe('missing changes', () => {
	it('lists a trusted device once, with its stores, and leaves out what is quiet', async () => {
		const missing = { phone: [{ from: 2, to: 2 }], stranger: [{ from: 2, to: 2 }] };
		for (const kind of ['settings', 'xacts'] as const) {
			await deviceSettingsStateStorage(kind, remoteId).save(progress({ missing }));
		}
		await deviceSettingsStateStorage('scx', remoteId).save(
			progress({ missing: { phone: [{ from: 1, to: 3, quiet: true }] } })
		);

		expect(await loadMissingChanges()).toMatchObject([
			{ deviceId: 'phone', name: 'Phone', kinds: ['settings', 'xacts'], waiting: false }
		]);
	});

	it('is gone once dismissed', async () => {
		await deviceSettingsStateStorage('xacts', remoteId).save(
			progress({ missing: { phone: [{ from: 2, to: 4 }] } })
		);

		await dismissMissingChanges((await loadMissingChanges())[0]);

		expect(await loadMissingChanges()).toEqual([]);
		const saved = await deviceSettingsStateStorage('xacts', remoteId).load();
		expect(saved?.missing?.phone).toEqual([{ from: 2, to: 4, quiet: true }]);
	});

	it('says when later changes wait for the missing ones', async () => {
		await deviceSettingsStateStorage('xacts', remoteId).save(progress({ waiting: { phone: [3] } }));

		expect(await loadMissingChanges()).toMatchObject([{ deviceId: 'phone', waiting: true }]);
	});
});
