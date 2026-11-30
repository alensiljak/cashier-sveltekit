/**
 * The CRDT stores (shared settings, transactions, scheduled transactions) in a channel's folder:
 * delta sync, status, dry-run previews and diagnostics. Merged on download, so they never
 * conflict. See sync/deltaSync.ts. The same for S3 and WebDAV.
 */
import * as Y from 'yjs';
import db from '#lib/data/db';
import { getReadyScxStore } from '#lib/services/scxService';
import { SignedOutError } from '#lib/services/signOut';
import { getDeviceId, type DocKind } from '#lib/sync/ydocDevices';
import {
	DeltaSync,
	type DeltaGap,
	type Hold,
	deltaKey,
	deviceDeltaPrefix,
	deviceOfKey,
	heldMessage,
	isDocKind,
	kindPrefix,
	vectorOf
} from '#lib/sync/deltaSync';
import {
	afterSync,
	getDeltaSync,
	loadIgnoreReasons,
	localDeltaSync
} from '#lib/sync/deltaSyncRegistry';
import { getXactStore } from '#lib/storage/xactStoreRegistry';
import { getScxStore } from '#lib/storage/scxStoreRegistry';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import type { StoredSetting } from '#lib/services/backup/model';
import { hasRetiredOps, readUpdateMeta, type RecordChange } from '#lib/storage/crdtDocStore';
import type { XactRecord } from '#lib/storage/crdtXactRecord';
import type { ScxRecord } from '#lib/storage/crdtScxRecord';
import { announceDevice } from '#lib/sync/deviceRecords';
import { syncBucketRevocations } from '#lib/sync/revocations';
import { peerOf } from '#lib/sync/identityMigration';
import type { RemoteStore } from '#lib/sync/remoteStore';
import { openSignedFolder } from './folders';
import type { Folder } from './storage';
import { syncFiles } from './files';
import {
	errorText,
	openSession,
	recordLastSync,
	type FileSession,
	type SyncItem,
	type SyncLine
} from './fileSession';
import type { SyncDirection } from './syncPlan';

/** The CRDT stores, as the channel pages name them, in the order they are synced and shown. */
export const CRDT_ITEMS = ['settings', 'xacts', 'scheduled'] as const;
export type CrdtItem = (typeof CRDT_ITEMS)[number];
export const isCrdtItem = (item: unknown): item is CrdtItem =>
	(CRDT_ITEMS as readonly unknown[]).includes(item);

export const kindOf = (item: CrdtItem): DocKind => (item === 'scheduled' ? 'scx' : item);

/**
 * The device that wrote a CRDT object (`crdt/<kind>/<deviceId>.<seq>.upd`, or the legacy
 * `crdt/<kind>/<deviceId>.ydoc`), or null for a snapshot and anything else.
 */
export const deviceIdOfKey = (objectKey: string): string | null => {
	const kind = /^crdt\/([^/]+)\//.exec(objectKey)?.[1];
	return isDocKind(kind) ? deviceOfKey(kind, objectKey) : null;
};

export const storeOfKind = (kind: DocKind) =>
	kind === 'settings' ? getSettingsStore() : kind === 'xacts' ? getXactStore() : getScxStore();

const storeOf = (item: CrdtItem) => storeOfKind(kindOf(item));

export interface CrdtSession {
	folder: Folder;
	deviceId: string;
}

export async function crdtSession(folder: Folder): Promise<CrdtSession> {
	return { folder, deviceId: await getDeviceId() };
}

/**
 * The delta sync of a store for this folder, attached to the store's changes so that what is
 * edited meanwhile is captured for upload.
 */
export async function deltaSyncFor(s: CrdtSession, item: CrdtItem): Promise<DeltaSync> {
	// Encrypted as the folder's marker says; throws StorageError when the user has to decide first.
	const { remote } = await openSignedFolder(s.folder);
	await announceDevice(s.folder.id, remote);
	await syncBucketRevocations(s.folder.id, remote, s.deviceId);
	return getDeltaSync({
		kind: kindOf(item),
		deviceId: s.deviceId,
		store: await storeOf(item),
		remote,
		remoteId: s.folder.id
	});
}

/**
 * A delta sync of a store for looking at what the folder holds: unlike `deltaSyncFor`, it writes
 * nothing to the folder and applies no removal. `remote` is the folder opened passively.
 */
