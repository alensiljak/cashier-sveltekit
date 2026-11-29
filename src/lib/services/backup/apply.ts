/**
 * Restore logic for all format versions. It works on `BackupData` and does not know about files.
 * The safety rules here (what may be written, which local secrets are kept, which devices stay
 * evicted) apply to every version.
 */
import db from '#lib/data/db';
import type { TrustedPeer } from '#lib/data/model';
import { loadDisplaySettings } from '#lib/services/displaySettings';
import { hashSecurityKey, matchesHash, type SecurityKeyHash } from '#lib/services/securityKey';
import { hasEverSynced, recordRestoredDevice } from '#lib/services/restoredDevice';
import { getRestoreMissing, setRestoreMissing } from '#lib/services/restoreMissing';
import { WrongPassphraseError } from '#lib/services/s3Crypto';
import { getReadyScxStore } from '#lib/services/scxService';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { AdoptDeclinedError } from '#lib/storage/crdtDocStore';
import { beforeRiskyOperation } from '#lib/storage/safetyHook';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { getXactStore } from '#lib/storage/xactStoreRegistry';
import { getDeviceId } from '#lib/sync/ydocDevices';
import { hasNotificationPermission } from '#lib/utils/webNotification';
import {
	ALL_SECTIONS,
	sectionsOf,
	type BackupData,
	type BackupSection,
	type Credential,
	type PeersData,
	type ScxData,
	type StoredSetting,
	type WithheldField
} from './model';
import { CREDENTIAL_SETTINGS, PORTABLE_DEVICE_KEYS, SECRET_SPECS } from './rules';
import {
	keepExistingSecrets,
	mergeSecrets,
	parseJson,
	sameConnection,
	specFor,
	stillMissing
} from './secrets';

export interface RestoreOptions {
	/** Sections to restore. Every section the file holds when left out. */
	sections?: BackupSection[];
	/** For the credentials of a format 2 file, which are encrypted by themselves. */
	secretsPassphrase?: string;
}

export interface RestoreResult {
	/** The sections that were restored; `credentials` only when the block was opened. */
	restored: BackupSection[];
	/**
	 * What happened to the credentials: `none` the file has none (or they were not asked for),
	 * `restored`, and for a format 2 file `skipped` no passphrase was given, `wrong-passphrase` it
	 * did not fit. The rest of the backup is restored either way.
	 */
	secrets: 'none' | 'restored' | 'skipped' | 'wrong-passphrase';
	/**
	 * The file's credentials hold another security key than the one set on this device, which was
	 * kept: replacing it needs the current one (in Settings).
	 */
	securityKeyKept?: boolean;
	/**
	 * Credentials of a format 2 file that were left out: only their secret fields are in the file,
	 * and neither the restored settings nor this device's have the connection they belong to.
	 */
	unmatched?: string[];
	/** The backup has notifications on, but the browser has not given the permission here. */
	notificationsOff?: boolean;
	/** Fields left empty that the pages ask for ('s3.secretAccessKey'). */
	missing: string[];
	/** What the merge did to each transaction store that was restored. */
	stores: StoreOutcomes;
	/**
	 * The ID of the device the backup was made on, when it was recorded as the one this device
	 * replaces: it is another device, and this one had never synced.
	 */
	predecessor?: string;
}

/** What merging the backup into a transaction store does, in records. */
export interface StoreOutcome {
	added: number;
	changed: number;
	deleted: number;
	/** The backup was made before the store was reset, so nothing of it is taken. */
	ignored?: boolean;
	/** The user chose to wait before adopting a reset the backup holds: nothing was changed. */
	postponed?: boolean;
}

export type StoreSection = Extract<BackupSection, 'scx' | 'workingSet'>;

export type StoreOutcomes = Partial<Record<StoreSection, StoreOutcome>>;

const NOTHING: StoreOutcome = { added: 0, changed: 0, deleted: 0 };

function countChanges(changes: { action: 'add' | 'update' | 'delete' }[]): StoreOutcome {
	const count = (action: string) => changes.filter((c) => c.action === action).length;
	return { added: count('add'), changed: count('update'), deleted: count('delete') };
}

const getStore = (section: StoreSection) =>
	section === 'scx' ? getReadyScxStore() : getXactStore();

