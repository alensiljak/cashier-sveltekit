/*
    The one list of devices: what each has in a channel's folder, and how that joins the Trusted
    Devices list. See src/lib/services/devices.ts.
*/
import { beforeEach, describe, expect, it } from 'vitest';
import db from '#lib/data/db';
import { TrustedPeer } from '#lib/data/model';
import {
	describeUse,
	folderUses,
	listDevices,
	type FolderListing,
	type FolderUse
} from '#lib/services/devices';
import type { Folder } from '#lib/services/folder/storage';
import { snapshotName } from '#lib/services/history/history';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';

const peer = (id: string, over: Partial<TrustedPeer> = {}): TrustedPeer =>
	Object.assign(new TrustedPeer(), { id, name: id, trustedAt: '2026-01-01T00:00:00Z' }, over);

const use = (over: Partial<FolderUse> = {}): FolderUse => ({
	stores: [],
	files: false,
	snapshots: 0,
	lastModified: null,
	...over
});

const listing = (
	channel: Folder['channel'],
	uses: Record<string, FolderUse>,
	info: FolderListing['info'] = new Map()
): FolderListing => ({ channel, uses: new Map(Object.entries(uses)), info });

const self = { id: 'me', previousId: 'me-old', fingerprint: 'AAAA-BBBB' };

beforeEach(async () => {
	await db.peers.clear();
});

describe('folderUses', () => {
	async function folderWith(keys: string[]) {
		const files = new MemoryRemoteStore();
		for (const key of keys) await files.put(key, new Uint8Array([1]));
		return { id: 'f', channel: 's3', label: 'the bucket', files } as unknown as Folder;
	}

	it('says what each device has there', async () => {
		const made = '2026-05-01T10:00:00.000Z';
		const uses = await folderUses(
			await folderWith([
				'crdt/xacts/a.1.upd',
				'crdt/xacts/a.2.upd',
				'crdt/settings/a.1.upd',
				'crdt/scx/b.ydoc',
				'manifests/a.json',
				`history/${snapshotName(made, 'c')}`
			])
		);

		expect([...uses.keys()].sort()).toEqual(['a', 'b', 'c']);
		expect(uses.get('a')).toMatchObject({
			stores: ['settings', 'xacts'],
			files: true,
			snapshots: 0
		});
		expect(uses.get('b')).toMatchObject({ stores: ['scx'], files: false });
		// A snapshot counts from when it was made.
		expect(uses.get('c')).toMatchObject({
			stores: [],
			snapshots: 1,
			lastModified: new Date(made)
		});
	});

	it('lists a device with only an acknowledgement as having no data', async () => {
		const uses = await folderUses(await folderWith(['crdt/xacts/a.ack']));
		expect(uses.get('a')?.stores).toEqual([]);
		expect(uses.get('a')?.lastModified).toBeInstanceOf(Date);
	});

	it('leaves out what belongs to no device', async () => {
		const uses = await folderUses(
			await folderWith([
				'crdt/xacts/snap-abc.ydoc',
				'devices/a.json',
				'revocations/b.json',
				'data/files/main.bean',
				'history/notes.txt'
			])
		);
		expect(uses.size).toBe(0);
	});

	it('moves last seen of a trusted device forward', async () => {
		await db.peers.put(peer('a'));
		await folderUses(await folderWith(['crdt/xacts/a.1.upd']));
		expect((await db.peers.get('a'))?.lastSeen).toBeTruthy();
	});
});

describe('listDevices', () => {
	it('lists this device and the trusted ones without any folder', () => {
		const list = listDevices(self, [peer('b'), peer('a')], []);
		expect(list.map((d) => [d.id, d.self, !!d.peer])).toEqual([
			['me', true, false],
			['a', false, true],
			['b', false, true]
		]);
	});

	it('has one entry for a device in several channels', () => {
		const older = new Date('2026-02-01T00:00:00Z');
		const newer = new Date('2026-03-01T00:00:00Z');
		const list = listDevices(
			self,
			[peer('a', { lastSeen: '2026-01-15T00:00:00Z' })],
			[
				listing('s3', { a: use({ stores: ['xacts'], lastModified: newer }) }),
				listing('webdav', { a: use({ files: true, lastModified: older }) })
			]
		);
		expect(list).toHaveLength(2);
		expect(list[1].places.map((p) => p.channel)).toEqual(['s3', 'webdav']);
		expect(list[1].lastActivity).toEqual(newer);
	});

	it('keeps the last time seen when it is newer than what the folders hold', () => {
		const list = listDevices(
			self,
			[peer('a', { lastSeen: '2026-06-01T00:00:00Z' })],
			[listing('s3', { a: use({ lastModified: new Date('2026-02-01T00:00:00Z') }) })]
		);
		expect(list[1].lastActivity).toEqual(new Date('2026-06-01T00:00:00Z'));
	});

	it('joins what was uploaded under a legacy ID, this device included', () => {
		const list = listDevices(
			self,
			[peer('a', { legacyIds: ['a-old'] })],
			[
				listing('webdav', {
					a: use({ stores: ['xacts'] }),
					'a-old': use({ stores: ['scx'] }),
					'me-old': use({ stores: ['settings'] })
				})
			]
		);
		expect(list.map((d) => d.id)).toEqual(['me', 'a']);
		expect(list[0].places[0]).toMatchObject({ ids: ['me-old'], use: { stores: ['settings'] } });
		expect(list[1].places[0]).toMatchObject({
			ids: ['a', 'a-old'],
			use: { stores: ['xacts', 'scx'] }
		});
	});

	it('lists a device that is not trusted with what it announces', () => {
		const info = new Map([['x', { announcedName: 'Phone', fingerprint: 'CCCC-DDDD' }]]);
		const list = listDevices(
			self,
			[],
			[listing('s3', { x: use() }), listing('webdav', { x: use() }, info)]
		);
		expect(list[1]).toMatchObject({
			id: 'x',
			self: false,
			fingerprint: 'CCCC-DDDD',
			info: { announcedName: 'Phone' }
		});
		expect(list[1].peer).toBeUndefined();
	});

	it('tells devices with the same name apart by ID', () => {
		const info = new Map([
			['x', { announcedName: 'Phone' }],
			['y', { announcedName: 'Phone' }]
		]);
		const list = listDevices(self, [], [listing('s3', { x: use(), y: use() }, info)]);
		expect(list.map((d) => d.id)).toEqual(['me', 'x', 'y']);
	});
});

describe('describeUse', () => {
	it('names the data', () => {
		expect(describeUse(use({ stores: ['settings', 'scx'], files: true, snapshots: 2 }))).toBe(
			'shared settings, scheduled transactions, Beancount files, 2 history snapshots'
		);
		expect(describeUse(use())).toBe('no data of its own now');
	});
});
