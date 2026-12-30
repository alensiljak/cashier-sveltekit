/*
    One fixed sample file per released backup format (tests/data/backup/), restored
    into an empty device. All data in them is made up.

    Never regenerate or edit a sample: it stands for files people already have. v1.json
    was written by the last release of format 1 (the code before commit 23bfd8b2), v2.json
    by format 2, and the two v3 files by format 3 when it was completed: one encrypted, with the
    credentials, and one not; both are signed, by a key that was thrown away. Format 3 is not released yet, so its samples change with the format
    (see doc/projects/2026-11-28_backup-consolidation.md).
*/
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/sync/ydocDevices', async (orig) => ({
	...(await orig<typeof import('#lib/sync/ydocDevices')>()),
	getDeviceId: vi.fn(async () => 'this-device')
}));

import db from '#lib/data/db';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import {
	decodeBackup,
	fileLock,
	fileOrigin,
	inspectBackup,
	restoreBackup
} from '#lib/services/backup';

const sample = (name: string) => readFileSync(`tests/data/backup/${name}.json`, 'utf8');

const PASSPHRASE = 'sample backup passphrase';

let counter = 0;
let scxStore: CrdtScxStore;
let xactStore: CrdtXactStore;
let settingsStore: CrdtSettingsStore;

beforeEach(async () => {
	counter++;
	scxStore = new CrdtScxStore(`sample-scx-${counter}`);
	setScxStore(scxStore);
	xactStore = new CrdtXactStore(`sample-xacts-${counter}`, async () => 'this-device');
	setXactStore(xactStore);
	await xactStore.initialize();
	settingsStore = new CrdtSettingsStore(`sample-settings-${counter}`);
	setSettingsStore(settingsStore);
	await Promise.all([db.deviceSettings, db.peers, db.revocations].map((table) => table.clear()));
});

const parsed = (rows: { key: string; value: string }[]): Record<string, unknown> =>
	Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));

/** A stored table as `{ key: parsed value }`. */
const stored = async (table: typeof db.deviceSettings) => parsed(await table.toArray());

const storedShared = async () => parsed(await settingsStore.entries());

const shared = {
	currency: 'EUR',
	// The samples stand for files people already have (see the header): their saved
	// configs keep the legacy Cash-{currency} form, which restore must reproduce as-is.
	'importer.ibkr': { cashAccount: 'Assets:IB:Cash-{currency}' }
};

/** A device setting. In the files of formats 1 and 2 it is among the shared ones. */
const webdav = (password: string) => ({
	url: 'https://dav.example.com',
	username: 'alice',
	password
});

const payees = async () => (await scxStore.list()).map((s) => s.transaction?.payee);

describe('version 1 sample', () => {
	it('is described', () => {
		expect(inspectBackup(sample('v1'))).toEqual({
			version: 1,
			sections: ['settings', 'scx', 'device'],
			hasSecrets: false,
			secretsNeedPassphrase: false,
			credentials: [],
			scxIsList: true,
			counts: { settings: 2, peers: 0 }
		});
	});

	it('restores', async () => {
		const result = await restoreBackup(sample('v1'));

		expect(result).toEqual({
			restored: ['settings', 'scx', 'device'],
			secrets: 'none',
			missing: [],
			stores: { scx: { added: 2, changed: 0, deleted: 0 } }
		});
		expect(await storedShared()).toEqual(shared);
		expect(await payees()).toEqual(['Sample Rent', 'Sample Gym']);
		// The WebDAV connection, and the (empty) list of fields to fill in.
		expect(await stored(db.deviceSettings)).toEqual({
			'webdav-settings': webdav(''),
			restoreMissing: []
		});
	});
});

describe('version 2 sample', () => {
	const device = (secret: (value: string) => string) => ({
		homeCardNames: ['favourites', 'forecast'],
		'notifications.time': '08:30',
		peerIceServers: [
			{ urls: 'stun:stun.example.com' },
			{
				urls: 'turn:turn.example.com',
				username: secret('sample-turn'),
				credential: secret('sample-credential')
			}
		],
		peerName: 'Sample phone',
		's3-settings': {
			endpoint: 'https://s3.example.com',
			region: 'auto',
			bucket: 'sample-bucket',
			prefix: 'cashier',
			accessKeyId: secret('sample-access-key'),
			secretAccessKey: secret('sample-secret-key'),
			passphrase: secret('sample-s3-passphrase')
		},
		'webdav-settings': webdav(secret('sample-dav-password'))
	});
	const bookkeeping = [
		'previousDeviceId',
		'previousDeviceHeld',
		'restoreMissing',
		'sync.secrets-entered-at'
	];
	const storedDevice = async () =>
		Object.fromEntries(
			Object.entries(await stored(db.deviceSettings)).filter(([k]) => !bookkeeping.includes(k))
		);

	async function expectOtherData() {
		expect(await payees()).toEqual(['Sample Rent', 'Sample Gym']);
		expect((await xactStore.list()).map((s) => s.xact.payee)).toEqual(['Sample Grocer']);
		const [{ fileSyncInitializedAt: _, ...peer }] = JSON.parse(sample('v2')).peers.peers;
		expect(await db.peers.toArray()).toEqual([peer]);
		expect(await db.revocations.toArray()).toEqual(JSON.parse(sample('v2')).peers.revocations);
	}

	it('is described', () => {
		expect(inspectBackup(sample('v2'))).toEqual({
			version: 2,
			sections: ['settings', 'workingSet', 'scx', 'device', 'credentials'],
			hasSecrets: true,
			secretsNeedPassphrase: true,
			credentials: [],
			scxIsList: true,
			counts: { settings: 2, peers: 1 }
		});
	});

	it('restores with the credentials', async () => {
		const result = await restoreBackup(sample('v2'), { secretsPassphrase: PASSPHRASE });

		expect(result).toEqual({
			restored: ['settings', 'workingSet', 'scx', 'device', 'credentials'],
			secrets: 'restored',
			missing: [],
			stores: {
				scx: { added: 2, changed: 0, deleted: 0 },
				workingSet: { added: 1, changed: 0, deleted: 0 }
			}
		});
		expect(await storedShared()).toEqual(shared);
		expect(await storedDevice()).toEqual(device((value) => value));
		await expectOtherData();
	});

	it('restores without the credentials', async () => {
		const result = await restoreBackup(sample('v2'));

		expect(result.secrets).toBe('skipped');
		expect(result.missing).toEqual(['webdav.password', 's3.accessKeyId', 's3.secretAccessKey']);
		expect(await storedShared()).toEqual(shared);
		expect(await storedDevice()).toEqual(device(() => ''));
		await expectOtherData();
	});
});

