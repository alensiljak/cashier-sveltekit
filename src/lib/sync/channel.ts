/*
	What the Sync hub and the home Sync card need to know about a sync channel (WebDAV, S3,
	peer-to-peer), and the pure rules for judging a set of channels. The adapters that wrap the
	real services are in channels.ts; the cached state is in syncHub.svelte.ts.
*/

import type { FolderSyncRun } from '#lib/services/folder/crdtSync';
import type { SyncLine } from '#lib/services/folder/fileSession';

export type ChannelId = 'webdav' | 's3' | 'peer';

/** unchecked = not compared yet; differs = there are changes to exchange. */
export type ChannelStatus = 'unchecked' | 'checking' | 'same' | 'differs' | 'error';

/** Which way changes are waiting. Record counts would need the objects fetched, so only direction is known. */
export interface Pending {
	/** This device has changes the other side lacks. */
	upload: boolean;
	/** The other side has changes this device lacks. */
	download: boolean;
	/** Beancount files, when the channel syncs files: how many. */
	files?: FileCounts;
}

/** Files waiting to move, by what would happen to them. */
export interface FileCounts {
	/** Only this device has the change. */
	upload: number;
	/** Only the other side has the change. */
	download: number;
	/** Both changed, or never synced and different: the user decides. */
	conflict: number;
}

export const hasFileChanges = (f: FileCounts | undefined) =>
	!!f && f.upload + f.download + f.conflict > 0;

/** The synced CRDT documents that a peer comparison covers. */
export type DocKind = 'settings' | 'ydoc' | 'scx';

/** One other device in a peer comparison. `unknown` = it did not answer. */
export interface PeerDetail {
	id: string;
	/** The device's ID that Beancount file sync uses to select it. */
	persistentId?: string;
	name: string;
	status: 'same' | 'differs' | 'unknown';
	/** Per document: same as ours, different, or null when it cannot be compared. */
	docs?: Partial<Record<DocKind, boolean | null>>;
	/** Beancount files this device would pull, and the ones needing a decision. */
	files?: { pull: number; conflict: number };
}

/**
 * What a device tells a peer when its sync with that peer is over, so the peer can update what it
 * shows without asking back. Only what the sync covered is in it.
 */
export type PeerSyncNotice = {
	/** The sender's content hash of each document it synced, as it is after the sync. */
	docs: { settings?: string; ydoc?: string; scx?: string };
	/** The sender pulled Beancount files, which may have settled differences on the receiver too. */
	files?: boolean;
};

/** A peer's verdict from its per-document results and its file counts. */
export function peerStatus(
	docs: PeerDetail['docs'],
	files: PeerDetail['files']
): PeerDetail['status'] {
	const same = Object.values(docs ?? {});
	if ((!!files && files.pull + files.conflict > 0) || same.includes(false)) return 'differs';
	// Unknown only when neither the records nor the files could be read.
	return same.length > 0 && same.every((s) => s === null || s === undefined) ? 'unknown' : 'same';
}

/**
 * Compares two content hashes of the same document. `null` on either side means the document
 * cannot be compared there (no such store on that device, or no answer), which is not the same
 * as "different": the verdict skips it, like `peerStatus` skips null results.
 */
export function compareHashes(theirs: string | null, mine: string | null): boolean | null {
	if (theirs === null || mine === null) return null;
	return theirs === mine;
}

/** What a check found. `pending` and `peers` are extra detail when the channel can tell. */
export interface ChannelCheck {
	status: 'same' | 'differs';
	pending?: Pending;
	peers?: PeerDetail[];
}

/** The last known state of a channel. Never fetched on its own: see SyncHub. */
export interface ChannelSnapshot {
	status: ChannelStatus;
	/** When the status was last determined, or null if it never was in this session. */
	checkedAt: Date | null;
	/** When a sync last completed on this device. */
	lastSync: Date | null;
	/** Why the last check or sync failed, when `status` is `error`. */
	error?: string;
	/** A sync is running. */
	busy: boolean;
	/** From the last check, while it still holds: which way changes are waiting. */
	pending?: Pending;
	/** From the last check, while it still holds: each other device (peer channel). */
	peers?: PeerDetail[];
}

