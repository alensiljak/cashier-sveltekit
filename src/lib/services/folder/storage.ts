/**
 * Opening the folder of a channel (S3, WebDAV) as its marker says, initializing and converting it,
 * and what has to be asked before it is used (doc/backup.md#encryption-in-remote-storage). Nothing
 * here depends on the kind of folder.
 */
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { openKey, type KeyParams } from '#lib/services/s3Crypto';
import { WrongPassphraseError } from '#lib/services/s3Crypto';
import type { RemoteStore } from '#lib/sync/remoteStore';
import {
	earlierEntry,
	MARKER_NAME,
	newEntry,
	openEntry,
	provingEntry,
	readMarker,
	signMarker,
	verifyProof,
	writeMarker,
	type StorageMarker
} from './marker';
import {
	looksEarlier,
	openEarlier,
	randomId,
	seal,
	SealedRemoteStore,
	sealedKeyId,
	unseal,
	type FolderKey
} from './sealing';
import { convertedSnapshot, SNAPSHOT_PREFIX } from './snapshotForm';
import { askAboutStorage } from './storageQuestion';
import { discardProgress, loadStorageState, updateStorageState } from './storageState';

export interface Folder {
	/** Names the folder in what this device saves about it, delta-sync progress included. */
	id: string;
	channel: 's3' | 'webdav';
	/** As shown: "the S3 bucket". */
	label: string;
	/** The files as they are stored. */
	files: RemoteStore;
	/** Whether storage that this device initializes is encrypted. */
	encryptNew: boolean;
	/** The key file of storage made before there was a marker. */
	earlierKeyFile: string;
}

/** Everything of Cashier's that a folder holds, besides the marker. */
const FILE_PREFIXES = ['crdt/', 'data/', 'manifests/', 'devices/', 'revocations/', SNAPSHOT_PREFIX];

export type StorageIssue =
	/** Encryption needs the security key, and this device has none saved. */
	| 'needs-key'
	/** The saved security key does not open the storage. */
	| 'wrong-key'
	/** Made earlier, with a passphrase of its own. */
	| 'earlier'
	/** The storage is not encrypted, and this device has not agreed to that. */
	| 'turned-off'
	/** What this device used before is gone, and nothing is in its place. */
	| 'empty'
	/** Other storage is where this device's was, or its marker was altered. */
	| 'replaced'
	/** There are files, but no marker. */
	| 'unmarked'
	/** Another device is converting the files, or started to. */
	| 'converting';

const MESSAGES: Record<StorageIssue, (label: string) => string> = {
	'needs-key': (l) => `Encryption of ${l} needs your security key.`,
	'wrong-key': (l) => `Your security key does not open ${l}. It may have been changed.`,
	earlier: (l) => `${l} has a passphrase of its own, from an earlier version.`,
	'turned-off': (l) => `${l} is not encrypted. Confirm before readable data is uploaded.`,
	empty: (l) => `What this device synced with in ${l} is gone.`,
	replaced: (l) => `${l} was replaced, or its description was altered.`,
	unmarked: (l) => `${l} holds files that Cashier cannot place.`,
	converting: (l) => `The files in ${l} are being converted. Try again later.`
};

const capitalized = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The folder cannot be used until the user decides something. Nothing was uploaded or changed. */
export class StorageError extends Error {
	constructor(
		readonly issue: StorageIssue,
		readonly folder: Folder
	) {
		super(capitalized(MESSAGES[issue](folder.label)));
		this.name = 'StorageError';
	}
}

export type Progress = (done: number, total: number) => void;

const savedSecurityKey = () => deviceSettings.get<string>(DeviceSettingKeys.securityKey);

async function readEarlierParams(folder: Folder): Promise<KeyParams | null> {
	const raw = await folder.files.get(folder.earlierKeyFile);
	return raw ? (JSON.parse(new TextDecoder().decode(raw)) as KeyParams) : null;
}

async function hasFiles(folder: Folder): Promise<boolean> {
	for (const prefix of FILE_PREFIXES) {
		if ((await folder.files.list(prefix)).length) return true;
	}
	return false;
}

/** One at a time for each folder, or two syncs could initialize or convert it at once. */
const queues = new Map<string, Promise<unknown>>();