export async function lookingDeltaSync(
	s: CrdtSession,
	item: CrdtItem,
	remote: RemoteStore
): Promise<DeltaSync> {
	return getDeltaSync({
		kind: kindOf(item),
		deviceId: s.deviceId,
		store: await storeOf(item),
		remote,
		remoteId: s.folder.id
	});
}

/**
 * A background action must not create the scheduled-transactions store: until it is set up here,
 * there is nothing of it to upload.
 */
const notSetUp = async (item: CrdtItem) =>
	item === 'scheduled' && !(await (await storeOf(item)).isInitialized());

export async function syncCrdt(
	s: CrdtSession,
	direction: SyncDirection,
	item: CrdtItem
): Promise<SyncLine[]> {
	const kind = kindOf(item);
	const prefix = kindPrefix(kind);
	const lines: SyncLine[] = [];

	try {
		if (direction === 'upload') {
			if (await notSetUp(item)) {
				return [{ item, path: prefix, outcome: 'skipped', message: 'Not set up on this device' }];
			}
			const sync = await deltaSyncFor(s, item);
			const { seq, held } = await sync.upload();
			if (held) return [heldLine(item, held)];
			await afterSync(sync, { compact: true });
			return [
				seq === null
					? { item, path: prefix, outcome: 'unchanged' }
					: { item, path: deltaKey(kind, s.deviceId, seq), outcome: 'uploaded' }
			];
		}

		const sync = await deltaSyncFor(s, item);
		const r = await sync.download();
		if (r.held) return [heldLine(item, r.held)];
		await afterSync(sync, { compact: false });
		if (r.declined) {
			return [
				{
					item,
					path: prefix,
					outcome: 'skipped',
					message:
						'Another device reset the store; not applied, as you chose to wait. You will be asked again at the next sync.'
				}
			];
		}
		if (!r.foreign) {
			return [
				{ item, path: prefix, outcome: 'skipped', message: 'No other device has uploaded yet' }
			];
		}
		for (const { deviceId, reason } of r.skipped) {
			lines.push({
				item,
				path: deviceDeltaPrefix(kind, deviceId),
				outcome: 'skipped',
				message: reason
			});
		}
		for (const g of r.gaps) {
			lines.push({
				item,
				path: deltaKey(kind, g.deviceId, g.expected),
				outcome: 'skipped',
				message: `Missing from ${s.folder.label}; the rest is merged. See the Sync page`
			});
		}
		for (const deviceId of r.waiting) {
			lines.push({
				item,
				path: deviceDeltaPrefix(kind, deviceId),
				outcome: 'error',
				message: 'Some changes cannot be applied yet, as earlier ones are missing'
			});
		}
		for (const e of r.errors) {
			lines.push({ item, path: e.key, outcome: 'error', message: e.message });
		}
		for (const bad of r.invalid.slice(0, 5)) {
			lines.push({
				item,
				path: `${prefix}${bad.id}`,
				outcome: 'error',
				message: `A record that came in is not valid (${bad.reason}); check it in the journal`
			});
		}
		// The storage already holds what it returned: it is not uploaded again as our own.
		const applied = r.snapshot || r.deltas > 0 || r.legacy > 0;
		if (applied || !lines.length) {
			lines.push({
				item,
				path: prefix,
				outcome: r.changes ? 'downloaded' : 'unchanged',
				message: r.changes ? `${r.changes} changes merged` : undefined
			});
		}
	} catch (e) {
		const signedOut = e instanceof SignedOutError || undefined;
		lines.push({ item, path: prefix, outcome: 'error', message: errorText(e), signedOut });
	}
	return lines;
}

const isSignedOut = (lines: SyncLine[]) => lines.some((l) => l.signedOut);

/** The line for a store that is not synced with the folder for now. */
const heldLine = (item: CrdtItem, held: Hold): SyncLine => ({
	item,
	path: kindPrefix(kindOf(item)),
	outcome: 'skipped',
	message: heldMessage(held.reason),
	held: true
});

/**
 * Uploads this device's changes in the given CRDT stores. Never conflicts: each device writes its
 * own files. Resolves to the lines of what was not uploaded, failed or held (empty on success).
 */