describe('version 3 samples', () => {
	const CREDENTIALS = [
		'webdav',
		's3',
		'ice',
		'proxy',
		'mistral',
		'aware',
		'scalable',
		'enableBanking',
		'enableBankingSessions',
		'securityKey'
	];
	const bytes = (name: string) => new Uint8Array(readFileSync(`tests/data/backup/${name}`));
	/** The encrypted one, locked with the security key it holds. */
	const encrypted = () => decodeBackup(bytes('v3.json.gz.enc'), PASSPHRASE);
	const plain = () => decodeBackup(bytes('v3.json.gz'));
	const description = {
		version: 3,
		sections: ['settings', 'workingSet', 'scx', 'device'],
		hasSecrets: false,
		secretsNeedPassphrase: false,
		credentials: [],
		scxIsList: false,
		counts: { settings: 2, peers: 1 }
	};

	it('are compressed and described', async () => {
		expect(fileLock(bytes('v3.json.gz.enc'))).toBe('securityKey');
		expect(await encrypted()).toMatchObject({ compressed: true, encrypted: true });
		expect(await plain()).toMatchObject({ compressed: true, encrypted: false });
		expect(inspectBackup((await plain()).content)).toEqual(description);
		expect(inspectBackup((await encrypted()).content)).toEqual({
			...description,
			sections: [...description.sections, 'credentials'],
			hasSecrets: true,
			credentials: CREDENTIALS
		});
	});

	it('are signed, by a device that is not known here', async () => {
		for (const file of [await plain(), await encrypted()]) {
			expect(await fileOrigin(file.content)).toMatchObject({
				kind: 'unknown',
				createdAt: '2026-11-29T00:00:00.000Z'
			});
		}
	});

	it('restores with the credentials', async () => {
		const result = await restoreBackup((await encrypted()).content);

		expect(result.secrets).toBe('restored');
		expect(result.securityKeyKept).toBeUndefined();
		expect(result.missing).toEqual([]);
		expect(result.stores).toEqual({
			scx: { added: 2, changed: 0, deleted: 0 },
			workingSet: { added: 1, changed: 0, deleted: 0 }
		});
		expect(await storedShared()).toEqual(shared);
		expect(await stored(db.deviceSettings)).toMatchObject({
			'webdav-settings': webdav('sample-dav-password'),
			peerName: 'Sample phone',
			proxy: { url: 'https://proxy.example.com/api/proxy', key: 'sample-proxy-key' },
			's3-settings': { bucket: 'sample-bucket', secretAccessKey: 'sample-secret-key' },
			'speech.engine': 'mistral',
			'speech.language': 'de-DE',
			'speech.voice-mode': true,
			'speech.mistral.model': 'voxtral-mini-latest',
			'speech.mistral.api-key': 'sample-mistral-key',
			'prices.aware.api-key': 'sample-aware-key',
			'sync.stale-days': 14,
			'importer.scalable.tokens': { accessToken: 'sample-token' },
			'importer.enablebanking.credentials': { privateKeyPem: 'sample-pem' },
			'importer.enablebanking.sessions': [{ sessionId: 'sample-session' }],
			securityKey: PASSPHRASE
		});
		expect(await payees()).toEqual(['Sample Rent', 'Sample Gym']);
		expect(await db.peers.count()).toBe(1);
	});

	it('restores without the credentials', async () => {
		const result = await restoreBackup((await plain()).content);

		expect(result.secrets).toBe('none');
		expect(result.missing).toHaveLength(3);
		expect(await storedShared()).toEqual(shared);
		const device = await stored(db.deviceSettings);
		expect(device.proxy).toEqual({ url: 'https://proxy.example.com/api/proxy', key: '' });
		expect(device).not.toHaveProperty(['speech.mistral.api-key']);
		expect(device).not.toHaveProperty(['importer.scalable.tokens']);
		expect(device).not.toHaveProperty(['securityKey']);
		expect(device).toHaveProperty(['securityKeyHash']);
	});
});
