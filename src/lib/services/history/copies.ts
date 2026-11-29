/**
 * The copies of the history in the channels that keep files, S3 and WebDAV
 * (doc/backup.md#where-they-are). A device uploads only its own snapshots, each once to each
 * folder, and removes only the copies of those it has removed. Nothing here happens by itself:
 * **Upload now** and **Sync now** call `copySnapshots`.
 */
import { decodeBackup, fileLock } from '#lib/services/backup';
import { verifyContent } from '#lib/services/backup/signature';
import { configuredFolders } from '#lib/services/folder/folders';
import { errorText, type SyncLine } from '#lib/services/folder/fileSession';
import { SNAPSHOT_PREFIX, storedSnapshot } from '#lib/services/folder/snapshotForm';
import { openFolder, type Folder } from '#lib/services/folder/storage';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { ObjectRejectedError } from '#lib/sync/remoteStore';
import { loadCopyState, updateCopyState } from './copyState';
import { listSnapshots, SNAPSHOT_NAME, snapshotFile, snapshotName, type Snapshot } from './history';

const savedSecurityKey = () => deviceSettings.get<string>(DeviceSettingKeys.securityKey);

/** This device's snapshots that were never uploaded to the folder, oldest first. */
export async function waitingSnapshots(folderId: string): Promise<Snapshot[]> {
	const { uploaded } = await loadCopyState(folderId);
	return (await listSnapshots()).filter((s) => s.own && !uploaded.includes(s.name)).reverse();
}

/**
 * Uploads the snapshots that wait, and then removes the copies of those removed here. The storage
 * is not touched when there is nothing to do. Never throws: what went wrong is an `error` line.
 */
export async function copySnapshots(
	folder: Folder,
	onLine?: (line: SyncLine) => void
): Promise<SyncLine[]> {
	const lines: SyncLine[] = [];
	const add = (path: string, outcome: SyncLine['outcome'], message?: string) => {
		const line: SyncLine = { item: 'history', path, outcome, message };
		lines.push(line);
		onLine?.(line);
	};
	let path = SNAPSHOT_PREFIX;
	try {
		const waiting = await waitingSnapshots(folder.id);
		const { remove } = await loadCopyState(folder.id);
		if (!waiting.length && !remove.length) return lines;

		const { encrypted } = await openFolder(folder);
		const key = encrypted ? await savedSecurityKey() : null;
		if (encrypted && !key) throw new Error('The security key is missing');

		for (const { name } of waiting) {
			path = SNAPSHOT_PREFIX + name;
			const plain = await snapshotFile(name);
			// Removed since the list was made.
			if (!plain) continue;
			// One that is there already was uploaded without this device noting it.
			await folder.files.put(path, await storedSnapshot(plain, key), { onlyIfAbsent: true });
			await updateCopyState(folder.id, async (state) =>
				// Removed while it was being uploaded: its copy is to be removed again.
				(await snapshotFile(name))
					? { ...state, uploaded: [...state.uploaded, name] }
					: { ...state, remove: [...state.remove, name] }
			);
			add(path, 'uploaded');
		}

		for (const name of (await loadCopyState(folder.id)).remove) {
			path = SNAPSHOT_PREFIX + name;
			await folder.files.delete(path);
			await updateCopyState(folder.id, (state) => ({
				...state,
				remove: state.remove.filter((n) => n !== name)
			}));
			add(path, 'deleted');
		}
	} catch (e) {
		add(path, 'error', `History: ${errorText(e)}`);
	}
	return lines;
}

/** Which of the configured channels each snapshot was uploaded to, by name. Needs no connection. */
export async function copyLocations(): Promise<Map<string, Folder['channel'][]>> {
	const locations = new Map<string, Folder['channel'][]>();
	for (const folder of await configuredFolders()) {
		for (const name of (await loadCopyState(folder.id)).uploaded) {
			locations.set(name, [...(locations.get(name) ?? []), folder.channel]);
		}
	}
	return locations;
}

/** The names of the snapshots a folder holds, of every device, newest first. */
export async function listCopies(folder: Folder): Promise<string[]> {
	return (await folder.files.list(SNAPSHOT_PREFIX))
		.map((object) => object.key.slice(SNAPSHOT_PREFIX.length))
		.filter((name) => SNAPSHOT_NAME.test(name))
		.sort()
		.reverse();
}

/**
 * Downloads a snapshot from a folder to open it, and returns its content. It is not added to the
 * history here. Refused are one that is not encrypted as the storage is, one with a wrong
 * signature, and one that is not what its name says. Whether its signer is trusted is for the
 * caller to tell, as for a saved file (see `fileOrigin`).
 */
export async function downloadSnapshot(folder: Folder, name: string): Promise<string> {
	const { encrypted } = await openFolder(folder);
	const path = SNAPSHOT_PREFIX + name;
	const bytes = (await folder.files.get(path)) as Uint8Array<ArrayBuffer> | null;
	if (!bytes) throw new Error(`The snapshot is no longer in ${folder.label}`);
	if ((fileLock(bytes) !== null) !== encrypted) {
		throw new ObjectRejectedError(
			path,
			encrypted
				? 'not encrypted, although the storage is'
				: 'encrypted, although the storage is not'
		);
	}
	const { content } = await decodeBackup(
		bytes,
		encrypted ? ((await savedSecurityKey()) ?? undefined) : undefined
	);
	// Throws for a wrong signature, also for one by another device than the snapshot names.
	await verifyContent(content);
	const info = (JSON.parse(content) as { snapshot?: { createdAt?: unknown; device?: unknown } })
		.snapshot;
	if (
		typeof info?.createdAt !== 'string' ||
		typeof info.device !== 'string' ||
		snapshotName(info.createdAt, info.device) !== name
	) {
		throw new ObjectRejectedError(path, 'not the snapshot its name says');
	}
	return content;
}
