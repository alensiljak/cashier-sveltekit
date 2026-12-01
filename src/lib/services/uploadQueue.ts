/**
 * The upload queue of the channels that keep files, S3 and WebDAV (see
 * doc/backup.md#upload-queue). It covers the shared settings, the working set, the scheduled
 * transactions and the history snapshots, not the Beancount files.
 *
 * What waits of the changes is what delta sync has saved for each folder (its outbox), so it
 * survives closing the app. This module decides when it is sent: some time after the last change,
 * when the app is left, when the connection returns, when the app starts, and again after a
 * failure. Each channel has its own switch for these automatic uploads; `flush` with `manual` is
 * **Upload now**. History snapshots wait too, but only **Upload now** sends them.
 *
 * Everything that opens a store is imported on demand: the store modules import this one.
 */
import { get, writable } from 'svelte/store';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import Notifier from '#lib/utils/notifier';
import type { DocKind } from '#lib/sync/ydocDevices';
// Types only: these modules pull in the store registries, which import this one.
import type { WaitingStore } from '#lib/services/folder/crdtSync';
import type { Folder } from '#lib/services/folder/storage';
import type { SyncLine } from '#lib/services/folder/fileSession';

export type UploadChannel = 's3' | 'webdav';

export const UPLOAD_CHANNELS: readonly UploadChannel[] = ['webdav', 's3'];

const LABELS: Record<UploadChannel, string> = { s3: 'S3', webdav: 'WebDAV' };

const AUTO_KEYS = {
	s3: DeviceSettingKeys.s3AutoUpload,
	webdav: DeviceSettingKeys.webdavAutoUpload
} as const;

/** Minutes between the last change and the automatic upload. */
export const DEFAULT_UPLOAD_DELAY_MINUTES = 2;
/** Even "right away" waits for writes that follow each other, such as a sort and a save. */
const MIN_DELAY_MS = 2000;
/** How soon after a change the waiting changes are counted again. */
const REFRESH_DELAY_MS = 500;
/** After a failed automatic upload. The last one repeats. */
export const RETRY_DELAYS_MS = [1, 5, 15, 30].map((minutes) => minutes * 60_000);
/** A failure offers to try again, so it stays longer than other messages. */
const FAILURE_NOTICE_MS = 10_000;

export interface ChannelQueue {
	/** What waits to be uploaded, per store; empty when nothing does. */
	waiting: WaitingStore[];
	/** History snapshots that were not uploaded, by when each was made, oldest first. */
	snapshots: string[];
	uploading: boolean;
	/** Why the last upload failed, until one succeeds or nothing waits. */
	error?: string;
	/** The last upload from the queue, since the app was started. */
	lastUpload: Date | null;
}

const emptyQueue = (): ChannelQueue => ({
	waiting: [],
	snapshots: [],
	uploading: false,
	lastUpload: null
});

const emptyQueues = (): Record<UploadChannel, ChannelQueue> => ({
	s3: emptyQueue(),
	webdav: emptyQueue()
});

export const uploadQueue = writable(emptyQueues());

function patch(channel: UploadChannel, change: Partial<ChannelQueue>): void {
	uploadQueue.update((all) => ({ ...all, [channel]: { ...all[channel], ...change } }));
}

/** How many changes wait. A store that has something to send without a record to show counts as one. */
const changeCount = (waiting: WaitingStore[]): number =>
	waiting.reduce((n, store) => n + Math.max(store.changes.length, 1), 0);

/** How many changes and history snapshots wait. */
export const waitingCount = (queue: ChannelQueue): number =>
	changeCount(queue.waiting) + queue.snapshots.length;

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const snapshotsLabel = (n: number) => counted(n, 'history snapshot');