export interface SyncResult {
	ok: boolean;
	/** Beancount files that wait for the user: conflicts and deletions. */
	decisions: number;
	/** What the files sync did, for settling what it left; only channels with a folder. */
	run?: FolderSyncRun;
	/** Working-set records came in, so the ledger needs a reload. */
	merged: boolean;
	errors: string[];
}

export interface SyncChannel {
	id: ChannelId;
	label: string;
	/** The detail page. */
	href: string;
	/** Whether the user turned this channel on (Settings → Backup & Sync). */
	isEnabled(): boolean;
	/** Why the channel cannot check or sync right now (not connected, no peers), or null if it can. */
	unavailableReason(): string | null;
	/** Compares this device with the other side without changing anything. Throws on failure. */
	check(): Promise<ChannelCheck>;
	/**
	 * Sync now: transfers everything the channel carries that changed on one side, and counts what
	 * the user has to decide. Throws on failure; per-item failures go in `errors`.
	 */
	sync(onLine?: (line: SyncLine) => void): Promise<Omit<SyncResult, 'ok'>>;
	/** The channel's own record of its last sync, when it keeps one. */
	lastSync?(): Promise<Date | null>;
	/**
	 * A device tells us its sync with us is over: returns `peers` with that device's entry updated
	 * for what the notice covers. Local work, apart from re-reading files when the notice says so.
	 */
	applyPeerNotice?(
		fromId: string,
		notice: PeerSyncNotice,
		peers: PeerDetail[]
	): Promise<PeerDetail[]>;
}

export const emptySnapshot = (): ChannelSnapshot => ({
	status: 'unchecked',
	checkedAt: null,
	lastSync: null,
	busy: false
});

/** A week: how long without any completed sync before the hub warns. */
export const DEFAULT_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/** True when the last sync is unknown or older than `maxAgeMs`. */
export function isStale(lastSync: Date | null, now: Date, maxAgeMs = DEFAULT_STALE_MS): boolean {
	return lastSync === null || now.getTime() - lastSync.getTime() > maxAgeMs;
}

/**
 * - none: no channel is enabled
 * - error: a check or sync failed
 * - attention: some channel has changes to exchange
 * - ok: at least one channel is confirmed in sync or synced recently
 * - stale: nothing is confirmed, and nothing has synced within `maxAgeMs`
 */
export type OverallState = 'none' | 'error' | 'attention' | 'ok' | 'stale';

export function overallState(
	snapshots: ChannelSnapshot[],
	now: Date,
	maxAgeMs = DEFAULT_STALE_MS
): OverallState {
	if (snapshots.length === 0) return 'none';
	if (snapshots.some((s) => s.status === 'error')) return 'error';
	if (snapshots.some((s) => s.status === 'differs')) return 'attention';
	if (snapshots.some((s) => s.status === 'same' || !isStale(s.lastSync, now, maxAgeMs)))
		return 'ok';
	return 'stale';
}

/** The most recent completed sync across channels, or null if none is known. */
export function newestSync(snapshots: ChannelSnapshot[]): Date | null {
	return snapshots.reduce<Date | null>(
		(a, s) => (s.lastSync && (!a || s.lastSync > a) ? s.lastSync : a),
		null
	);
}

/** "just now", "5 minutes ago", "3 days ago", or "never" for a time that is not known. */
export function formatAge(at: Date | null, now: Date): string {
	if (!at) return 'never';
	const seconds = Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));
	if (seconds < 60) return 'just now';
	const unit = (n: number, name: string) => `${n} ${name}${n === 1 ? '' : 's'} ago`;
	const minutes = Math.floor(seconds / 60);
	if (minutes < 60) return unit(minutes, 'minute');
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return unit(hours, 'hour');
	return unit(Math.floor(hours / 24), 'day');
}
