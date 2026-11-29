/**
 * Opening a source, whatever kind it is (doc/backup.md#the-browser): a saved file, a snapshot
 * (this device's own history or a channel's copy of another device's), remote storage's current
 * data, or a peer's. Each is reduced to the same shape: the three CRDT sections' raw Yjs state (or
 * a legacy list for the scheduled transactions), plus, for a file or snapshot, everything a
 * restore of This device and the credentials still needs (`full`).
 *
 * Opening a source never writes anything, anywhere.
 */
import type { DataSection } from '#lib/services/backup/write';
import { openBackupContent, fileOrigin, type FileOrigin } from '#lib/services/backup';
import type { BackupData } from '#lib/services/backup/model';
import type { ScheduledTransaction } from '#lib/data/model';
import { snapshotContent } from '#lib/services/history/history';
import { downloadSnapshot } from '#lib/services/history/copies';
import { remoteState, type CrdtItem } from '#lib/services/folder/crdtSync';
import type { Folder } from '#lib/services/folder/storage';
import { peerConnection } from '#lib/sync/peerConnection.svelte';

export type SourceKind = 'file' | 'snapshot' | 'remote' | 'peer';

export interface SourceInfo {
	kind: SourceKind;
	/** As shown: a file's name, "Snapshot from 12 Nov, 14:02", "the S3 bucket", a peer's name. */
	label: string;
	/** Signed-by information; only a file or a snapshot is signed. */
	origin?: FileOrigin;
	/** When the source was made, as far as it says itself; a file or snapshot only. */
	createdAt?: string;
	/** The three sections' raw Yjs state; a section the source does not hold is left out. */
	states: Partial<Record<DataSection, Uint8Array>>;
	/** The scheduled transactions as a list without history (older files and snapshots). */
	scxList?: ScheduledTransaction[];
	/**
	 * Everything else a restore of This device and the credentials needs. Only a file or a
	 * snapshot can hold them; remote storage and a peer never do (doc/backup.md#data).
	 */
	full?: BackupData;
}

const CRDT_ITEM_OF: Record<DataSection, CrdtItem> = {
	settings: 'settings',
	workingSet: 'xacts',
	scx: 'scheduled'
};

/** The sections a `BackupData` holds, as raw Yjs state (or a list, for the scx legacy case). */
function statesOf(data: BackupData): Pick<SourceInfo, 'states' | 'scxList'> {
	const states: Partial<Record<DataSection, Uint8Array>> = {};
	if (data.settingsState) states.settings = data.settingsState;
	if (data.workingSet) states.workingSet = data.workingSet;
	if (data.scx && 'state' in data.scx) states.scx = data.scx.state;
	const scxList = data.scx && 'list' in data.scx ? data.scx.list : undefined;
	return { states, scxList };
}

/** A file or snapshot's content, opened as a source. `label` names it for the browser. */
async function openContent(label: string, content: string): Promise<Omit<SourceInfo, 'kind'>> {
	const data = await openBackupContent(content);
	const origin = await fileOrigin(content);
	return {
		label,
		origin,
		createdAt: origin.kind === 'unsigned' ? undefined : origin.createdAt,
		full: data,
		...statesOf(data)
	};
}

/** A saved file the user chose, already decoded to text (see `backup/index.ts: decodeBackup`). */
export async function openFileSource(name: string, content: string): Promise<SourceInfo> {
	return { ...(await openContent(name, content)), kind: 'file' };
}

/** One of this device's own history snapshots. */
export async function openSnapshotSource(name: string): Promise<SourceInfo> {
	const content = await snapshotContent(name);
	const source: SourceInfo = { ...(await openContent(name, content)), kind: 'snapshot' };
	source.label = snapshotLabel(source);
	return source;
}

/** Another device's snapshot, downloaded from a channel's copy of it. */
export async function openChannelSnapshotSource(folder: Folder, name: string): Promise<SourceInfo> {
	const content = await downloadSnapshot(folder, name);
	const source: SourceInfo = { ...(await openContent(name, content)), kind: 'snapshot' };
	source.label = snapshotLabel(source);
	return source;
}

const snapshotLabel = ({ createdAt, label }: Pick<SourceInfo, 'createdAt' | 'label'>): string =>
	createdAt ? `Snapshot from ${new Date(createdAt).toLocaleString()}` : label;

/** Remote storage's current data for the three CRDT sections. Nothing is written locally. */
export async function openRemoteSource(folder: Folder): Promise<SourceInfo> {
	const states: Partial<Record<DataSection, Uint8Array>> = {};
	for (const section of Object.keys(CRDT_ITEM_OF) as DataSection[]) {
		states[section] = await remoteState(folder, CRDT_ITEM_OF[section]);
	}
	return { kind: 'remote', label: folder.label, states };
}

/**
 * A trusted, online peer's current data for the three CRDT sections, read without merging
 * anything here or on the peer.
 */
export async function openPeerSource(trysteroId: string, name: string): Promise<SourceInfo> {
	const kinds = { settings: 'settings', workingSet: 'ydoc', scx: 'scx' } as const;
	const states: Partial<Record<DataSection, Uint8Array>> = {};
	for (const section of Object.keys(kinds) as DataSection[]) {
		try {
			states[section] = await peerConnection.fetchRemoteState(kinds[section], trysteroId);
		} catch {
			// Not trusted, offline, or not set up there: left out.
		}
	}
	return { kind: 'peer', label: name, states };
}