/** What restoring the transaction stores of `data` would do now. Nothing is written to them. */
export async function previewStores(data: BackupData): Promise<StoreOutcomes> {
	const result: StoreOutcomes = {};
	if (data.scx && 'list' in data.scx) {
		const missing = await (await getReadyScxStore()).missingFrom(data.scx.list);
		result.scx = { ...NOTHING, added: missing.length };
	}
	const states: [StoreSection, Uint8Array | undefined][] = [
		['scx', data.scx && 'state' in data.scx ? data.scx.state : undefined],
		['workingSet', data.workingSet]
	];
	for (const [section, state] of states) {
		if (!state) continue;
		const store = await getStore(section);
		if (await store.wouldIgnore(state)) result[section] = { ...NOTHING, ignored: true };
		else result[section] = countChanges((await store.previewImport([state]))[0]);
	}
	return result;
}

/** Merges a saved state into a store, and says what that did. */
async function mergeState(section: StoreSection, state: Uint8Array): Promise<StoreOutcome> {
	const store = await getStore(section);
	if (await store.wouldIgnore(state)) return { ...NOTHING, ignored: true };
	try {
		return countChanges(await store.importState(state));
	} catch (e) {
		if (!(e instanceof AdoptDeclinedError)) throw e;
		return { ...NOTHING, postponed: true };
	}
}

/**
 * Restores the backup. The shared settings, the device settings and the credentials overwrite
 * what they hold, and delete nothing; the transaction stores and the trusted devices are merged.
 * A list of scheduled transactions (older files) adds the entries that are missing. Shared
 * settings that hold nothing yet take the file's saved state (see `restoreSharedSettings`). A set
 * security key is not replaced. `data` comes from a reader, so the file is validated before
 * anything is written here.
 */
export async function applyBackup(
	data: BackupData,
	options: RestoreOptions = {}
): Promise<RestoreResult> {
	const wanted = new Set(options.sections ?? ALL_SECTIONS);
	let sections = sectionsOf(data).filter((s) => wanted.has(s));
	// A file with an empty list is more likely damaged than meant.
	if (sections.includes('settings') && data.settings!.length === 0) {
		throw new Error(
			'The settings list in the backup is empty. Leave the settings out to restore the rest.'
		);
	}
	const device = sections.includes('device') ? data.device : undefined;
	// Looked at before this restore writes anything.
	const synced = !!device && (await hasEverSynced());

	// Decrypt before writing anything.
	let credentials: Credential[] = [];
	let secretsResult: RestoreResult['secrets'] = 'none';
	if (sections.includes('credentials')) {
		if (data.fileCredentials) {
			credentials = data.fileCredentials;
			secretsResult = 'restored';
		} else if (!options.secretsPassphrase) secretsResult = 'skipped';
		else {
			try {
				credentials = await data.openSecrets!(options.secretsPassphrase);
				secretsResult = 'restored';
			} catch (e) {
				if (!(e instanceof WrongPassphraseError)) throw e;
				secretsResult = 'wrong-passphrase';
			}
		}
		if (secretsResult !== 'restored') sections = sections.filter((s) => s !== 'credentials');
	}
	let incoming = device?.settings.filter((s) => PORTABLE_DEVICE_KEYS.includes(s.key));
	const guarded = await guardSecurityKey(incoming, credentials);
	({ incoming, credentials } = guarded);
	// Before anything is written.
	if (sections.some((s) => s === 'settings' || s === 'scx' || s === 'workingSet')) {
		await beforeRiskyOperation('restore');
	}
	const result: RestoreResult = {
		restored: sections,
		secrets: secretsResult,
		missing: [],
		stores: {}
	};
	if (guarded.kept) result.securityKeyKept = true;
	const unmatched: string[] = [];

	if (sections.includes('settings')) await restoreSharedSettings(data);
	if (sections.includes('scx')) result.stores.scx = await restoreScx(data.scx!);
	if (sections.includes('workingSet')) {
		result.stores.workingSet = await mergeState('workingSet', data.workingSet!);
	}
	if (incoming && !hasNotificationPermission()) {
		incoming = incoming.map((s) => {
			if (s.key !== DeviceSettingKeys.notificationsEnabled || parseJson(s.value) !== true) return s;
			result.notificationsOff = true;
			return { ...s, value: 'false' };
		});
	}
	unmatched.push(...(await writeDeviceSettings(incoming, credentials, data.device?.settings)));
	if (device) {
		const predecessor = await recordPredecessor(device.id, !synced);
		if (predecessor) result.predecessor = predecessor;
	}
	if (sections.includes('device') && data.peers) await restorePeers(data.peers);
	if (unmatched.length > 0) result.unmatched = unmatched;

	// What the backup withheld and this device still has not got, for the pages to ask for.
	if (sections.includes('settings') || device) {
		result.missing = await missingSecrets(data.withheld, sections);
		await setRestoreMissing(result.missing);
	} else if (sections.includes('credentials')) {
		await dropFilledFields();
	}
	return result;
}
async function restoreScx(scx: ScxData): Promise<StoreOutcome> {
	if (!('list' in scx)) return mergeState('scx', scx.state);
	const added = await (await getReadyScxStore()).addMissing(scx.list);
	return { ...NOTHING, added: added.length };
}

