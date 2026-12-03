/**
 * The entries of the notification bell (doc/backup.md#notifications). They are made from the
 * current state, so an entry is gone once what it says is resolved. Only what is merely news, such
 * as a removal, is dismissed by the user.
 */
import type { MissingChanges } from '#lib/services/missingChanges';
import type { PendingCleanUp } from '#lib/services/removal';
import type { SignedOut } from '#lib/services/signOut';
import {
	UPLOAD_CHANNELS,
	waitingCount,
	waitingText,
	type ChannelQueue,
	type UploadChannel
} from '#lib/services/uploadQueue';
import type { PendingIntroduction, Revocation } from '#lib/data/model';
import type { ChannelId, ChannelSnapshot } from '#lib/sync/channel';
import type { DocKind } from '#lib/sync/ydocDevices';

/** `info` is not counted by the badge; `upload` waits to be sent and shows the up arrow. */
export type NoticeLevel = 'error' | 'warning' | 'info' | 'upload';

export type NoticeAct =
	| { type: 'upload'; channel: UploadChannel }
	| { type: 'reload-ledger' }
	| { type: 'update-app' }
	| { type: 'dismiss-signed-out' }
	| { type: 'dismiss-evictions' }
	| { type: 'dismiss-missing'; entry: MissingChanges };

export interface Notice {
	id: string;
	level: NoticeLevel;
	title: string;
	detail?: string;
	/** Where it can be looked at or resolved. */
	link?: { href: string; label: string };
	action?: { label: string; act: NoticeAct; busy?: boolean };
}

export interface NoticeChannel {
	id: ChannelId;
	label: string;
	href: string;
	snapshot: ChannelSnapshot;
}

/** What is saved on this device; read again when something may have changed. */
export interface SavedNoticeState {
	signedOut: SignedOut | null;
	/** Removals of devices, in every status. */
	revocations: Revocation[];
	introductions: PendingIntroduction[];
	missing: MissingChanges[];
	pendingRemovals: PendingCleanUp[];
	/** Scheduled transactions due today or earlier. */
	due: number;
}

export interface NoticeState extends SavedNoticeState {
	queue: Record<UploadChannel, ChannelQueue>;
	/** The enabled channels. */
	channels: NoticeChannel[];
	/** Set when nothing has synced for longer than the user allows. */
	staleSync: { lastSync: string | null } | null;
	/** Validation errors of the ledger. */
	ledgerErrors: number;
	ledgerStale: boolean;
	/** A new version of the app is installed and waits for a reload. */
	updateAvailable: boolean;
}

export const emptySavedState = (): SavedNoticeState => ({
	signedOut: null,
	revocations: [],
	introductions: [],
	missing: [],
	pendingRemovals: [],
	due: 0
});

const UPLOAD_LABELS: Record<UploadChannel, string> = { s3: 'S3', webdav: 'WebDAV' };
const KIND_LABELS: Record<DocKind, string> = {
	settings: 'shared settings',
	xacts: 'working set',
	scx: 'scheduled transactions'
};
const STORAGE_LABELS = { webdav: 'WebDAV folder', s3: 'S3 bucket' };

const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function deviceNotices(state: NoticeState): Notice[] {
	const out: Notice[] = [];
	const { signedOut } = state;
	if (signedOut && !signedOut.seen) {
		const by = [signedOut.byName || 'a device', signedOut.byFingerprint].filter(Boolean);
		out.push({
			id: 'signed-out',
			level: 'error',
			title: 'This device was removed',
			detail: `Removed by ${by.join(' · ')}. Its saved credentials, the security key and the sync group were removed. Your data stays. To use it again, enter the secrets again, and approve it on your other devices.`,
			action: { label: 'Dismiss', act: { type: 'dismiss-signed-out' } }
		});
	}

	const removed = state.revocations.filter(
		(r) => r.status === 'evicted' && !r.seen && r.id === r.record.revoked
	);
	if (removed.length) {
		out.push({
			id: 'evictions',
			level: 'warning',
			title:
				removed.length === 1 ? 'A device was removed' : `${removed.length} devices were removed`,
			detail: removed
				.map((r, i) => {
					const line = `${[r.name || 'A device', r.fingerprint].filter(Boolean).join(' · ')}, removed by ${r.byName || 'a device'}. No longer trusted.`;
					return removed.length === 1 ? line : `${i + 1}. ${line}`;
				})
				.join('\n'),
			link: { href: '/sync/devices', label: 'Devices' },
			action: { label: 'Dismiss', act: { type: 'dismiss-evictions' } }
		});
	}

	for (const intro of state.introductions.filter((i) => i.status === 'pending')) {
		out.push({
			id: `introduction|${intro.id}`,
			level: 'warning',
			title: `${intro.name} waits for your approval`,
			detail: `Introduced by ${intro.introducedBy.map((b) => b.name).join(', ')}.`,
			link: { href: '/sync/peer', label: 'Review' }
		});
	}

	if (state.pendingRemovals.length) {
		const names = state.pendingRemovals.map((p) => p.name || `device ${p.device.slice(0, 6)}`);
		out.push({
			id: 'pending-removals',
			level: 'warning',
			title: 'Data of removed devices is still to be deleted',
			detail: names.join(', '),
			link: { href: '/sync/devices', label: 'Devices' }
		});
	}
	return out;
}

