/**
 * Automatic upload, which is sync and not a backup (see doc/backup.md; the names here predate that
 * distinction). It sends the changes in the shared settings, the working set and the scheduled
 * transactions to WebDAV and, when the S3 option is enabled, to the S3 bucket.
 *
 * Call `scheduleBackup()` after any write to the store. The upload is
 * debounced so rapid successive writes (e.g. sort + save) coalesce into one.
 * It runs in the background and reports the result with an app message. The WebDAV and S3
 * configuration pages show the time of the last one, from the `lastBackupTime` store.
 */

import { WebDavClient } from '#lib/utils/webdav';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import type { DocKind } from '#lib/sync/ydocDevices';
import { writable } from 'svelte/store';
import Notifier from '#lib/utils/notifier';

/** Shape of the webdavSettings device setting. */
export interface WebDavSettings {
	url: string;
	username: string;
	password: string;
}

/** Reactive timestamp of the most recent successful auto-backup (null = never). */
export const lastBackupTime = writable<Date | null>(null);

const DEBOUNCE_MS = 2000;

// Not `DOC_KINDS` from deltaSync.ts: its modules import this one.
const ALL_KINDS: DocKind[] = ['settings', 'xacts', 'scx'];

let debounceTimer: ReturnType<typeof setTimeout> | undefined;
/** Stores written since the last backup; only these are uploaded. */
const pendingKinds = new Set<DocKind>();

async function doBackup(kinds: DocKind[]): Promise<void> {
	await Promise.all([doWebDavBackup(kinds), doS3Backup(kinds)]);
}

/**
 * Back up to S3 when the S3 option is enabled in the settings and the bucket is configured.
 * Imported on demand: s3Sync pulls in the store registries, which import this module.
 */
async function doS3Backup(kinds: DocKind[]): Promise<void> {
	try {
		if (!(await deviceSettings.get<boolean>(DeviceSettingKeys.s3AutoBackup))) return;

		const { isSyncOptionEnabled } = await import('#lib/services/syncOptions.svelte');
		if (!(await isSyncOptionEnabled('s3'))) return;

		const { loadS3Config, isS3Configured } = await import('#lib/services/s3Config');
		const cfg = await loadS3Config();
		if (!isS3Configured(cfg) || !cfg.passphrase) return;

		if (!navigator.onLine) return;

		const { backupCrdtStores } = await import('#lib/services/s3CrdtSync');
		const notUploaded = await backupCrdtStores(cfg, kinds);
		if (notUploaded.length) throw new Error(notUploaded.map((l) => l.message).join('; '));
		lastBackupTime.set(new Date());
		Notifier.success(`${kindsLabel(kinds)} uploaded to S3`);
	} catch (err) {
		console.warn('[s3-auto-backup] error:', err);
		Notifier.error(`Upload to S3 failed: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/**
 * Uploads what changed in this device's stores since the last upload to WebDAV, as deltas (see
 * webdavDelta.ts). Resolves to the error messages (empty on success). Shared by the automatic
 * backup and the home-screen sync. Imported on demand: it pulls in the store registries, which
 * import this module.
 */
export async function uploadCrdtState(
	client: WebDavClient,
	kinds: DocKind[] = ALL_KINDS
): Promise<string[]> {
	const { uploadCrdtState: upload } = await import('./webdavDelta');
	const errors = await upload(client, kinds);
	if (!errors.length) lastBackupTime.set(new Date());
	return errors;
}

const KIND_LABELS: Record<DocKind, string> = {
	settings: 'shared settings',
	xacts: 'working set',
	scx: 'scheduled transactions'
};

/** "Shared settings, working set and scheduled transactions", for those of `kinds`. */
function kindsLabel(kinds: DocKind[]): string {
	const names = ALL_KINDS.filter((kind) => kinds.includes(kind)).map((kind) => KIND_LABELS[kind]);
	const text =
		names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
	return text.charAt(0).toUpperCase() + text.slice(1);
}

async function doWebDavBackup(kinds: DocKind[]): Promise<void> {
	const enabled = await deviceSettings.get<boolean>(DeviceSettingKeys.webdavAutoBackup);
	if (!enabled) return;

	// The option must also be switched on in the sync settings.
	const { isSyncOptionEnabled } = await import('#lib/services/syncOptions.svelte');
	if (!(await isSyncOptionEnabled('webdav'))) return;

	const cfg = await deviceSettings.get<WebDavSettings>(DeviceSettingKeys.webdavSettings);
	if (!cfg?.url) return;

	if (!navigator.onLine) return;

	const client = new WebDavClient(cfg.url, cfg.username, cfg.password);
	const errors = await uploadCrdtState(client, kinds);
	if (errors.length) {
		console.warn('[webdav-auto-backup] upload failed:', errors);
		Notifier.error(`Upload to WebDAV failed: ${errors.join('; ')}`);
	} else {
		Notifier.success(`${kindsLabel(kinds)} uploaded to WebDAV`);
	}
}

/**
 * Schedule a background upload of the given store (the one just written) to WebDAV and S3.
 * Debounced — multiple calls within 2 s coalesce into one upload of the stores written.
 * Fire-and-forget: never throws, never blocks the caller.
 */
export function scheduleBackup(kind: DocKind): void {
	pendingKinds.add(kind);
	clearTimeout(debounceTimer);
	debounceTimer = setTimeout(() => {
		const kinds = [...pendingKinds];
		pendingKinds.clear();
		void doBackup(kinds);
	}, DEBOUNCE_MS);
}