async function missingSecrets(
	withheld: WithheldField[],
	restored: BackupSection[]
): Promise<string[]> {
	const missing: string[] = [];
	if (!restored.includes('device')) return missing;
	for (const { id, key } of withheld) {
		if (isAsked(id) && stillMissing(id, await deviceSettings.get<unknown>(key))) missing.push(id);
	}
	return missing;
}

/** Older files hold passphrases of the channels, which no page asks for any more. */
const isAsked = (id: string) => id !== 's3.passphrase' && !id.startsWith('webdavEncryption.');

/** Takes the fields that now have a value off the list of the ones to fill in. */
async function dropFilledFields(): Promise<void> {
	const missing: string[] = [];
	for (const id of await getRestoreMissing()) {
		const spec = SECRET_SPECS.find((s) => id.startsWith(`${s.label}.`));
		if (spec && isAsked(id) && stillMissing(id, await deviceSettings.get<unknown>(spec.key))) {
			missing.push(id);
		}
	}
	await setRestoreMissing(missing);
}

/** Puts the secret fields of format 2 back into the device settings in `list`. */
function withFields(list: StoredSetting[], credentials: Credential[]): StoredSetting[] {
	return list.map((setting) => {
		const found = credentials.find((c) => c.key === setting.key);
		if (!found || !('fields' in found)) return setting;
		const value = parseJson(setting.value);
		if (value === undefined) return setting;
		return { ...setting, value: JSON.stringify(mergeSecrets(value, found.fields)) };
	});
}

/** Keeps the secrets this device already has for the same server (see `keepExistingSecrets`). */
function keepExisting(restored: StoredSetting[], existing: StoredSetting[]): StoredSetting[] {
	return restored.map((setting) => {
		const spec = specFor('device', setting.key);
		const current = existing.find((e) => e.key === setting.key);
		if (!spec || !current) return setting;
		const value = parseJson(setting.value);
		const old = parseJson(current.value);
		if (value === undefined || old === undefined) return setting;
		return { ...setting, value: JSON.stringify(keepExistingSecrets(value, old, spec)) };
	});
}

/**
 * This device's setting with the secret fields of format 2 put in, for a setting that is not
 * being restored. Undefined unless it is for the same connection as the one in the file.
 */
function addToLocal(
	fields: unknown,
	local: StoredSetting | undefined,
	inFile: StoredSetting | undefined
): StoredSetting | undefined {
	if (!local || !inFile) return undefined;
	const spec = specFor('device', local.key);
	const value = parseJson(local.value);
	if (!spec || !sameConnection(parseJson(inFile.value), value, spec)) return undefined;
	return { key: local.key, value: JSON.stringify(mergeSecrets(value, fields)) };
}

/**
 * Writes the device settings, in one transaction. Each overwrites its key only:
 *
 * - `restored`, the plain settings of the file, when This device is being restored. A secret this
 *   device already has for the same server is kept where the file has none.
 * - the credentials. A whole one overwrites the setting, whatever else is restored. Secret fields
 *   (format 2) go into the restored setting, or into this device's when it is for the same
 *   connection as the one in the file (`inFile`).
 *
 * @returns The keys of the secret fields that could not be put anywhere.
 */
async function writeDeviceSettings(
	restored: StoredSetting[] | undefined,
	credentials: Credential[],
	inFile: StoredSetting[] = []
): Promise<string[]> {
	// Only what is a credential by the current rules, whatever the file holds.
	const mine = credentials.filter((c) =>
		CREDENTIAL_SETTINGS.some((s) => s.store === c.store && s.key === c.key)
	);
	if (!restored && mine.length === 0) return [];
	const table = db.deviceSettings;
	const unmatched: string[] = [];

	await db.transaction('rw', table, async () => {
		const existing = (await table.toArray()) as StoredSetting[];
		const next = new Map(
			keepExisting(withFields(restored ?? [], mine), existing).map((s) => [s.key, s])
		);
		for (const credential of mine) {
			const { key } = credential;
			if ('value' in credential) next.set(key, { key, value: credential.value });
			else if (!next.has(key)) {
				const merged = addToLocal(
					credential.fields,
					existing.find((s) => s.key === key),
					inFile.find((s) => s.key === key)
				);
				if (merged) next.set(key, merged);
				else unmatched.push(key);
			}
		}
		await table.bulkPut([...next.values()]);
	});
	return unmatched;
}

