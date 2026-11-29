/*
	Adapters that put each sync channel (WebDAV, S3, peer-to-peer) behind the SyncChannel
	interface, for the Sync hub, the home Sync card and the channel pages. The work is in
	services/folder/ and peerConnection.svelte.ts. The services are imported on use so that
	opening a page does not load them.
*/
import { describeS3Error } from '#lib/services/s3Client';
import { syncOptions } from '#lib/services/syncOptions.svelte';
import type { Folder } from '#lib/services/folder/storage';
import type { ActivePeer } from './peerPresence.svelte';
import type { DiffEntry } from './syncDiff';
import type { ChannelCheck, FileCounts, PeerDetail, SyncChannel, SyncResult } from './channel';
import { peerConnection } from './peerConnection.svelte';

/** Like `Error.message`, but also makes sense of S3 client errors. */
export const describeError = (e: unknown) => (e instanceof Error ? e.message : describeS3Error(e));

// --- S3 and WebDAV ---

const FOLDER_LABELS = { webdav: 'WebDAV', s3: 'S3' } as const;

export async function channelFolder(id: Folder['channel']): Promise<Folder> {
	const { configuredFolders } = await import('#lib/services/folder/folders');
	const folder = (await configuredFolders()).find((f) => f.channel === id);
	if (!folder) throw new Error(`${FOLDER_LABELS[id]} is not configured`);
	return folder;
}

async function checkFolder(folder: Folder): Promise<ChannelCheck> {
	const { fetchCrdtSyncStatus } = await import('#lib/services/folder/crdtSync');
	const { fetchFileSyncStatus } = await import('#lib/services/folder/fileCompare');
	const { waitingSnapshots } = await import('#lib/services/history/copies');
	const [crdt, overview, snapshots] = await Promise.all([
		fetchCrdtSyncStatus(folder),
		fetchFileSyncStatus(folder),
		waitingSnapshots(folder.id)
	]);
	const stores = Object.values(crdt);
	const files: FileCounts = { ...overview.beancount };
	const pending = {
		// What waits for the user is not in sync: it counts as changes the storage lacks.
		upload: stores.some((s) => s.upload || s.held) || files.upload > 0 || snapshots.length > 0,
		download: stores.some((s) => s.download) || files.download > 0,
		files
	};
	const differs = pending.upload || pending.download || files.conflict > 0;
	return { status: differs ? 'differs' : 'same', pending };
}

async function syncFolder(
	folder: Folder,
	onLine?: Parameters<SyncChannel['sync']>[0]
): Promise<Omit<SyncResult, 'ok'>> {
	const { syncFolderNow } = await import('#lib/services/folder/crdtSync');
	const run = await syncFolderNow(folder, onLine);
	return {
		errors: run.lines
			.filter((l) => l.outcome === 'error' || l.held)
			.map((l) => l.message ?? `${l.item} ${l.path}`),
		merged: run.lines.some(
			(l) =>
				(l.outcome === 'downloaded' && (l.item === 'xacts' || l.item === 'beancount')) ||
				(l.outcome === 'deleted' && l.item === 'beancount')
		),
		decisions: run.lines.filter((l) => l.outcome === 'conflict' || l.outcome === 'pending-delete')
			.length,
		run
	};
}

function folderChannel(id: Folder['channel']): SyncChannel {
	return {
		id,
		label: FOLDER_LABELS[id],
		href: `/sync/${id}`,
		isEnabled: () => syncOptions[id],
		unavailableReason: () => null,
		check: async () => checkFolder(await channelFolder(id)),
		sync: async (onLine) => syncFolder(await channelFolder(id), onLine)
	};
}

const webdav = folderChannel('webdav');

const s3: SyncChannel = {
	...folderChannel('s3'),
	async lastSync() {
		const { getLastSync } = await import('#lib/services/folder/fileSession');
		return getLastSync();
	}
};

// --- peers ---

/** The trusted devices currently in the room. */
const trustedPeers = () => peerConnection.presence.activePeerList.filter((p) => p.isTrusted);

/**
 * How the Beancount files differ from this peer's, judged as /sync/beancount does it (content
 * hashes against the baseline of the last sync with that peer). Null when it cannot be told.
 */
async function peerFiles(p: ActivePeer) {
	const protocol = peerConnection.protocol;
	if (!protocol) return null;
	const [{ OpfsSource }, { PeerSource }, { getBaseline }, { diffAgainstBaseline }] =
		await Promise.all([
			import('./OpfsSource'),
			import('./PeerSource'),
			import('./syncBaseline'),
			import('./syncDiff')
		]);
	const local = new OpfsSource();
	const source = new PeerSource(peerConnection.presence, protocol, p.persistentId);
	const [mine, theirs, baseline] = await Promise.all([
		local.listTree(),
		source.listTree(),
		getBaseline(p.persistentId)
	]);
	return { local, source, diffs: diffAgainstBaseline(mine, theirs, baseline) };
}