export async function uploadStores(
	folder: Folder,
	kinds: DocKind[] = ['settings', 'xacts', 'scx']
): Promise<SyncLine[]> {
	const session = await crdtSession(folder);
	const lines: SyncLine[] = [];
	for (const item of CRDT_ITEMS) {
		if (kinds.includes(kindOf(item))) lines.push(...(await syncCrdt(session, 'upload', item)));
		if (isSignedOut(lines)) break;
	}
	return lines.filter((l) => l.outcome === 'error' || l.held);
}

export interface CrdtSyncStatus {
	upload: boolean;
	download: boolean;
	/** Numbers missing from the storage, to tell the user about (see `DownloadResult.gaps`). */
	gaps: DeltaGap[];
	/** Why it is not synced with the storage for now (see `Hold` in sync/deltaSync.ts). */
	held?: Hold['reason'];
}

/**
 * Compares a CRDT store with the folder by record changes: `upload` = this device has changes
 * the storage lacks; `download` = a trusted device (or a snapshot) has changes that a merge would
 * make here. What changes no record is applied on the spot (see `DeltaSync.review`), so this
 * can write bookkeeping state, never data.
 */
async function crdtStatus(s: CrdtSession, item: CrdtItem): Promise<CrdtSyncStatus> {
	if (await notSetUp(item)) {
		// Nothing to compare with, but what the storage holds is still to be brought here.
		const { remote } = await openSignedFolder(s.folder);
		const objects = await remote.list(kindPrefix(kindOf(item)));
		return { upload: false, download: objects.some((o) => !o.key.endsWith('.ack')), gaps: [] };
	}
	const { upload, download, gaps, held } = await (await deltaSyncFor(s, item)).review();
	return { upload, download, gaps, held: held?.reason };
}

/** Compares the CRDT stores with the folder, per item. It reads the new objects. */
export async function fetchCrdtSyncStatus(
	folder: Folder
): Promise<Record<CrdtItem, CrdtSyncStatus>> {
	const s = await crdtSession(folder);
	return {
		settings: await crdtStatus(s, 'settings'),
		xacts: await crdtStatus(s, 'xacts'),
		scheduled: await crdtStatus(s, 'scheduled')
	};
}

/**
 * Merges the other devices' changes into the CRDT stores, then uploads this device's. What is held
 * for the download is held for the upload too: it is reported once.
 */
export async function syncStores(
	folder: Folder,
	onLine?: (line: SyncLine) => void
): Promise<SyncLine[]> {
	const s = await crdtSession(folder);
	const lines: SyncLine[] = [];
	const held = new Set<CrdtItem>();
	for (const direction of ['download', 'upload'] as const) {
		for (const item of CRDT_ITEMS) {
			if (held.has(item)) continue;
			for (const line of await syncCrdt(s, direction, item)) {
				if (line.held) held.add(item);
				lines.push(line);
				onLine?.(line);
			}
			if (isSignedOut(lines)) return lines;
		}
	}
	return lines;
}

const failed = (lines: SyncLine[]) => lines.some((l) => l.outcome === 'error' || l.held);

export interface FolderSyncRun {
	lines: SyncLine[];
	/** For settling the conflicts and deletions; null when the files could not be read. */
	session: FileSession | null;
}

/**
 * Sync now: everything the channel carries. Transfers what changed on one side, and leaves the
 * conflicts and deletions of Beancount files to the user. This device's waiting history
 * snapshots are uploaded too.
 */
export async function syncFolderNow(
	folder: Folder,
	onLine?: (line: SyncLine) => void
): Promise<FolderSyncRun> {
	// Asked for by the user, so what the storage holds has a place to go.
	await getReadyScxStore();
	// What is left of a removed device goes first. Imported on demand, as it uses this module.
	const { cleanUpRemovals } = await import('#lib/services/removal');
	await cleanUpRemovals(folder);
	const lines = await syncStores(folder, onLine);
	if (isSignedOut(lines)) return { lines, session: null };
	// After the stores, so that a safety snapshot made for what they brought in goes too. Imported
	// on demand: the history's copies use this module's neighbours.
	const { copySnapshots } = await import('#lib/services/history/copies');
	lines.push(...(await copySnapshots(folder, onLine)));
	let session: FileSession | null = null;
	try {
		session = await openSession(folder);
		lines.push(...(await syncFiles(session, 'both', onLine)));
	} catch (e) {
		const line: SyncLine = {
			item: 'beancount',
			path: 'files/',
			outcome: 'error',
			message: errorText(e)
		};
		lines.push(line);
		onLine?.(line);
	}
	if (folder.channel === 's3' && !failed(lines)) await recordLastSync();
	return { lines, session };
}