/** "2 changes and 1 history snapshot wait to be uploaded." */
export function waitingText(queue: ChannelQueue): string {
	const changes = changeCount(queue.waiting);
	const snapshots = queue.snapshots.length;
	const parts = [
		changes ? counted(changes, 'change') : '',
		snapshots ? snapshotsLabel(snapshots) : ''
	].filter(Boolean);
	return `${parts.join(' and ')} ${changes + snapshots === 1 ? 'waits' : 'wait'} to be uploaded.`;
}

export async function uploadDelayMinutes(): Promise<number> {
	const minutes = await deviceSettings.get<number>(DeviceSettingKeys.uploadDelayMinutes);
	return typeof minutes === 'number' && minutes >= 0 ? minutes : DEFAULT_UPLOAD_DELAY_MINUTES;
}

export const isAutoUpload = async (channel: UploadChannel): Promise<boolean> =>
	!!(await deviceSettings.get<boolean>(AUTO_KEYS[channel]));

export async function setAutoUpload(channel: UploadChannel, on: boolean): Promise<void> {
	await deviceSettings.set(AUTO_KEYS[channel], on);
	clearRetry(channel);
	// What waits already goes the usual way.
	if (on) scheduleUpload();
}

/** The channel's folder, when its sync option is on and it has a connection. */
async function activeFolder(channel: UploadChannel): Promise<Folder | null> {
	const { isSyncOptionEnabled } = await import('#lib/services/syncOptions.svelte');
	if (!(await isSyncOptionEnabled(channel))) return null;
	const { configuredFolders } = await import('#lib/services/folder/folders');
	return (await configuredFolders()).find((f) => f.channel === channel) ?? null;
}

async function countWaiting(folder: Folder): Promise<WaitingStore[]> {
	const { waitingFor } = await import('#lib/services/folder/crdtSync');
	return waitingFor(folder.id);
}

/** A removal that cannot be looked at must not stop the changes from being uploaded either. */
async function cleanUpRemovals(folder: Folder): Promise<void> {
	try {
		const removal = await import('#lib/services/removal');
		await removal.cleanUpRemovals(folder);
	} catch (e) {
		console.warn('[upload-queue] Could not clean up after a removed device:', e);
	}
}

/** A history that cannot be read must not stop the changes from being uploaded. */
async function listWaitingSnapshots(folder: Folder): Promise<string[]> {
	try {
		const { waitingSnapshots } = await import('#lib/services/history/copies');
		return (await waitingSnapshots(folder.id)).map((s) => s.createdAt);
	} catch (e) {
		console.warn('[upload-queue] Could not look at the history:', e);
		return [];
	}
}

/** Looks again at which snapshots wait, without touching the stores. */
async function refreshSnapshots(channel: UploadChannel): Promise<void> {
	try {
		const folder = await activeFolder(channel);
		patch(channel, { snapshots: folder ? await listWaitingSnapshots(folder) : [] });
	} catch (e) {
		console.warn(`[upload-queue] Could not look at what waits for ${LABELS[channel]}:`, e);
	}
}

/** Looks again at what waits for a channel. Needs no connection. */
export async function refreshWaiting(channel: UploadChannel): Promise<void> {
	try {
		const folder = await activeFolder(channel);
		patch(channel, {
			waiting: folder ? await countWaiting(folder) : [],
			snapshots: folder ? await listWaitingSnapshots(folder) : []
		});
	} catch (e) {
		console.warn(`[upload-queue] Could not look at what waits for ${LABELS[channel]}:`, e);
	}
}

export const refreshAllWaiting = async (): Promise<void> => {
	await Promise.all(UPLOAD_CHANNELS.map(refreshWaiting));
};

// --- retries ---

const retries = new Map<
	UploadChannel,
	{ attempt: number; timer?: ReturnType<typeof setTimeout> }
>();

function clearRetry(channel: UploadChannel): void {
	clearTimeout(retries.get(channel)?.timer);
	retries.delete(channel);
}

function retryLater(channel: UploadChannel): void {
	const attempt = retries.get(channel)?.attempt ?? 0;
	clearTimeout(retries.get(channel)?.timer);
	const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
	retries.set(channel, {
		attempt: attempt + 1,
		timer: setTimeout(() => void flush(channel), delay)
	});
}

