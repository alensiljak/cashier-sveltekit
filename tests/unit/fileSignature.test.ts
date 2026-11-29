/*
    Signatures of saved files and snapshots (doc/backup.md#signed-files): what the app can tell
    about where a file comes from, and what it refuses. The device has a real key, and an ID that
    is derived from it.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({ id: 'legacy-id' }));

vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/sync/ydocDevices', async (orig) => ({
	...(await orig<typeof import('#lib/sync/ydocDevices')>()),
	getDeviceId: vi.fn(async () => device.id)
}));

import db from '#lib/data/db';
import { TrustedPeer } from '#lib/data/model';
import {
	createBackup,
	decodeBackup,
	encodeBackup,
	fileOrigin,
	needsWarning,
	previewRestore,
	previewRestoredPeers,
	restoreBackup,
	WrongSignatureError
} from '#lib/services/backup';
import { encodeSnapshot } from '#lib/services/backup/write';
import { CrdtScxStore } from '#lib/storage/crdtScxStore';
import { CrdtSettingsStore } from '#lib/storage/crdtSettingsStore';
import { CrdtXactStore } from '#lib/storage/crdtXactStore';
import { setScxStore } from '#lib/storage/scxStoreRegistry';
import { setSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { setXactStore } from '#lib/storage/xactStoreRegistry';
import { deviceIdFromPublicKey, getDeviceKey, resetDeviceKeyCache } from '#lib/sync/deviceKey';

let counter = 0;
let scxStore: CrdtScxStore;
let ownId: string;
let ownKey: string;

const scx = {
	nextDate: '2026-01-01',
	period: 'months',
	count: 1,
	endDate: null,
	transaction: { date: '2026-01-01', payee: 'Rent', postings: [], meta: {} }
};

beforeEach(async () => {
	counter++;
	await Promise.all([db.deviceSettings, db.deviceKeys, db.peers].map((table) => table.clear()));
	resetDeviceKeyCache();
	ownKey = (await getDeviceKey()).publicKey;
	ownId = await deviceIdFromPublicKey(ownKey);
	device.id = ownId;
	scxStore = new CrdtScxStore(`signature-scx-${counter}`);
	setScxStore(scxStore);
	setXactStore(new CrdtXactStore(`signature-xacts-${counter}`, async () => device.id));
	setSettingsStore(new CrdtSettingsStore(`signature-settings-${counter}`));
	await scxStore.addMany([scx]);
});

const backup = () => createBackup({ sections: ['scx'] });

/** Looks at a file as another device does, which has no connection to the one that made it. */
const asAnotherDevice = () => {
	device.id = 'another-device';
};

const trust = (extra: Partial<TrustedPeer> = {}) =>
	db.peers.put({
		id: ownId,
		name: 'Laptop',
		trustedAt: '2026-01-01T00:00:00.000Z',
		publicKey: ownKey,
		...extra
	} as TrustedPeer);