/**
 * Uploads or downloads the selected items: the CRDT stores and the Beancount files. Files that
 * changed on both sides are left alone and returned as `conflict` lines.
 */
export async function runSync(
	folder: Folder,
	session: FileSession,
	direction: SyncDirection,
	items: SyncItem[],
	/** Called with each line as soon as it is known, so callers can show progress live. */
	onLine?: (line: SyncLine) => void
): Promise<SyncLine[]> {
	// Downloading them sets them up here.
	if (direction === 'download' && items.includes('scheduled')) await getReadyScxStore();
	const lines: SyncLine[] = [];
	for (const item of items) {
		if (!isCrdtItem(item)) continue;
		for (const line of await syncCrdt(await crdtSession(folder), direction, item)) {
			lines.push(line);
			onLine?.(line);
		}
		if (isSignedOut(lines)) return lines;
	}
	if (items.includes('beancount')) {
		lines.push(...(await syncFiles(session, direction, onLine)));
	}
	if (folder.channel === 's3' && !failed(lines)) await recordLastSync();
	return lines;
}

export type CrdtRecord = XactRecord | ScxRecord | StoredSetting;

export interface CrdtDownloadPreview {
	deviceId: string | null;
	/** Name from the Trusted Devices list. */
	name?: string;
	key: string;
	/** What merging this device's file would change here, on top of the devices listed before it. */
	changes: RecordChange<CrdtRecord>[];
	/** Why the file would not be merged: the device is not trusted, or is read-only. */
	ignored?: string;
}

export interface CrdtChangePreview {
	/** Records a download would add, change or delete on this device. */
	download: CrdtDownloadPreview[];
	/** Records an upload would add, change or delete for the other devices' merged view. */
	upload: RecordChange<CrdtRecord>[];
}

/**
 * Dry run of a CRDT store sync, down to the single records, so the user can see what a merge
 * would do before accepting either direction. Reads the storage, writes nothing anywhere.
 */
export async function previewCrdtChanges(
	folder: Folder,
	item: CrdtItem
): Promise<CrdtChangePreview> {
	const s = await crdtSession(folder);
	const store = await storeOf(item);
	if (await notSetUp(item)) return { download: [], upload: [] };

	const sync = await deltaSyncFor(s, item);
	const [ignoreReason, peers] = await Promise.all([loadIgnoreReasons(), db.peers.toArray()]);
	const files: CrdtDownloadPreview[] = [];

	// Devices whose data is not merged here: one line each.
	const ignoredSeen = new Set<string>();
	for (const o of await sync.objects()) {
		const reason = o.deviceId && o.deviceId !== s.deviceId ? ignoreReason(o.deviceId) : null;
		if (reason && !ignoredSeen.has(o.deviceId!)) {
			ignoredSeen.add(o.deviceId!);
			files.push({ deviceId: o.deviceId, key: o.key, changes: [], ignored: reason });
		}
	}

	// What a download would apply, one object after the other.
	const unapplied = await sync.read({ unappliedOnly: true });
	const results = await store.previewImport(unapplied.map((u) => u.update));
	unapplied.forEach(({ object }, i) =>
		files.push({
			deviceId: object.deviceId,
			name: peerOf(peers, object.deviceId)?.name,
			key: object.key,
			changes: results[i]
		})
	);

	// What an upload would change in the view the other devices build from the storage.
	const stored = await sync.read({ unappliedOnly: false });
	return {
		download: files,
		upload: await store.previewExportOnto(stored.map((b) => b.update))
	};
}

/**
 * The folder's current data for `item`, merged from every delta it holds. Nothing is written
 * locally or remembered: for opening remote storage as a source (`services/source.ts`).
 */
export async function remoteState(folder: Folder, item: CrdtItem): Promise<Uint8Array> {
	const s = await crdtSession(folder);
	const sync = await deltaSyncFor(s, item);
	const stored = await sync.read({ unappliedOnly: false });
	const doc = new Y.Doc();
	try {
		for (const { update } of stored) Y.applyUpdate(doc, update);
		return Y.encodeStateAsUpdate(doc);
	} finally {
		doc.destroy();
	}
}

