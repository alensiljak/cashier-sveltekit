/*
    What an approved device is sent when it joins, and how it saves it
    (doc/backup.md#joining-a-device). Both devices use the one test database, which is cleared
    between sending and receiving.
*/
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/utils/notifier', () => ({
	default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
}));

import db from '#lib/data/db';
import { Revocation, TrustedPeer } from '#lib/data/model';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { applyJoinData, collectJoinData, listSendable } from '#lib/services/joinData';
import {
	setSecurityKey,
	verifySecurityKey,
	WrongSecurityKeyError
} from '#lib/services/securityKey';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { PeerPresence } from '#lib/sync/peerPresence.svelte';

const KEY = 'correct horse battery staple';
const S3 = {
	endpoint: 'https://s3.example.com',
	region: 'auto',
	bucket: 'books',
	prefix: '',
	accessKeyId: 'AKID',
	secretAccessKey: 's3-secret',
	encrypt: true
};
const WEBDAV = { url: 'https://dav.example.com/', username: '', password: '' };

const peer = (id: string, extra: Partial<TrustedPeer> = {}) =>
	Object.assign(new TrustedPeer(), {
		id,
		name: id,
		publicKey: `key-of-${id}`,
		trustedAt: '2026-01-01T00:00:00Z',
		...extra
	});

const tombstone = (id: string) =>
	Object.assign(new Revocation(), {
		id,
		status: 'evicted',
		record: { v: 1, revoked: id, by: 'inviter', at: 1, sig: `sig-${id}` }
	});

const clear = () =>
	Promise.all([db.deviceSettings.clear(), db.peers.clear(), db.revocations.clear()]);

async function fillInviter() {
	await setSecurityKey(KEY);
	await deviceSettings.set(DeviceSettingKeys.s3Settings, S3);
	await deviceSettings.set(DeviceSettingKeys.webdavSettings, WEBDAV);
	await deviceSettings.set(DeviceSettingKeys.mistralApiKey, 'mistral-secret');
	await deviceSettings.set(DeviceSettingKeys.syncGroupSecret, 'group-secret');
	await deviceSettings.set(DeviceSettingKeys.peerName, 'Laptop');
	await db.peers.bulkPut([peer('tablet', { fileSyncInitializedAt: 'then' }), peer('joiner')]);
	await db.revocations.bulkPut([tombstone('lost'), tombstone('joiner')]);
}

beforeEach(clear);
afterEach(() => vi.restoreAllMocks());

describe('what is offered', () => {
	it('lists what this device holds, a WebDAV address without a password included', async () => {
		await fillInviter();

		expect((await listSendable()).sort()).toEqual(['mistral', 's3', 'webdav']);
	});

	it('offers nothing on a device without connections', async () => {
		expect(await listSendable()).toEqual([]);
	});
});

describe('what is sent', () => {
	it('holds the security key and the chosen credentials, and nothing else of the settings', async () => {
		await fillInviter();

		const data = await collectJoinData('joiner', { connections: ['s3'], securityKey: KEY });

		expect(Object.keys(data.credentials).sort()).toEqual([
			'device:s3-settings',
			'device:securityKey'
		]);
		const text = JSON.stringify(data);
		for (const unwanted of ['mistral-secret', WEBDAV.url, 'group-secret', 'Laptop']) {
			expect(text).not.toContain(unwanted);
		}
	});

	it('holds the other trusted and removed devices, without what concerns the joiner', async () => {
		await fillInviter();

		const { peers } = await collectJoinData('joiner', { connections: [], securityKey: KEY });

		expect(peers.peers.map((p) => p.id)).toEqual(['tablet']);
		expect(peers.peers[0].fileSyncInitializedAt).toBeUndefined();
		expect(peers.revocations.map((r) => [r.id, r.seen])).toEqual([['lost', true]]);
	});

	it('refuses a security key that is not this device’s', async () => {
		await fillInviter();

		await expect(
			collectJoinData('joiner', { connections: ['s3'], securityKey: 'another long key' })
		).rejects.toThrow(WrongSecurityKeyError);
	});
});

describe('what the joiner saves', () => {
	async function sent(connections: string[]) {
		await fillInviter();
		const data = await collectJoinData('joiner', { connections, securityKey: KEY });
		await clear();
		// As it arrives.
		return JSON.parse(JSON.stringify(data)) as unknown;
	}

	it('saves the connections, a usable security key and the devices', async () => {
		const data = await sent(['s3', 'webdav']);

		const receipt = await applyJoinData(data, ['joiner', 'inviter']);

		expect(receipt.securityKeyKept).toBe(false);
		expect(receipt.received.sort()).toEqual(['s3', 'securityKey', 'webdav']);
		expect(await deviceSettings.get(DeviceSettingKeys.s3Settings)).toEqual(S3);
		expect(await deviceSettings.get(DeviceSettingKeys.webdavSettings)).toEqual(WEBDAV);
		expect(await deviceSettings.get(DeviceSettingKeys.securityKey)).toBe(KEY);
		expect(await verifySecurityKey(KEY)).toBe(true);
		expect(await deviceSettings.get(DeviceSettingKeys.mistralApiKey)).toBeNull();
		expect((await db.peers.toArray()).map((p) => p.id)).toEqual(['tablet']);
		expect((await db.revocations.toArray()).map((r) => r.id)).toEqual(['lost']);
	});

	it('keeps another security key set here, and says so', async () => {
		const data = await sent(['s3']);
		await setSecurityKey('the key of this device');

		const receipt = await applyJoinData(data, ['joiner', 'inviter']);

		expect(receipt).toEqual({ received: ['s3'], securityKeyKept: true });
		expect(await verifySecurityKey('the key of this device')).toBe(true);
		expect(await deviceSettings.get(DeviceSettingKeys.securityKey)).toBe('the key of this device');
	});

	it('takes nothing about itself or the sender, and replaces no trusted record', async () => {
		const data = await sent([]);
		await db.peers.put(peer('tablet', { name: 'My tablet' }));

		await applyJoinData(data, ['joiner', 'lost']);

		expect((await db.peers.toArray()).map((p) => p.name)).toEqual(['My tablet']);
		expect(await db.revocations.count()).toBe(0);
	});

	it('writes nothing of what is damaged', async () => {
		for (const damaged of [null, 'text', { version: 3, peers: { peers: [{}], revocations: [] } }]) {
			await expect(applyJoinData(damaged, [])).rejects.toThrow();
		}
		expect(await db.deviceSettings.count()).toBe(0);
		expect(await db.peers.count()).toBe(0);
	});
});

describe('the network of an invite', () => {
	let counter = 0;
	const emptySettings = async () => {
		const store = new CrdtSettingsStore(`join-test-settings-${++counter}`);
		await store.initialize();
		setSettingsStore(store);
		return store;
	};

	it('writes no shared setting on a new device, which then still counts as without data', async () => {
		const store = await emptySettings();
		const presence = new PeerPresence();

		await presence.useStrategy('mqtt');

		expect(presence.strategy).toBe('mqtt');
		expect(await store.hasHistory()).toBe(false);
		store.close();
	});

	it('saves it on a device that has shared settings', async () => {
		const store = await emptySettings();
		await store.put([{ key: 'currency', value: '"EUR"' }]);

		await new PeerPresence().useStrategy('mqtt');

		expect((await store.entries()).map((s) => s.key).sort()).toEqual([
			'currency',
			'peerRelayStrategy'
		]);
		store.close();
	});
});