function serial<T>(folder: Folder, task: () => Promise<T>): Promise<T> {
	const run = (queues.get(folder.id) ?? Promise.resolve()).then(task);
	queues.set(
		folder.id,
		run.catch(() => undefined)
	);
	return run;
}

// --- opening ---

/**
 * The folder as a store that encrypts what its marker says. Throws `StorageError` when the user
 * has to decide something first. Empty storage is initialized, storage made earlier with the
 * security key is taken over, and a conversion this device started goes on.
 *
 * With `passive`, none of that happens, nothing is remembered and nothing is asked: for screens
 * that only look.
 *
 * Otherwise this is also where a removed device learns of its removal, before it uploads or
 * downloads anything: it signs out and `SignedOutError` is thrown (see services/signOut.ts).
 */
export async function openFolder(
	folder: Folder,
	{ passive = false }: { passive?: boolean } = {}
): Promise<SealedRemoteStore> {
	let store: SealedRemoteStore;
	try {
		store = await serial(folder, () => open(folder, passive, 0));
	} catch (e) {
		if (!passive && e instanceof StorageError) askAboutStorage(e);
		throw e;
	}
	if (!passive) {
		// Imported on demand: it reaches the store registries, which import the settings.
		const { checkSignedOut } = await import('#lib/services/signOut');
		await checkSignedOut(store);
	}
	return store;
}

const sealedStore = (folder: Folder, marker: StorageMarker, key: FolderKey | null) =>
	new SealedRemoteStore(folder.files, {
		write: key,
		earlier: marker.key?.earlier ? key?.key : undefined
	});

/** `depth` stops a folder that keeps changing from being looked at forever. */
async function open(folder: Folder, passive: boolean, depth: number): Promise<SealedRemoteStore> {
	const fail = (issue: StorageIssue) => new StorageError(issue, folder);
	if (depth > 3) throw new Error(`${folder.label} keeps changing. Try again later.`);
	const again = () => open(folder, passive, depth + 1);

	const state = await loadStorageState(folder.id);
	const marker = await readMarker(folder.files);
	const securityKey = await savedSecurityKey();

	if (!marker) {
		const earlier = await readEarlierParams(folder);
		if (earlier) {
			if (!passive && securityKey) {
				if (await opensEarlier(earlier, securityKey)) {
					await takeOver(folder, earlier, securityKey, securityKey);
					return again();
				}
				if (state.rekeyFrom && (await opensEarlier(earlier, state.rekeyFrom))) {
					await takeOver(folder, earlier, state.rekeyFrom, securityKey);
					return again();
				}
			}
			throw fail('earlier');
		}
		const files = await hasFiles(folder);
		if (state.storageId) throw fail(files ? 'replaced' : 'empty');
		if (files) throw fail('unmarked');
		if (passive) throw fail('empty');
		await initialize(folder);
		return again();
	}

	if (state.storageId && state.storageId !== marker.storageId) throw fail('replaced');

	if (marker.converting) {
		if (passive || !state.converting) throw fail('converting');
		await resume(folder, marker, state.converting);
		return again();
	}

	if (!marker.key) {
		if (state.keyId !== null) throw fail('turned-off');
		return sealedStore(folder, marker, null);
	}

	if (!securityKey) throw fail('needs-key');
	const key = await openEntry(marker.key, securityKey);
	if (!key) {
		// The security key was replaced here, and this storage still has the previous one.
		if (!passive && state.rekeyFrom && (await openEntry(marker.key, state.rekeyFrom))) {
			await convert(folder, marker, state.rekeyFrom, securityKey);
			return again();
		}
		throw fail('wrong-key');
	}
	if (!(await verifyProof(marker, key.key))) throw fail('replaced');
	if (!passive) {
		await updateStorageState(folder.id, {
			storageId: marker.storageId,
			keyId: key.id,
			rekeyFrom: undefined,
			converting: undefined
		});
	}
	return sealedStore(folder, marker, key);
}

/** A new marker, in empty storage. Whatever this device had saved about syncing no longer counts. */
async function initialize(folder: Folder): Promise<void> {
	const securityKey = await savedSecurityKey();
	if (folder.encryptNew && !securityKey) throw new StorageError('needs-key', folder);
	const made = folder.encryptNew ? await newEntry(securityKey!) : null;
	const marker = await signMarker(
		{ v: 1, storageId: randomId(), key: made?.entry ?? null },
		made?.key.key ?? null
	);
	await writeMarker(folder.files, marker, { onlyIfAbsent: true });
	// Another device may have written one at the same time: what the folder holds now counts.
	if ((await readMarker(folder.files))?.storageId !== marker.storageId) return;
	await discardProgress(folder);
	await updateStorageState(folder.id, {
		storageId: marker.storageId,
		keyId: marker.key?.id ?? null,
		rekeyFrom: undefined,
		converting: undefined
	});
}

