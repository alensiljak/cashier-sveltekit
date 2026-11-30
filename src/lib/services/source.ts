/**
 * Opening a source, whatever kind it is (doc/backup.md#the-browser): a saved file, a snapshot
 * (this device's own history or a channel's copy of another device's), remote storage's current
 * data, or a peer's. Each is reduced to the same shape: the three CRDT sections' raw Yjs state (or
 * a legacy list for the scheduled transactions), plus, for a file or snapshot, everything a
 * restore of This device and the credentials still needs (`full`).
 *
 * Opening a source never writes anything, anywhere.
 */
import * as Y from 'yjs';
import type { DataSection } from '#lib/services/backup/write';
import type { SourceInfo } from './sourceInfo';
import { openBackupContent, fileOrigin, type FileOrigin } from '#lib/services/backup';
import type { BackupData } from '#lib/services/backup/model';
import { snapshotContent } from '#lib/services/history/history';
import { downloadSnapshot } from '#lib/services/history/copies';
import { remoteState, type CrdtItem } from '#lib/services/folder/crdtSync';
import type { Folder } from '#lib/services/folder/storage';
import { peerConnection } from '#lib/sync/peerConnection.svelte';

export type { SourceInfo, SourceKind } from './sourceInfo';

const CRDT_ITEM_OF: Record<DataSection, CrdtItem> = {
	settings: 'settings',
	workingSet: 'xacts',
	scx: 'scheduled'
};

/** The sections a `BackupData` holds, as raw Yjs state, or as a list for older files. */
function statesOf(data: BackupData): Pick<SourceInfo, 'states' | 'settingsList' | 'scxList'> {
	const states: Partial<Record<DataSection, Uint8Array>> = {};
	if (data.settingsState) states.settings = data.settingsState;
	if (data.workingSet) states.workingSet = data.workingSet;
	if (data.scx && 'state' in data.scx) states.scx = data.scx.state;
	const scxList = data.scx && 'list' in data.scx ? data.scx.list : undefined;
	// An empty settings list is not restored.
	const settingsList = !data.settingsState && data.settings?.length ? data.settings : undefined;
	return { states, settingsList, scxList };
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

/**
 * Whether a state was ever written to. Remote storage and a peer answer for a section they do not
 * have with an empty document, which as a source would look as if everything had been deleted.
 */
const holdsAnything = (state: Uint8Array): boolean =>
	Y.decodeStateVector(Y.encodeStateVectorFromUpdate(state)).size > 0;

/** Remote storage's current data for the three CRDT sections. Nothing is written locally. */
export async function openRemoteSource(folder: Folder): Promise<SourceInfo> {
	const states: Partial<Record<DataSection, Uint8Array>> = {};
	for (const section of Object.keys(CRDT_ITEM_OF) as DataSection[]) {
		const state = await remoteState(folder, CRDT_ITEM_OF[section]);
		if (holdsAnything(state)) states[section] = state;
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
			const state = await peerConnection.fetchRemoteState(kinds[section], trysteroId);
			if (holdsAnything(state)) states[section] = state;
		} catch {
			// Not trusted, offline, or not set up there: left out.
		}
	}
	return { kind: 'peer', label: name, states };
}
