/**
 * Writes backup files, in the latest format only. What the format holds is described by its
 * reader (readers/v3.ts), how it is signed by signature.ts, and how a whole file is encrypted by
 * envelope.ts.
 */
import { ISODATEFORMAT, LONGTIMEFORMAT } from '#lib/constants';
import db from '#lib/data/db';
import { toBase64 } from '#lib/services/s3Crypto';
import { getReadyScxStore } from '#lib/services/scxService';
import { deviceSettings, settings } from '#lib/settings';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { getXactStore } from '#lib/storage/xactStoreRegistry';
import { getDeviceId } from '#lib/sync/ydocDevices';
import { formatDate } from '#lib/utils/dates';
import { encryptFile, type FileLock } from './envelope';
import {
	ALL_SECTIONS,
	type BackupSection,
	type DeviceData,
	type PeersData,
	type StoredSetting
} from './model';
import { CREDENTIAL_SETTINGS, PORTABLE_DEVICE_KEYS, type SettingStore } from './rules';
import { checkPassphrase, holdsSecret, secretId, stripSecrets } from './secrets';
import { signContent } from './signature';

export const BACKUP_VERSION = 3;

/** The parts of a backup that a history snapshot holds. */
export type DataSection = Extract<BackupSection, 'settings' | 'workingSet' | 'scx'>;

/** What a history snapshot says about itself. A restore does not need it. */
export interface SnapshotInfo {
	/** ISO time. */
	createdAt: string;
	/** The ID of the device that made it. */
	device: string;
	/** Why it was made (see services/history/history.ts). */
	reason: string;
	/** How many records of each it holds. */
	counts: Record<DataSection, number>;
}

/**
 * A history snapshot as it is saved: a backup of the given stores' states, gzipped. A store
 * without a state is left out.
 */
export async function encodeSnapshot(
	info: SnapshotInfo,
	states: Partial<Record<DataSection, Uint8Array>>
): Promise<Uint8Array<ArrayBuffer>> {
	const backup: BackupFile = { version: BACKUP_VERSION, snapshot: info };
	for (const [section, state] of Object.entries(states) as [DataSection, Uint8Array][]) {
		backup[section] = toBase64(state);
	}
	return compressBackup(await signContent(JSON.stringify(backup)));
}

interface BackupFile {
	version: number;
	/** When a saved file was made; a snapshot says it in `snapshot`. */
	createdAt?: string;
	snapshot?: SnapshotInfo;
	settings?: string;
	scx?: string;
	workingSet?: string;
	device?: DeviceData;
	withheld?: string[];
	peers?: PeersData;
	credentials?: Record<string, string>;
}

const byKey = (list: StoredSetting[]) => list.sort((a, b) => a.key.localeCompare(b.key));

export function getBackupFilename(encrypted = false, now = new Date()): string {
	// filename
	const date = formatDate(now, ISODATEFORMAT);
	const time = formatDate(now, LONGTIMEFORMAT);
	const filename = `cashier-backup_${date}_${time}.json.gz`;

	return encrypted ? `${filename}.enc` : filename;
}

export interface FileEncryption {
	/** The security key, or a passphrase chosen for the file. */
	passphrase: string;
	/** Which of the two it is, so that opening the file asks for the right one. */
	lock: FileLock;
}

export interface BackupOptions {
	/** What goes into the file, apart from the credentials. Everything when left out. */
	sections?: Exclude<BackupSection, 'credentials'>[];
	/** Set to include the credentials: all of them, whatever the sections. Needs `encryption`. */
	credentials?: boolean;
	/** Set to encrypt the whole file. */
	encryption?: FileEncryption;
}