// --- storage made earlier ---

async function opensEarlier(params: KeyParams, passphrase: string): Promise<CryptoKey | null> {
	try {
		return await openKey(passphrase, params);
	} catch (e) {
		if (e instanceof WrongPassphraseError) return null;
		throw e;
	}
}

/**
 * Gives storage made earlier a marker. With the same passphrase as before, its files stay as they
 * are; with another, they are converted.
 */
async function takeOver(
	folder: Folder,
	params: KeyParams,
	passphrase: string,
	securityKey: string,
	onProgress?: Progress
): Promise<void> {
	const key = await opensEarlier(params, passphrase);
	if (!key) throw new WrongPassphraseError();
	const entry = await earlierEntry(params, key);
	const marker = await signMarker({ v: 1, storageId: randomId(), key: entry }, key);
	if (!(await writeMarker(folder.files, marker, { onlyIfAbsent: true }))) return;
	// The storage is the same, so the saved progress still counts.
	await updateStorageState(folder.id, { storageId: marker.storageId, keyId: entry.id });
	await folder.files.delete(folder.earlierKeyFile);
	if (folder.channel === 's3') {
		await deviceSettings.delete(DeviceSettingKeys.s3EarlierPassphrase);
	}
	if (passphrase !== securityKey) {
		await convert(folder, marker, passphrase, securityKey, onProgress);
	}
}

/**
 * For storage made earlier: opens it with its passphrase, and converts it to the security key
 * when the two differ. Throws `WrongPassphraseError`.
 */
export async function takeOverEarlier(
	folder: Folder,
	passphrase: string,
	onProgress?: Progress
): Promise<void> {
	const securityKey = await savedSecurityKey();
	if (!securityKey) throw new StorageError('needs-key', folder);
	await serial(folder, async () => {
		const params = await readEarlierParams(folder);
		if (params && !(await readMarker(folder.files))) {
			await takeOver(folder, params, passphrase, securityKey, onProgress);
		}
	});
}

// --- converting ---

/**
 * Starts converting every file of the folder from what `marker` says to the key made from `to`, or
 * to readable files. The content does not change, so signatures stay valid.
 */
async function convert(
	folder: Folder,
	marker: StorageMarker,
	from: string | null,
	to: string | null,
	onProgress?: Progress
): Promise<void> {
	const previous = marker.key ? await openEntry(marker.key, from ?? '') : null;
	if (marker.key && (!previous || !(await verifyProof(marker, previous.key)))) {
		throw new WrongPassphraseError();
	}
	const made = to === null ? null : await newEntry(to);
	const converting = await signMarker(
		{
			v: 1,
			storageId: marker.storageId,
			key: made?.entry ?? null,
			converting: { from: marker.key }
		},
		made?.key.key ?? previous?.key ?? null
	);
	const passphrases = { from: marker.key ? from : null, to };
	// Saved first: from the moment the marker changes, this device has to be able to go on.
	await updateStorageState(folder.id, {
		storageId: marker.storageId,
		converting: passphrases
	});
	await writeMarker(folder.files, converting);
	await resume(folder, converting, passphrases, onProgress);
}