describe('a signed file', () => {
	it('says who signed it and when, and stays plain JSON', async () => {
		const content = await backup();
		const file = JSON.parse(content);

		expect(file.signature.publicKey).toBe(ownKey);
		expect(await fileOrigin(content)).toMatchObject({
			kind: 'own',
			deviceId: ownId,
			createdAt: file.createdAt
		});
	});

	it('is signed in each of its forms, snapshots too', async () => {
		const saved = await encodeBackup({
			sections: ['scx'],
			encryption: { lock: 'passphrase', passphrase: 'a long passphrase' }
		});
		const opened = await decodeBackup(saved.bytes, 'a long passphrase');
		expect((await fileOrigin(opened.content)).kind).toBe('own');

		const counts = { settings: 0, workingSet: 0, scx: 1 };
		const createdAt = '2026-01-02T00:00:00.000Z';
		const snapshot = await encodeSnapshot(
			{ createdAt, device: ownId, reason: 'manual', counts },
			{ scx: await scxStore.exportState() }
		);
		expect(await fileOrigin((await decodeBackup(snapshot)).content)).toMatchObject({
			kind: 'own',
			createdAt
		});
	});

	it('of a trusted device is restored without a warning', async () => {
		const content = await backup();
		asAnotherDevice();
		await trust();

		const origin = await fileOrigin(content);
		expect(origin).toMatchObject({ kind: 'trusted', name: 'Laptop' });
		expect(needsWarning(origin)).toBe(false);
	});

	it('of an unknown device needs a warning, and can then be restored', async () => {
		const content = await backup();
		asAnotherDevice();

		const origin = await fileOrigin(content);
		expect(origin).toMatchObject({ kind: 'unknown', deviceId: ownId });
		expect(needsWarning(origin)).toBe(true);
		await expect(restoreBackup(content)).resolves.toMatchObject({ restored: ['scx'] });
	});

	it('of a read-only device needs a warning', async () => {
		const content = await backup();
		asAnotherDevice();
		await trust({ readOnly: true });

		const origin = await fileOrigin(content);
		expect(origin.kind).toBe('read-only');
		expect(needsWarning(origin)).toBe(true);
	});

	it('is not vouched for by a trusted record without the key', async () => {
		const content = await backup();
		asAnotherDevice();
		await trust({ publicKey: undefined });

		expect((await fileOrigin(content)).kind).toBe('unknown');
	});

	it('is not vouched for by the trusted devices it holds', async () => {
		await trust();
		const content = await createBackup({ sections: ['device'] });
		await db.peers.clear();
		asAnotherDevice();

		expect((await fileOrigin(content)).kind).toBe('unknown');
	});
});

describe('a file without a signature', () => {
	it('needs a warning, and can then be restored', async () => {
		device.id = 'legacy-id';
		const content = await backup();

		expect(JSON.parse(content).signature).toBeUndefined();
		const origin = await fileOrigin(content);
		expect(origin).toEqual({ kind: 'unsigned' });
		expect(needsWarning(origin)).toBe(true);
		await expect(restoreBackup(content)).resolves.toMatchObject({ restored: ['scx'] });
	});
});

describe('a wrong signature', () => {
	async function refused(content: string) {
		await scxStore.clear();
		await expect(fileOrigin(content)).rejects.toThrow(WrongSignatureError);
		await expect(previewRestore(content)).rejects.toThrow(WrongSignatureError);
		await expect(previewRestoredPeers(content)).rejects.toThrow(WrongSignatureError);
		await expect(restoreBackup(content)).rejects.toThrow(WrongSignatureError);
		expect(await scxStore.count()).toBe(0);
	}

	it('is refused when the content was changed', async () => {
		const content = await backup();
		await refused(content.replace('"version":3', '"version":3,"withheld":[]'));
	});

	it('is refused when the signature was replaced by another key’s', async () => {
		const content = await backup();
		const signature = JSON.parse(content).signature;
		await db.deviceKeys.clear();
		resetDeviceKeyCache();
		const other = (await getDeviceKey()).publicKey;
		await refused(content.replace(signature.publicKey, other));
	});

	it('is refused when the file was written anew in another layout', async () => {
		const content = await backup();
		await refused(JSON.stringify(JSON.parse(content), null, 2));
		await refused(JSON.stringify({ signature: 'x', ...JSON.parse(content) }));
		await refused(content.replace(/\}$/, ',"extra":1}'));
	});

	it('is refused for a snapshot that names another device than its signer', async () => {
		const snapshot = await encodeSnapshot(
			{
				createdAt: '2026-01-02T00:00:00.000Z',
				device: 'another-device',
				reason: 'manual',
				counts: { settings: 0, workingSet: 0, scx: 1 }
			},
			{ scx: await scxStore.exportState() }
		);
		await refused((await decodeBackup(snapshot)).content);
	});

	it('does not mind a newline at the end', async () => {
		expect((await fileOrigin(`${await backup()}\n`)).kind).toBe('own');
	});
});
