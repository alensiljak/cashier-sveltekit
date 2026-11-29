/*
    A folder channel's status and Sync now: they cover each kind of data it carries. The folder is
    in memory and readable, the stores are real, and the Beancount files are in memory.
*/
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
	/** The Beancount files of this device: path -> text. */
	local: new Map<string, string>()
}));
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/utils/opfsExport', () => ({
	collectExportableFiles: async () =>
		[...mocks.local].map(([path, text]) => ({
			path,
			handle: {
				getFile: async () => ({ arrayBuffer: async () => new TextEncoder().encode(text).buffer })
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

import { fetchCrdtSyncStatus, syncFolderNow } from '#lib/services/folder/crdtSync';
import { fetchFileSyncStatus } from '#lib/services/folder/fileCompare';
import { webDavFolder } from '#lib/services/folder/folders';
import { setHistoryFiles } from '#lib/services/history/history';
import { MemoryRemoteStore } from '#lib/sync/remoteStore';
import { getScxStore } from '#lib/storage/scxStoreRegistry';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { getXactStore } from '#lib/storage/xactStoreRegistry';
import type { WebDavClient } from '#lib/utils/webdav';
import { FakeWebDavServer } from '../helpers/fakeWebDav';

// No snapshots: their copies are tested in historyCopies.test.ts.
setHistoryFiles(new MemoryRemoteStore());

const server = new FakeWebDavServer();
const folder = async () => ({
	...(await webDavFolder(server as unknown as WebDavClient)),
	encryptNew: false
});

/** What the status says waits to be uploaded, per kind of data. */
async function toUpload() {
	const crdt = await fetchCrdtSyncStatus(await folder());
	const files = await fetchFileSyncStatus(await folder());
	return {
		settings: crdt.settings.upload,
		xacts: crdt.xacts.upload,
		scheduled: crdt.scheduled.upload,
		beancount: files.beancount.upload
	};
}

const nothing = { settings: false, xacts: false, scheduled: false, beancount: 0 };

describe('a folder channel', () => {
	it('shows and transfers each kind of data', async () => {
		await (await getSettingsStore()).put([{ key: 'currency', value: JSON.stringify('EUR') }]);
		await (
			await getXactStore()
		).append(`2025-01-01 * "Shop" "Food"
  Expenses:Groceries   10.00 EUR
  Assets:Bank:Checking
`);
		const scx = await getScxStore();
		await scx.initialize();
		await scx.save({ nextDate: '2025-02-01' } as never);
		mocks.local.set('main.bean', 'one');

		expect(await toUpload()).toEqual({
			settings: true,
			xacts: true,
			scheduled: true,
			beancount: 1
		});

		const run = await syncFolderNow(await folder());

		expect(run.lines.filter((l) => l.outcome === 'error')).toEqual([]);
		expect(run.lines.filter((l) => l.outcome === 'uploaded').map((l) => l.item)).toEqual([
			'settings',
			'xacts',
			'scheduled',
			'beancount'
		]);
		expect(await toUpload()).toEqual(nothing);
	});

	it('shows one kind of data that changed, and the others as in sync', async () => {
		mocks.local.set('main.bean', 'two');

		expect(await toUpload()).toEqual({ ...nothing, beancount: 1 });
	});

	it('asks before Sync now deletes a file, and does not bring it back', async () => {
		await syncFolderNow(await folder());
		mocks.local.delete('main.bean');

		const run = await syncFolderNow(await folder());

		expect(run.lines.filter((l) => l.item === 'beancount')).toEqual([
			expect.objectContaining({ outcome: 'pending-delete', deletes: 'storage' })
		]);
		expect(mocks.local.has('main.bean')).toBe(false);
		expect(server.files.has('data/files/main.bean')).toBe(true);
	});
});