async function peerFileCounts(p: ActivePeer): Promise<PeerDetail['files'] | null> {
	const files = await peerFiles(p);
	if (!files) return null;
	const { countPeerDiffs } = await import('./syncTree');
	return countPeerDiffs(files.diffs, new Map());
}

/** A newer file that can be pulled without asking: not one whose copy here would be deleted. */
const pullsUnasked = (d: DiffEntry) => d.status === 'remote-newer' && !!d.remote;

/** What Sync now cannot do by itself: conflicts, files never synced, and deletions. */
const needsDecision = (d: DiffEntry) =>
	d.status === 'conflict' || d.status === 'differs' || (d.status === 'remote-newer' && !d.remote);

/** Sync now with one peer: the three CRDT documents, and its newer Beancount files. */
export async function syncPeerNow(
	p: ActivePeer
): Promise<{ errors: string[]; merged: boolean; decisions: number }> {
	let merged = false;
	let decisions = 0;
	const errors: string[] = [];
	// A problem with one kind of data must not stop the others.
	const attempt = async (run: () => Promise<void>) => {
		try {
			await run();
		} catch (e) {
			errors.push(describeError(e));
		}
	};
	await attempt(async () => {
		const { waiting } = await peerConnection.syncSettings(p.trysteroId);
		if (waiting) {
			errors.push('Shared settings: not synced until you choose between the values that differ');
		}
	});
	await attempt(async () => {
		merged = (await peerConnection.syncYdoc(p.trysteroId)) || merged;
	});
	await attempt(async () => {
		// A peer that has not set them up yet gives no hash, and would refuse.
		if ((await peerConnection.fetchRemoteScxHash(p.trysteroId)) === null) return;
		await peerConnection.syncScx(p.trysteroId);
	});
	await attempt(async () => {
		const files = await peerFiles(p);
		if (!files) return;
		decisions = files.diffs.filter(needsDecision).length;
		const rows = files.diffs.filter(pullsUnasked);
		if (!rows.length) return;
		const { pullFiles } = await import('./pullFiles');
		const { failures } = await pullFiles(p.persistentId, files.source, files.local, rows);
		errors.push(...failures);
		merged ||= failures.length < rows.length;
	});
	return { errors, merged, decisions };
}

const peer: SyncChannel = {
	id: 'peer',
	label: 'P2P',
	href: '/sync/peer',
	isEnabled: () => syncOptions.peer,
	unavailableReason() {
		if (!peerConnection.presence.isInRoom) return 'Peer sync is off';
		if (trustedPeers().length === 0) return 'No trusted device is online';
		return null;
	},
	async check() {
		// Per synced document: its hash here, and how to ask a peer for its own.
		const documents = await Promise.all(
			(
				[
					[
						() => peerConnection.getLocalSettingsHash(),
						(id: string) => peerConnection.fetchRemoteSettingsHash(id)
					],
					[
						() => peerConnection.getLocalYdocHash(),
						(id: string) => peerConnection.fetchRemoteYdocHash(id)
					],
					[
						() => peerConnection.getLocalScxHash(),
						(id: string) => peerConnection.fetchRemoteScxHash(id)
					]
				] as const
			).map(async ([local, remote]) => ({ local: await local(), remote }))
		);
		const peers: PeerDetail[] = await Promise.all(
			trustedPeers().map(async (p) => {
				// Null when it cannot be compared, e.g. the peer has no such store yet.
				const same = await Promise.all(
					documents.map(async ({ local, remote }) => {
						const theirs = await remote(p.trysteroId).catch(() => null);
						return theirs === null ? null : theirs === local;
					})
				);
				const files = (await peerFileCounts(p).catch(() => null)) ?? undefined;
				const filesDiffer = !!files && files.pull + files.conflict > 0;
				// Unknown only when neither the records nor the files could be read.
				let status: PeerDetail['status'] = 'same';
				if (filesDiffer || same.includes(false)) status = 'differs';
				else if (same.every((s) => s === null)) status = 'unknown';
				return {
					id: p.trysteroId,
					persistentId: p.persistentId,
					name: p.name || 'Unnamed device',
					status,
					files
				};
			})
		);
		if (peers.every((p) => p.status === 'unknown'))
			throw new Error('Could not read the other devices');
		return { status: peers.some((p) => p.status === 'differs') ? 'differs' : 'same', peers };
	},
	async sync() {
		let merged = false;
		let decisions = 0;
		const errors: string[] = [];
		for (const p of trustedPeers()) {
			const result = await syncPeerNow(p);
			merged ||= result.merged;
			decisions += result.decisions;
			errors.push(...result.errors);
		}
		return { errors, merged, decisions };
	}
};

/** All channels, in display order. */
export const defaultChannels = (): SyncChannel[] => [webdav, s3, peer];