/** Converts what is left, and then writes the marker without the conversion. */
async function resume(
	folder: Folder,
	marker: StorageMarker,
	passphrases: { from: string | null; to: string | null },
	onProgress?: Progress
): Promise<void> {
	const fromEntry = marker.converting!.from;
	const from = fromEntry ? await openEntry(fromEntry, passphrases.from ?? '') : null;
	const to = marker.key ? await openEntry(marker.key, passphrases.to ?? '') : null;
	if ((fromEntry && !from) || (marker.key && !to)) throw new WrongPassphraseError();
	const prover = provingEntry(marker) === marker.key ? to : from;
	if (prover && !(await verifyProof(marker, prover.key))) {
		throw new StorageError('replaced', folder);
	}

	/** The content of a file that is not in the target form yet, or null for one to leave alone. */
	const contentOf = async (name: string, raw: Uint8Array): Promise<Uint8Array | null> => {
		const id = sealedKeyId(raw);
		if (id !== null) {
			if (to?.id === id) return null;
			// A file of a third key cannot be converted; it stays, and syncing reports it.
			return from?.id === id ? unseal(from.key, name, raw) : null;
		}
		if (from && fromEntry?.earlier && looksEarlier(raw)) {
			const opened = await openEarlier(from.key, name, raw).catch(() => null);
			if (opened) return opened;
		}
		// Readable. In storage that was encrypted it is not Cashier's, and is not made to look so.
		return fromEntry ? null : raw;
	};

	/** Snapshots dealt with: telling the form of one takes a key derivation, so once is enough. */
	const snapshots = new Set<string>();
	const newContentOf = async (name: string): Promise<Uint8Array | null> => {
		const isSnapshot = name.startsWith(SNAPSHOT_PREFIX);
		if (snapshots.has(name)) return null;
		const raw = await folder.files.get(name);
		if (!raw) return null;
		if (!isSnapshot) {
			const content = await contentOf(name, raw);
			return content && to ? seal(to, name, content) : content;
		}
		const converted = await convertedSnapshot(
			raw as Uint8Array<ArrayBuffer>,
			from ? passphrases.from : null,
			to ? passphrases.to : null
		);
		if (!converted) snapshots.add(name);
		return converted;
	};

	// A second pass finds what another device wrote while the first one ran.
	for (let pass = 0; pass < 3; pass++) {
		const names: string[] = [];
		for (const prefix of FILE_PREFIXES) {
			names.push(...(await folder.files.list(prefix)).map((i) => i.key));
		}
		let converted = 0;
		for (const [index, name] of names.entries()) {
			const content = await newContentOf(name);
			if (content) {
				await folder.files.put(name, content);
				if (name.startsWith(SNAPSHOT_PREFIX)) snapshots.add(name);
				converted++;
			}
			onProgress?.(index + 1, names.length);
		}
		if (!converted) break;
	}

	await writeMarker(
		folder.files,
		await signMarker({ v: 1, storageId: marker.storageId, key: marker.key }, to?.key ?? null)
	);
	// The security key may have been replaced since the conversion started: the storage then has
	// what is now the previous key.
	const replacedSince = passphrases.to !== null && passphrases.to !== (await savedSecurityKey());
	await updateStorageState(folder.id, {
		storageId: marker.storageId,
		keyId: marker.key?.id ?? null,
		rekeyFrom: replacedSince ? passphrases.to! : undefined,
		converting: undefined
	});
}

/**
 * Turns encryption of the folder on (with the security key) or off, converting its files. Only for
 * storage that this device can use as it is.
 */
export async function setFolderEncryption(
	folder: Folder,
	encrypted: boolean,
	onProgress?: Progress
): Promise<void> {
	const securityKey = await savedSecurityKey();
	if (encrypted && !securityKey) throw new StorageError('needs-key', folder);
	// Opens it first: initializes, takes over or goes on, and says what stands in the way.
	await openFolder(folder);
	await serial(folder, async () => {
		const marker = await readMarker(folder.files);
		if (!marker || marker.converting) throw new StorageError('converting', folder);
		if (!!marker.key === encrypted) return;
		await convert(
			folder,
			marker,
			marker.key ? securityKey : null,
			encrypted ? securityKey : null,
			onProgress
		);
	});
}

/**
 * Finishes a conversion that another device started and may not come back to. `previous` is the
 * passphrase the files were encrypted with before, when that is not the security key.
 */
export async function finishConversion(
	folder: Folder,
	previous?: string,
	onProgress?: Progress
): Promise<void> {
	await serial(folder, async () => {
		const marker = await readMarker(folder.files);
		if (!marker?.converting) return;
		const securityKey = await savedSecurityKey();
		const state = await loadStorageState(folder.id);
		const { from: fromEntry } = marker.converting;
		let from: string | null = null;
		if (fromEntry) {
			for (const candidate of [previous, securityKey, state.rekeyFrom]) {
				if (candidate && (await openEntry(fromEntry, candidate))) {
					from = candidate;
					break;
				}
			}
			if (from === null) throw new WrongPassphraseError();
		}
		if (marker.key && !securityKey) throw new StorageError('needs-key', folder);
		const passphrases = { from, to: marker.key ? securityKey : null };
		// Checked before anything is saved: `resume` verifies the keys and the marker.
		await resume(folder, marker, passphrases, onProgress);
	});
}