// --- uploading ---

const KIND_LABELS: Record<DocKind, string> = {
	settings: 'shared settings',
	xacts: 'working set',
	scx: 'scheduled transactions'
};

/** "Shared settings, working set and 2 history snapshots", for what was uploaded. */
function uploadedLabel(kinds: DocKind[], snapshots: number): string {
	const names = kinds.map((kind) => KIND_LABELS[kind]);
	if (snapshots) names.push(snapshotsLabel(snapshots));
	const text =
		names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '');
	return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Records a failed upload. `canRetry` is false when the user has to do something first, which
 * trying again on a timer would not change.
 */
function failed(
	channel: UploadChannel,
	messages: string[],
	{ manual, auto, canRetry }: { manual: boolean; auto: boolean; canRetry: boolean }
): void {
	const error = messages.join('; ');
	console.warn(`[upload-queue] Upload to ${LABELS[channel]} failed:`, messages);
	// The retries that follow a failure say nothing new.
	const repeated = !manual && !!retries.get(channel);
	patch(channel, { error });
	if (auto && canRetry) retryLater(channel);
	else clearRetry(channel);
	if (!repeated) {
		Notifier.error(
			`Upload to ${LABELS[channel]} failed: ${error}`,
			{ label: 'Retry', onclick: () => void flush(channel, { manual: true }) },
			FAILURE_NOTICE_MS
		);
	}
}

async function run(channel: UploadChannel, manual: boolean): Promise<string[]> {
	let auto = false;
	try {
		const folder = await activeFolder(channel);
		if (!folder) {
			clearRetry(channel);
			patch(channel, { waiting: [], snapshots: [], error: undefined });
			return [];
		}
		auto = await isAutoUpload(channel);
		// Cleaning up after a removed device was asked for, so it goes also without automatic upload.
		if (navigator.onLine) await cleanUpRemovals(folder);
		const waiting = await countWaiting(folder);
		const snapshots = await listWaitingSnapshots(folder);
		patch(channel, { waiting, snapshots });
		if (!waiting.length && !snapshots.length) {
			clearRetry(channel);
			patch(channel, { error: undefined });
			return [];
		}
		// Snapshots are never uploaded automatically: without a change, there is nothing to do.
		if (!manual && (!auto || !waiting.length)) {
			if (!waiting.length) clearRetry(channel);
			return [];
		}
		// The return of the connection starts the next attempt.
		if (!navigator.onLine) {
			if (!manual) return [];
			const offline = ['This device is offline'];
			failed(channel, offline, { manual, auto, canRetry: true });
			return offline;
		}

		patch(channel, { uploading: true });
		const { openFolder } = await import('#lib/services/folder/storage');
		// Fails here, as itself, when the user has to decide something about the storage first.
		await openFolder(folder);
		const { kindOf, uploadStores } = await import('#lib/services/folder/crdtSync');
		const kinds = waiting.map((store) => store.kind);
		const notUploaded = await uploadStores(folder, kinds);

		const stayed = new Set(notUploaded.map((l) => kindOf(l.item as Parameters<typeof kindOf>[0])));
		const uploaded = kinds.filter((kind) => !stayed.has(kind));

		let copies: SyncLine[] = [];
		if (manual && snapshots.length) {
			const { copySnapshots } = await import('#lib/services/history/copies');
			copies = await copySnapshots(folder);
		}
		const copied = copies.filter((l) => l.outcome === 'uploaded').length;

		if (uploaded.length || copied) {
			patch(channel, { lastUpload: new Date() });
			Notifier.success(`${uploadedLabel(uploaded, copied)} uploaded to ${LABELS[channel]}`);
		}
		const problems = [...notUploaded, ...copies.filter((l) => l.outcome === 'error')];
		if (!problems.length) {
			clearRetry(channel);
			patch(channel, { error: undefined });
			return [];
		}
		const messages = [...new Set(problems.map((l) => l.message ?? l.path))];
		// A timer retries only changes, as it would not upload a snapshot.
		const canRetry = notUploaded.some((l) => !l.held && !l.signedOut);
		failed(channel, messages, { manual, auto, canRetry });
		return messages;
	} catch (e) {
		const message = e instanceof Error ? e.message : String(e);
		const { StorageError } = await import('#lib/services/folder/storage');
		const { SignedOutError } = await import('#lib/services/signOut');
		const canRetry = !(e instanceof StorageError || e instanceof SignedOutError);
		failed(channel, [message], { manual, auto, canRetry });
		return [message];
	} finally {
		patch(channel, { uploading: false });
		if (waitingCount(get(uploadQueue)[channel])) await refreshWaiting(channel);
	}
}

