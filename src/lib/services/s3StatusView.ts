/**
 * What the S3 and WebDAV sync pages show for each item, derived from the comparison with the storage:
 * which actions are possible, the badge, the description. Pure, so it can be tested without
 * a bucket. The comparison itself comes from folder/fileCompare.ts and folder/crdtSync.ts.
 */
import { heldMessage } from '#lib/sync/deltaSync';
import type { CrdtItem, CrdtSyncStatus } from './folder/crdtSync';
import type { FileSyncOverview } from './folder/fileCompare';
import type { RemoteItemStatus, RemoteOverview } from './folder/overview';
import type { SyncLine } from './folder/fileSession';

/** The result of comparing this device with the bucket; null while unknown (or the bucket cannot be opened). */
export interface CompareStatus {
	fileStatus: FileSyncOverview | null;
	crdtStatus: Record<CrdtItem, CrdtSyncStatus> | null;
}

export type ItemKey = keyof RemoteOverview;

const isFileItem = (key: ItemKey): key is 'beancount' => key === 'beancount';

/** True when the bucket holds newer data for this item that an upload could overwrite. */
export function hasNewerRemote(status: CompareStatus, key: ItemKey): boolean {
	if (isFileItem(key)) {
		const s = status.fileStatus?.[key];
		return !!s && (s.download > 0 || s.conflict > 0);
	}
	// CRDT stores merge on download and each device uploads only its own file: nothing to overwrite.
	return false;
}

/** What the row's buttons may do, from the comparison with the bucket. All false while unknown. */
export function actionsFor(
	status: CompareStatus,
	key: ItemKey
): { up: boolean; down: boolean; conflict: boolean } {
	if (isFileItem(key)) {
		const s = status.fileStatus?.[key];
		return { up: !!s?.upload, down: !!s?.download, conflict: !!s?.conflict };
	}
	const s = status.crdtStatus?.[key];
	return { up: !!s?.upload, down: !!s?.download, conflict: false };
}

/** Why a CRDT row is not synced for now, to show under it; undefined when it is. */
export function heldNoteFor(status: CompareStatus, key: ItemKey): string | undefined {
	const held = isFileItem(key) ? undefined : status.crdtStatus?.[key]?.held;
	return held && heldMessage(held);
}

/** Devices whose next delta is missing from the bucket, for the CRDT rows. */
export function gapsFor(status: CompareStatus, key: ItemKey): CrdtSyncStatus['gaps'] {
	return isFileItem(key) ? [] : (status.crdtStatus?.[key]?.gaps ?? []);
}

export type BadgeKind = 'up' | 'down' | 'conflict' | 'ok';
export type Badge = { text: string; cls: string; kinds: BadgeKind[]; count?: string };

/** What a sync of this item would do, or null when it is unknown. */
export function badgeFor(status: CompareStatus, key: ItemKey): Badge | null {
	if (isFileItem(key)) {
		const s = status.fileStatus?.[key];
		if (!s) return null;
		const n = (count: number) => (key === 'beancount' ? ' (' + count + ')' : '');
		if (s.conflict) {
			return {
				text: 'Conflict' + n(s.conflict),
				cls: 'badge-error',
				kinds: ['conflict'],
				count: n(s.conflict)
			};
		}
		if (s.upload && s.download) {
			return {
				text: 'Upload' + n(s.upload) + ' / Download' + n(s.download),
				cls: 'badge-warning',
				kinds: ['up', 'down']
			};
		}
		if (s.upload) {
			return {
				text: 'Upload needed' + n(s.upload),
				cls: 'badge-warning',
				kinds: ['up'],
				count: n(s.upload)
			};
		}
		if (s.download) {
			return {
				text: 'Download available' + n(s.download),
				cls: 'badge-warning',
				kinds: ['down'],
				count: n(s.download)
			};
		}
		return { text: 'In sync', cls: 'badge-success', kinds: ['ok'] };
	}
	// CRDT stores: compared by their Yjs state, so each item is judged on its own.
	const s = status.crdtStatus?.[key];
	if (!s) return null;
	if (s.held) {
		const text = s.held === 'choice' ? 'Waiting for your choice' : 'Trust a device first';
		return { text, cls: 'badge-warning', kinds: ['conflict'] };
	}
	if (s.upload && s.download)
		return { text: 'Upload / Download', cls: 'badge-warning', kinds: ['up', 'down'] };
	if (s.upload) return { text: 'Upload needed', cls: 'badge-warning', kinds: ['up'] };
	if (s.download) return { text: 'Download available', cls: 'badge-warning', kinds: ['down'] };
	return { text: 'In sync', cls: 'badge-success', kinds: ['ok'] };
}

/** One line on what the storage holds for the item; `where` is "bucket" or "folder". */
export function describeItem(item: RemoteItemStatus, key: ItemKey, where = 'bucket'): string {
	if (!item.count) return `Nothing in the ${where}`;
	const parts = [item.lastModified ? item.lastModified.toLocaleString() : 'unknown time'];
	if (key === 'beancount') parts.push(`${item.count} ${item.count === 1 ? 'file' : 'files'}`);
	if (item.otherDeviceModified) {
		parts.push(`other devices: ${item.otherDeviceModified.toLocaleString()}`);
	}
	return parts.join(' · ');
}

/** Downloaded data reaches the ledger through the working set and the OPFS files. */
export function touchesLedger(done: SyncLine[]): boolean {
	return done.some(
		(l) =>
			(l.outcome === 'downloaded' && (l.item === 'xacts' || l.item === 'beancount')) ||
			(l.outcome === 'deleted' && l.item === 'beancount')
	);
}

/** True when a run ended with nothing left for the user to decide or fix. */
export function isCleanRun(lines: SyncLine[]): boolean {
	return !lines.some(
		(l) =>
			l.held || l.outcome === 'conflict' || l.outcome === 'error' || l.outcome === 'pending-delete'
	);
}