/** What waits to be uploaded to one remote, for the stores set up here. Needs no connection. */
export async function waitingFor(remoteId: string) {
	const deviceId = await getDeviceId();
	const result = [];
	for (const item of CRDT_ITEMS) {
		if (await notSetUp(item)) continue;
		const kind = kindOf(item);
		const sync = await localDeltaSync({
			kind,
			deviceId,
			store: await storeOf(item),
			remoteId
		});
		const waiting = await sync.waiting();
		if (waiting.waiting) {
			result.push({ kind, ...waiting, changes: waiting.changes as UnsentRecord[] });
		}
	}
	return result;
}

type UnsentRecord = { id: string; action: 'add' | 'update' | 'delete'; record?: CrdtRecord };

export type WaitingStore = Awaited<ReturnType<typeof waitingFor>>[number];

export interface CrdtDiagnosticFile {
	key: string;
	own: boolean;
	name?: string;
	ignored?: string;
	/** Clients whose clock in this file is ahead of this device's: what makes the check say "download". */
	ahead: { client: number; theirs: number; ours: number }[];
	/** The file holds operations from before this device's last reset, which a merge skips. */
	retiredOps: boolean;
	/** The structs that make it `retiredOps`: this device's retired clock for the client is above theirs. */
	retiredHits: { client: number; clock: number; limit: number; kind: string }[];
	resetId: string;
	/** Clients with operations in this file, and how many of those structs a merge would apply. */
	structCount: number;
}

export interface CrdtDiagnostics {
	localResetId: string;
	localClients: number;
	files: CrdtDiagnosticFile[];
	/** Clients whose local clock is ahead of everything in the storage: what makes the check say "upload". */
	uploadAhead: { client: number; ours: number; bucket: number }[];
}

/** Explains the "download" / "upload" verdict of the state-vector check, file by file. */
export async function diagnoseCrdt(folder: Folder, item: CrdtItem): Promise<CrdtDiagnostics> {
	const s = await crdtSession(folder);
	const store = await storeOf(item);
	const sync = await deltaSyncFor(s, item);
	const local = await store.exportState();
	const ours = vectorOf(local);
	const localMeta = readUpdateMeta(local);

	const [ignoreReason, peers] = await Promise.all([loadIgnoreReasons(), db.peers.toArray()]);
	const files: CrdtDiagnosticFile[] = [];
	const bucket = new Map<number, number>();
	for (const { object, update } of await sync.read({
		unappliedOnly: false,
		includeIgnored: true
	})) {
		const own = object.deviceId === s.deviceId;
		const ignored = !own && object.deviceId ? ignoreReason(object.deviceId) : null;
		const theirs = vectorOf(update);
		if (!ignored) {
			for (const [client, clock] of theirs) {
				bucket.set(client, Math.max(bucket.get(client) ?? 0, clock));
			}
		}
		files.push({
			key: object.key,
			own,
			name: peerOf(peers, object.deviceId)?.name,
			ignored: ignored ?? undefined,
			ahead: [...theirs]
				.filter(([client, clock]) => clock > (ours.get(client) ?? 0))
				.map(([client, clock]) => ({ client, theirs: clock, ours: ours.get(client) ?? 0 })),
			retiredOps: hasRetiredOps(update, localMeta.retired),
			retiredHits: Y.decodeUpdate(update)
				.structs.flatMap((st) => {
					const limit = localMeta.retired[st.id.client];
					return limit !== undefined && st.id.clock < limit
						? [{ client: st.id.client, clock: st.id.clock, limit, kind: st.constructor.name }]
						: [];
				})
				.slice(0, 20),
			resetId: readUpdateMeta(update).resetId,
			structCount: Y.decodeUpdate(update).structs.length
		});
	}

	return {
		localResetId: localMeta.resetId,
		localClients: ours.size,
		files,
		uploadAhead: [...ours]
			.filter(([client, clock]) => clock > (bucket.get(client) ?? 0))
			.map(([client, clock]) => ({ client, ours: clock, bucket: bucket.get(client) ?? 0 }))
	};
}