/** Gzips a backup, which is how it is saved. */
export async function compressBackup(content: string): Promise<Uint8Array<ArrayBuffer>> {
	const stream = new Response(content).body!.pipeThrough(new CompressionStream('gzip'));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

export interface EncodedBackup {
	/** The backup as text, not compressed. When `encrypted`, it must not leave the device. */
	content: string;
	/** What is saved: gzipped, then encrypted if that was asked for. */
	bytes: Uint8Array<ArrayBuffer>;
	encrypted: boolean;
}

export async function encodeBackup(options: BackupOptions = {}): Promise<EncodedBackup> {
	const content = await createBackup(options);
	const compressed = await compressBackup(content);
	const { encryption } = options;
	if (!encryption) return { content, bytes: compressed, encrypted: false };
	const bytes = await encryptFile(compressed, encryption.passphrase, encryption.lock);
	return { content, bytes, encrypted: true };
}

/**
 * Generates backup file and sends it via download.
 */
export async function createBackupFile(filename: string, options?: BackupOptions) {
	const { bytes, encrypted } = await encodeBackup(options);
	const type = encrypted ? 'application/octet-stream' : 'application/gzip';

	downloadFile(new Blob([bytes], { type }), filename);
}

/** Every setting that holds a secret, whole and as stored, by `secretId`. */
async function collectCredentials() {
	const tables: Record<SettingStore, StoredSetting[]> = {
		settings: (await settings.getAllWithSecrets()) as StoredSetting[],
		device: (await deviceSettings.getAllWithSecrets()) as StoredSetting[]
	};
	const credentials: Record<string, string> = {};
	for (const setting of CREDENTIAL_SETTINGS) {
		const stored = tables[setting.store].find((s) => s.key === setting.key);
		if (!stored || !holdsSecret(stored.value, setting)) continue;
		credentials[secretId(setting)] = stored.value;
	}
	return credentials;
}

/**
 * Create backup content as text, not compressed or encrypted yet; `encodeBackup` makes the file.
 * With `credentials`, the text holds them readable.
 *
 * The device's own signing key is never in the file: it is not extractable by design, so a
 * restored device is a new device (see "The device a backup was made on" in doc/backup.md).
 * @returns Text containing the backup content.
 */
export async function createBackup(options: BackupOptions = {}) {
	const sections = new Set<BackupSection>(options.sections ?? ALL_SECTIONS);
	// Checked first, and even when there are no credentials to protect.
	if (options.encryption) checkPassphrase(options.encryption.passphrase);
	else if (options.credentials) throw new Error('A file with credentials has to be encrypted');
	const withheld: string[] = [];
	const stripped = { secrets: {}, withheld };
	const backup: BackupFile = { version: BACKUP_VERSION };

	if (sections.has('settings')) {
		backup.settings = toBase64(await (await getSettingsStore()).exportState());
	}
	if (sections.has('scx')) {
		backup.scx = toBase64(await (await getReadyScxStore()).exportState());
	}
	if (sections.has('workingSet')) {
		backup.workingSet = toBase64(await (await getXactStore()).exportState());
	}
	if (sections.has('device')) {
		const all = (await deviceSettings.getAllWithSecrets()) as StoredSetting[];
		const portable = all.filter((s) => PORTABLE_DEVICE_KEYS.includes(s.key));
		backup.device = {
			id: await getDeviceId(),
			settings: byKey(stripSecrets(portable, 'device', stripped))
		};
		backup.peers = {
			peers: await db.peers.toArray(),
			revocations: await db.revocations.toArray()
		};
	}
	if (withheld.length > 0) backup.withheld = withheld;
	if (options.credentials) {
		const credentials = await collectCredentials();
		if (Object.keys(credentials).length > 0) backup.credentials = credentials;
	}

	// Such a file would be refused on restore: only the credentials were chosen, and there are none.
	if (Object.keys(backup).length === 1) throw new Error('There is nothing to back up');

	backup.createdAt = new Date().toISOString();

	return signContent(JSON.stringify(backup));
}

function downloadFile(blob: Blob, fileName: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = fileName;

	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);

	// Clean up
	setTimeout(() => {
		URL.revokeObjectURL(url);
	}, 1500);
}
