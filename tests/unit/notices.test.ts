/* The entries of the notification bell, made from the current state (services/notices.ts). */
import { describe, expect, it, vi } from 'vitest';
import { buildNotices, emptySavedState, summarize, type NoticeState } from '#lib/services/notices';
import type { ChannelQueue } from '#lib/services/uploadQueue';
import { emptySnapshot, type ChannelSnapshot } from '#lib/sync/channel';

vi.mock('#lib/utils/notifier', () => ({
	default: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));

const queue = (over: Partial<ChannelQueue> = {}): ChannelQueue => ({
	waiting: [],
	snapshots: [],
	uploading: false,
	lastUpload: null,
	...over
});

const state = (over: Partial<NoticeState> = {}): NoticeState => ({
	...emptySavedState(),
	queue: { s3: queue(), webdav: queue() },
	channels: [],
	staleSync: null,
	ledgerErrors: 0,
	ledgerStale: false,
	updateAvailable: false,
	...over
});

const channel = (over: Partial<ChannelSnapshot>, id: 's3' | 'peer' = 's3') => ({
	id,
	label: id === 's3' ? 'S3' : 'P2P',
	href: `/sync/${id}`,
	snapshot: { ...emptySnapshot(), ...over }
});

const ids = (s: NoticeState) => buildNotices(s).map((n) => n.id);

describe('buildNotices', () => {
	it('has nothing to show when nothing is pending', () => {
		expect(summarize(buildNotices(state()))).toEqual({ total: 0, attention: 0, waiting: false });
	});

	it('shows waiting uploads with the arrow, without counting them', () => {
		const notices = buildNotices(
			state({ queue: { s3: queue({ snapshots: ['2026-01-01'] }), webdav: queue() } })
		);

		expect(notices).toMatchObject([
			{ id: 'upload|s3', level: 'upload', action: { label: 'Upload now' } }
		]);
		expect(summarize(notices)).toEqual({ total: 1, attention: 0, waiting: true });
	});

	it('shows a failed upload and what waits as one entry, which is counted', () => {
		const failed = queue({ snapshots: ['2026-01-01'], error: 'No access' });
		const notices = buildNotices(state({ queue: { s3: failed, webdav: queue() } }));

		expect(notices).toMatchObject([
			{ id: 'upload|s3', level: 'error', action: { label: 'Retry' } }
		]);
		expect(notices[0].detail).toContain('No access');
		expect(notices[0].detail).toContain('1 history snapshot waits');
		expect(summarize(notices)).toEqual({ total: 1, attention: 1, waiting: true });
	});

	it('shows a failed check and files to review', () => {
		expect(ids(state({ channels: [channel({ status: 'error', error: 'Offline' })] }))).toEqual([
			'channel-error|s3'
		]);

		const files = { upload: 0, download: 0, conflict: 2 };
		const notices = buildNotices(
			state({
				channels: [
					channel({ status: 'differs', pending: { upload: false, download: false, files } })
				]
			})
		);
		expect(notices).toMatchObject([
			{ id: 'conflicts|s3', title: 'S3: 2 Beancount files to review' }
		]);
	});

	it('mentions incoming changes without counting them, and not what only waits to be sent', () => {
		const incoming = state({
			channels: [channel({ status: 'differs', pending: { upload: false, download: true } })]
		});
		expect(summarize(buildNotices(incoming))).toMatchObject({ total: 1, attention: 0 });

		const outgoing = state({
			channels: [channel({ status: 'differs', pending: { upload: true, download: false } })]
		});
		expect(ids(outgoing)).toEqual([]);
	});

	it('shows files to review with a peer', () => {
		const peers = [
			{
				id: 't',
				persistentId: 'p',
				name: 'Phone',
				status: 'differs' as const,
				files: { pull: 0, conflict: 1 }
			}
		];
		expect(
			buildNotices(state({ channels: [channel({ status: 'differs', peers }, 'peer')] }))
		).toMatchObject([{ link: { href: '/sync/beancount?peer=p' } }]);
	});

	it('shows only unread removals and open introductions', () => {
		const removal = {
			id: 'a',
			status: 'evicted',
			seen: false,
			record: { revoked: 'a' },
			name: 'Old phone',
			fingerprint: 'AAAA',
			byName: 'Laptop'
		};
		const intro = {
			id: 'i',
			name: 'Tablet',
			status: 'pending',
			introducedBy: [{ name: 'Laptop' }]
		};
		const shown = state({
			revocations: [
				removal,
				// A legacy ID of the same device.
				{ ...removal, id: 'a-old' },
				{ ...removal, id: 'b', record: { revoked: 'b' }, seen: true }
			] as never,
			introductions: [intro, { ...intro, id: 'j', status: 'dismissed' }] as never
		});

		expect(ids(shown)).toEqual(['evictions', 'introduction|i']);
		expect(buildNotices(shown)[0].title).toBe('A device was removed');
	});

	it('shows being signed out until it is read', () => {
		const signedOut = { byName: 'Laptop', byFingerprint: '', seen: false } as never;
		expect(ids(state({ signedOut }))).toEqual(['signed-out']);
		expect(ids(state({ signedOut: { seen: true } as never }))).toEqual([]);
	});

	it('lets missing changes be dismissed unless later ones wait for them', () => {
		const entry = {
			remoteId: 'r',
			channel: 's3' as const,
			deviceId: 'abcdefgh',
			name: '',
			kinds: ['xacts' as const],
			waiting: false
		};
		const [done, waiting] = buildNotices(state({ missing: [entry, { ...entry, waiting: true }] }));

		expect(done.title).toBe('Changes of device abcdef are missing');
		expect(done.action?.act).toEqual({ type: 'dismiss-missing', entry });
		expect(waiting.action).toBeUndefined();
	});

	it('offers an app update without counting it', () => {
		const notices = buildNotices(state({ updateAvailable: true }));

		expect(notices).toMatchObject([{ id: 'app-update', action: { act: { type: 'update-app' } } }]);
		expect(summarize(notices)).toEqual({ total: 1, attention: 0, waiting: false });
	});

	it('shows the ledger, due transactions and an old sync, errors first', () => {
		expect(
			ids(state({ due: 2, ledgerErrors: 1, ledgerStale: true, staleSync: { lastSync: null } }))
		).toEqual(['ledger-errors', 'ledger-stale', 'due', 'stale-sync']);
	});
});