/**
 * A set security key is not replaced by a restore: the remote storage it opens would stop
 * opening. So the file's hash is left out where this device has one, and so is a key in the
 * credentials that does not match it. A key restored to a device that has none is saved with a
 * hash of it, or it would not count as set.
 */
async function guardSecurityKey(incoming: StoredSetting[] | undefined, credentials: Credential[]) {
	const { securityKey, securityKeyHash } = DeviceSettingKeys;
	const isKey = (c: Credential) => c.store === 'device' && c.key === securityKey;
	const found = credentials.find(isKey);
	const value = found && 'value' in found ? parseJson(found.value) : undefined;
	const fileKey = typeof value === 'string' && value !== '' ? value : undefined;
	const local = await deviceSettings.get<SecurityKeyHash>(securityKeyHash);
	if (local) {
		const matches = fileKey !== undefined && (await matchesHash(fileKey, local));
		return {
			incoming: incoming?.filter((s) => s.key !== securityKeyHash),
			credentials: matches ? credentials : credentials.filter((c) => !isKey(c)),
			kept: fileKey !== undefined && !matches
		};
	}
	if (fileKey !== undefined) {
		const hash = JSON.stringify(await hashSecurityKey(fileKey));
		const others = incoming?.filter((s) => s.key !== securityKeyHash) ?? [];
		return {
			incoming: [...others, { key: securityKeyHash, value: hash }],
			credentials,
			kept: false
		};
	}
	return { incoming, credentials, kept: false };
}

/**
 * Restores the shared settings of a backup. A document that holds nothing, as on a new device or
 * after a destroy, takes the file's saved state with its history, so that a later sync knows the
 * file's values to be older and brings what changed since. Otherwise the values are written as
 * changes to this device's, and those the file does not have stay. A list (older files) is always
 * written as changes.
 */
async function restoreSharedSettings({ settings, settingsState }: BackupData) {
	const store = await getSettingsStore();
	if (settingsState && !(await store.hasHistory())) await store.importState(settingsState);
	else await store.put(settings!);
	await loadDisplaySettings();
}

/**
 * With `mayReplace`, a backup made on another device records that one as the device this one
 * replaces, and returns its ID.
 */
async function recordPredecessor(id: string, mayReplace: boolean): Promise<string | undefined> {
	const mine = await getDeviceId();
	if (!mayReplace || !id || id === mine) return undefined;
	await recordRestoredDevice(id);
	const { resetDeltaSyncRegistry } = await import('#lib/sync/deltaSyncRegistry');
	resetDeltaSyncRegistry();
	return id;
}
/**
 * The trusted devices of the backup that a restore adds now: those this device does not have,
 * except any that was evicted (here or in the backup).
 */
async function peersToAdd(section: PeersData): Promise<TrustedPeer[]> {
	const evicted = new Set(
		[...(await db.revocations.toArray()), ...section.revocations]
			.filter((r) => r.status === 'evicted')
			.map((r) => r.id)
	);
	const present = new Set((await db.peers.toArray()).map((p) => p.id));
	return section.peers.filter((peer) => {
		if (evicted.has(peer.id) || peer.legacyIds?.some((id) => evicted.has(id))) return false;
		if (present.has(peer.id)) return false;
		present.add(peer.id);
		return true;
	});
}

/** How many trusted devices restoring `data` would add now. */
export async function previewPeers(data: BackupData): Promise<number> {
	return data.peers ? (await peersToAdd(data.peers)).length : 0;
}

/** Adds what `peersToAdd` finds, and the tombstones. Existing records are not overwritten. */
async function restorePeers(section: PeersData) {
	await db.transaction('rw', db.peers, db.revocations, async () => {
		const added = await peersToAdd(section);

		const known = new Set((await db.revocations.toArray()).map((r) => r.id));
		await db.revocations.bulkAdd(section.revocations.filter((r) => !known.has(r.id)));

		// The file-sync baseline they speak of is not restored: pairing has to create it again.
		await db.peers.bulkAdd(
			added.map((p) => {
				const { fileSyncInitializedAt: _, ...peer } = p;
				return peer;
			})
		);
	});
}