// --- answers ---

/** Whether `passphrase` opens the folder's files, according to its marker or earlier key file. */
export async function opensFolder(folder: Folder, passphrase: string): Promise<boolean> {
	const marker = await readMarker(folder.files);
	if (marker) {
		const entry = provingEntry(marker);
		return !entry || !!(await openEntry(entry, passphrase));
	}
	const params = await readEarlierParams(folder);
	return !params || !!(await opensEarlier(params, passphrase));
}

/** The user agrees to use the storage although it is not encrypted. */
export async function acceptReadable(folder: Folder): Promise<void> {
	await serial(folder, async () => {
		const marker = await readMarker(folder.files);
		if (!marker || marker.key || marker.converting) return;
		await updateStorageState(folder.id, { storageId: marker.storageId, keyId: null });
	});
}

/**
 * The user reconnects, or has chosen this storage after another was lost: the saved progress is
 * discarded, and empty storage is initialized from this device. The next sync uploads what the
 * storage lacks. Files without a marker are kept, and encrypted if new storage would be.
 */
export async function useStorage(folder: Folder, onProgress?: Progress): Promise<void> {
	await serial(folder, async () => {
		await discardProgress(folder);
		await updateStorageState(folder.id, {
			storageId: undefined,
			keyId: undefined,
			converting: undefined
		});
		const marker = await readMarker(folder.files);
		if (marker) {
			// An altered marker is not taken for granted: it is replaced only once it is gone.
			const securityKey = await savedSecurityKey();
			const key = marker.key && securityKey ? await openEntry(marker.key, securityKey) : null;
			if (key && !marker.converting && !(await verifyProof(marker, key.key))) {
				throw new Error(
					`${MARKER_NAME} was altered. Check who can write to the storage, remove that file, and try again.`
				);
			}
			return;
		}
		if (await readEarlierParams(folder)) return;
		if (!(await hasFiles(folder))) {
			await initialize(folder);
			return;
		}
		const securityKey = await savedSecurityKey();
		if (folder.encryptNew && !securityKey) throw new StorageError('needs-key', folder);
		const readable = await signMarker({ v: 1, storageId: randomId(), key: null }, null);
		await writeMarker(folder.files, readable);
		if (folder.encryptNew) await convert(folder, readable, null, securityKey, onProgress);
		else await updateStorageState(folder.id, { storageId: readable.storageId, keyId: null });
	});
}

/**
 * The security key of this device was replaced: each folder that still has the previous one is
 * converted the next time it is opened. A previous key that is still waiting is kept, as the
 * storage was not converted since.
 */
export async function noteKeyReplaced(folders: Folder[], previous: string): Promise<void> {
	for (const folder of folders) {
		const state = await loadStorageState(folder.id);
		if (!state.rekeyFrom) await updateStorageState(folder.id, { rekeyFrom: previous });
	}
}

/**
 * Converts, right away, the folders that still have the previous security key. What cannot be
 * done now, such as storage that is unreachable, is done when it is next opened.
 *
 * @returns What went wrong, as messages.
 */
export async function convertToNewKey(folders: Folder[]): Promise<string[]> {
	const problems: string[] = [];
	for (const folder of folders) {
		try {
			const status = await folderStatus(folder);
			// Other storage has no key to replace, and is left for a sync to deal with.
			if (status === 'encrypted' || status === 'earlier') await openFolder(folder);
		} catch (e) {
			problems.push(`${capitalized(folder.label)}: ${e instanceof Error ? e.message : e}`);
		}
	}
	return problems;
}

export type FolderStatus = 'new' | 'encrypted' | 'readable' | 'converting' | 'earlier' | 'unmarked';

/** What the storage is, from its marker alone; for the configuration pages. */
export async function folderStatus(folder: Folder): Promise<FolderStatus> {
	const marker = await readMarker(folder.files);
	if (marker) return marker.converting ? 'converting' : marker.key ? 'encrypted' : 'readable';
	if (await readEarlierParams(folder)) return 'earlier';
	return (await hasFiles(folder)) ? 'unmarked' : 'new';
}