function missingNotices(missing: MissingChanges[]): Notice[] {
	return missing.map((entry) => ({
		id: `missing|${entry.remoteId}|${entry.deviceId}|${entry.waiting}`,
		level: 'warning',
		title: `Changes of ${entry.name || `device ${entry.deviceId.slice(0, 6)}`} are missing`,
		detail: `Some of its changes are not in the ${STORAGE_LABELS[entry.channel]} (${entry.kinds.map((k) => KIND_LABELS[k]).join(', ')}). ${entry.waiting ? 'Later changes cannot be applied without them.' : 'Everything else is merged.'} Run Sync now on that device, then here.`,
		link: { href: `/sync/${entry.channel}`, label: 'Open' },
		action: entry.waiting
			? undefined
			: { label: 'Dismiss', act: { type: 'dismiss-missing', entry } }
	}));
}

/** A failed upload is one entry with what still waits; otherwise what waits is an entry. */
function uploadNotices(queue: NoticeState['queue']): Notice[] {
	const out: Notice[] = [];
	for (const channel of UPLOAD_CHANNELS) {
		const own = queue[channel];
		const waiting = waitingCount(own) ? waitingText(own) : '';
		if (!own.error && !waiting) continue;
		const label = UPLOAD_LABELS[channel];
		out.push({
			id: `upload|${channel}`,
			level: own.error ? 'error' : 'upload',
			title: own.error ? `Upload to ${label} failed` : `Waiting for ${label}`,
			detail: [own.error, waiting].filter(Boolean).join(' — '),
			link: { href: `/sync/${channel}`, label: 'Preview' },
			action: {
				label: own.uploading ? 'Uploading…' : own.error ? 'Retry' : 'Upload now',
				act: { type: 'upload', channel },
				busy: own.uploading
			}
		});
	}
	return out;
}

/** What the last check or sync of each channel found, in this session. */
function channelNotices(channels: NoticeChannel[]): Notice[] {
	const out: Notice[] = [];
	for (const { id, label, href, snapshot } of channels) {
		if (snapshot.status === 'error') {
			out.push({
				id: `channel-error|${id}`,
				level: 'error',
				title: `${label}: check or sync failed`,
				detail: snapshot.error,
				link: { href, label: 'Open' }
			});
			continue;
		}
		if (snapshot.status !== 'differs') continue;

		let toReview = 0;
		const conflicts = snapshot.pending?.files?.conflict ?? 0;
		if (conflicts) {
			toReview += conflicts;
			out.push({
				id: `conflicts|${id}`,
				level: 'warning',
				title: `${label}: ${counted(conflicts, 'Beancount file')} to review`,
				link: { href, label: 'Review' }
			});
		}
		for (const peer of snapshot.peers ?? []) {
			const own = peer.files?.conflict ?? 0;
			if (!own) continue;
			toReview += own;
			out.push({
				id: `conflicts|${id}|${peer.id}`,
				level: 'warning',
				title: `${peer.name}: ${counted(own, 'Beancount file')} to review`,
				link: { href: `/sync/beancount?peer=${peer.persistentId}`, label: 'Review' }
			});
		}

		// What only waits to be uploaded has its own entry, from the upload queue.
		const incoming = !!snapshot.pending?.download || !!snapshot.pending?.files?.download;
		if (incoming || (id === 'peer' && !toReview)) {
			out.push({
				id: `differs|${id}`,
				level: 'info',
				title: `${label} has changes to sync`,
				link: { href, label: 'Open' }
			});
		}
	}
	return out;
}

function ledgerNotices(state: NoticeState): Notice[] {
	const out: Notice[] = [];
	if (state.ledgerErrors) {
		out.push({
			id: 'ledger-errors',
			level: 'error',
			title: `The ledger has ${counted(state.ledgerErrors, 'validation error')}`,
			link: { href: '/util/validation', label: 'Show' }
		});
	}
	if (state.ledgerStale) {
		out.push({
			id: 'ledger-stale',
			level: 'warning',
			title: 'Ledger files have changed',
			detail: 'Reload to update the ledger and rebuild the cache.',
			action: { label: 'Reload', act: { type: 'reload-ledger' } }
		});
	}
	return out;
}

const ORDER: Record<NoticeLevel, number> = { error: 0, warning: 1, upload: 2, info: 3 };

/** The entries, the most pressing first. */
export function buildNotices(state: NoticeState): Notice[] {
	const out = [
		...deviceNotices(state),
		...uploadNotices(state.queue),
		...channelNotices(state.channels),
		...missingNotices(state.missing),
		...ledgerNotices(state)
	];
	if (state.due) {
		out.push({
			id: 'due',
			level: 'warning',
			title: `${counted(state.due, 'scheduled transaction is', 'scheduled transactions are')} due`,
			link: { href: '/scheduled-xacts', label: 'Show' }
		});
	}
	if (state.staleSync) {
		const { lastSync } = state.staleSync;
		out.push({
			id: 'stale-sync',
			level: 'warning',
			title: lastSync ? `Your data was last synced ${lastSync}` : 'No sync is recorded',
			detail: 'Check a channel to see where you stand.',
			link: { href: '/sync', label: 'Sync' }
		});
	}
	if (state.updateAvailable) {
		// Not counted: it can wait until the user is done with what they are doing.
		out.push({
			id: 'app-update',
			level: 'info',
			title: 'A new version of Cashier is ready',
			detail: 'Reload to update, when it suits you.',
			action: { label: 'Reload', act: { type: 'update-app' } }
		});
	}
	return out.sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}

export const summarize = (notices: Notice[]) => ({
	total: notices.length,
	attention: notices.filter((n) => n.level === 'error' || n.level === 'warning').length,
	waiting: notices.some((n) => n.action?.act.type === 'upload')
});