const running = new Map<UploadChannel, Promise<string[]>>();

/**
 * Uploads what waits for a channel, if it is due: always with `manual`, otherwise only when the
 * channel uploads automatically. One at a time for each channel. Never throws.
 *
 * @returns What went wrong, as messages.
 */
export function flush(
	channel: UploadChannel,
	{ manual = false }: { manual?: boolean } = {}
): Promise<string[]> {
	const current = running.get(channel);
	if (current) return current.then(() => flush(channel, { manual }));
	const next = run(channel, manual).finally(() => running.delete(channel));
	running.set(channel, next);
	return next;
}

export const flushAll = async (): Promise<void> => {
	await Promise.all(UPLOAD_CHANNELS.map((channel) => flush(channel)));
};

// --- when ---

let uploadTimer: ReturnType<typeof setTimeout> | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;
let changes = 0;

/**
 * Call after any change to a synced store. The upload follows the last change by the set delay.
 * Fire-and-forget: never throws, never blocks the caller.
 */
export function scheduleUpload(): void {
	const change = ++changes;
	clearTimeout(uploadTimer);
	clearTimeout(refreshTimer);
	refreshTimer = setTimeout(() => void refreshAllWaiting(), REFRESH_DELAY_MS);
	void uploadDelayMinutes()
		.catch(() => DEFAULT_UPLOAD_DELAY_MINUTES)
		.then((minutes) => {
			// A later change starts the delay anew.
			if (change !== changes) return;
			uploadTimer = setTimeout(() => void flushAll(), Math.max(MIN_DELAY_MS, minutes * 60_000));
		});
}

/**
 * Tries an upload now, and from now on when the app is left and when the connection returns. A
 * phone may not let the upload on leaving finish; what waits then goes at the next of these.
 *
 * @returns Stops listening.
 */
export function startUploadQueue(): () => void {
	const attempt = () => void flushAll();
	const onVisibility = () => {
		if (document.visibilityState === 'hidden') attempt();
	};
	window.addEventListener('online', attempt);
	window.addEventListener('pagehide', attempt);
	document.addEventListener('visibilitychange', onVisibility);
	attempt();

	// A new snapshot is shown as waiting; it is not uploaded.
	let stopped = false;
	let unwatch: (() => void) | undefined;
	void import('#lib/services/history/history')
		.then(({ onSnapshotSaved }) => {
			if (stopped) return;
			unwatch = onSnapshotSaved(() => void Promise.all(UPLOAD_CHANNELS.map(refreshSnapshots)));
		})
		.catch((e) => console.warn('[upload-queue] Could not watch the history:', e));

	return () => {
		stopped = true;
		unwatch?.();
		window.removeEventListener('online', attempt);
		window.removeEventListener('pagehide', attempt);
		document.removeEventListener('visibilitychange', onVisibility);
	};
}

/** Drops the timers and what is known about the queues; for tests. */
export function resetUploadQueue(): void {
	changes++;
	clearTimeout(uploadTimer);
	clearTimeout(refreshTimer);
	for (const channel of UPLOAD_CHANNELS) clearRetry(channel);
	uploadQueue.set(emptyQueues());
}
