/*
	Sync hub tests — the cached channel state (SyncHub) and the pure staleness rules (channel.ts),
	with fake channels, so no network, services or storage are involved.
*/

import {
	DEFAULT_STALE_MS,
	compareHashes,
	emptySnapshot,
	formatAge,
	isStale,
	newestSync,
	overallState,
	peerStatus,
	type ChannelCheck,
	type ChannelSnapshot,
	type PeerDetail,
	type SyncChannel
} from '#lib/sync/channel';
import { SyncHub } from '#lib/sync/syncHub.svelte';
import { assert, describe, test } from 'vitest';

const NOW = new Date('2026-11-13T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

const snap = (over: Partial<ChannelSnapshot>): ChannelSnapshot => ({ ...emptySnapshot(), ...over });

describe('isStale', () => {
	test('unknown is stale', () => assert.isTrue(isStale(null, NOW)));
	test('within the limit is fresh', () => assert.isFalse(isStale(daysAgo(6), NOW)));
	test('beyond the limit is stale', () => assert.isTrue(isStale(daysAgo(8), NOW)));
	test('the limit is configurable', () => assert.isTrue(isStale(daysAgo(2), NOW, 86_400_000)));
	test('the default is a week', () => assert.equal(DEFAULT_STALE_MS, 7 * 86_400_000));
});

describe('overallState', () => {
	test('no channels', () => assert.equal(overallState([], NOW), 'none'));

	test('an error outranks everything', () => {
		assert.equal(
			overallState([snap({ status: 'differs' }), snap({ status: 'error' })], NOW),
			'error'
		);
	});

	test('changes to exchange need attention', () => {
		assert.equal(
			overallState([snap({ status: 'same' }), snap({ status: 'differs' })], NOW),
			'attention'
		);
	});

	test('confirmed in sync, or synced recently, is ok', () => {
		assert.equal(overallState([snap({ status: 'same' })], NOW), 'ok');
		assert.equal(overallState([snap({ lastSync: daysAgo(1) })], NOW), 'ok');
	});

	test('one fresh channel is enough', () => {
		assert.equal(
			overallState([snap({ lastSync: daysAgo(30) }), snap({ lastSync: daysAgo(1) })], NOW),
			'ok'
		);
	});

	test('nothing confirmed and nothing recent is stale', () => {
		assert.equal(overallState([snap({})], NOW), 'stale');
		assert.equal(overallState([snap({ lastSync: daysAgo(30) })], NOW), 'stale');
	});
});

test('newestSync', () => {
	assert.isNull(newestSync([snap({})]));
	assert.equal(
		newestSync([
			snap({ lastSync: daysAgo(3) }),
			snap({ lastSync: daysAgo(1) }),
			snap({})
		])?.getTime(),
		daysAgo(1).getTime()
	);
});

// ─── SyncHub ─────────────────────────────────────────────────────────────────

interface FakeOpts {
	enabled?: boolean;
	unavailable?: string | null;
	check?: () => Promise<'same' | 'differs' | ChannelCheck>;
	sync?: () => Promise<{ errors: string[]; merged: boolean; decisions?: number }>;
	lastSync?: () => Promise<Date | null>;
	applyPeerNotice?: SyncChannel['applyPeerNotice'];
}

function fake(id: SyncChannel['id'], o: FakeOpts = {}): SyncChannel & { calls: string[] } {
	const calls: string[] = [];
	return {
		id,
		label: id,
		href: `/${id}`,
		calls,
		isEnabled: () => o.enabled ?? true,
		unavailableReason: () => o.unavailable ?? null,
		check: async () => {
			calls.push('check');
			const r = await (o.check ?? (async () => 'same' as const))();
			return typeof r === 'string' ? { status: r } : r;
		},
		sync: async () => {
			calls.push('sync');
			const r = await (o.sync ?? (async () => ({ errors: [], merged: false })))();
			return { decisions: 0, ...r };
		},
		lastSync: o.lastSync,
		applyPeerNotice: o.applyPeerNotice
	};
}

function hub(channels: SyncChannel[], stored: Record<string, string> = {}) {
	const saved: Record<string, string>[] = [];
	let merged = 0;
	const h = new SyncHub(channels, {
		now: () => NOW,
		store: {
			load: async () => ({ ...stored, ...saved.at(-1) }),
			save: async (m) => void saved.push(m)
		},
		onMerged: async () => void merged++
	});
	return { h, saved, merged: () => merged };
}

describe('SyncHub', () => {
	test('starts unchecked and contacts nothing until asked', async () => {
		const a = fake('webdav');
		const { h } = hub([a]);
		await h.load();
		assert.equal(h.snapshotOf('webdav').status, 'unchecked');
		assert.deepEqual(a.calls, []);
	});

	test("load reads stored last-sync times, preferring the channel's own", async () => {
		const own = daysAgo(1);
		const { h } = hub([fake('webdav'), fake('s3', { lastSync: async () => own })], {
			webdav: daysAgo(2).toISOString(),
			s3: daysAgo(5).toISOString()
		});
		await h.load();
		assert.equal(h.snapshotOf('webdav').lastSync?.getTime(), daysAgo(2).getTime());
		assert.equal(h.snapshotOf('s3').lastSync?.getTime(), own.getTime());
		assert.isTrue(h.loaded);
	});

	test('only enabled channels count', () => {
		const { h } = hub([fake('webdav', { enabled: false }), fake('s3')]);
		assert.deepEqual(
			h.enabled.map((c) => c.id),
			['s3']
		);
	});

	test('check records the result and when', async () => {
		const { h } = hub([fake('s3', { check: async () => 'differs' })]);
		const s = await h.check('s3');
		assert.equal(s.status, 'differs');
		assert.equal(s.checkedAt?.getTime(), NOW.getTime());
	});

	test('check keeps the direction and per-device detail, and a sync clears them', async () => {
		const peers = [{ id: 'p1', name: 'Phone', status: 'differs' as const }];
		const { h } = hub([
			fake('s3', {
				check: async () => ({ status: 'differs', pending: { upload: true, download: false } })
			}),
			fake('peer', { check: async () => ({ status: 'differs', peers }) })
		]);
		await h.check('s3');
		await h.check('peer');
		assert.deepEqual(h.snapshotOf('s3').pending, { upload: true, download: false });
		assert.deepEqual(h.snapshotOf('peer').peers, peers);
		await h.sync('s3');
		assert.isUndefined(h.snapshotOf('s3').pending);
		assert.equal(h.snapshotOf('s3').status, 'same');
	});

	test('the stale period is a setting that load restores and overall obeys', async () => {
		const saved: number[] = [];
		const old = fake('webdav');
		const h = new SyncHub([old], {
			now: () => NOW,
			staleDays: { load: async () => 3, save: async (d) => void saved.push(d) }
		});
		await h.load();
		assert.equal(h.staleDays, 3);
		h['snapshots'].webdav = snap({ lastSync: daysAgo(5) });
		assert.equal(h.overall, 'stale');
		await h.setStaleDays(10);
		assert.equal(h.overall, 'ok');
		assert.deepEqual(saved, [10]);
		await h.setStaleDays(0);
		assert.equal(h.staleDays, 10);
	});

	test('a failed re-check drops the old detail', async () => {
		let fail = false;
		const { h } = hub([
			fake('s3', {
				check: async () => {
					if (fail) throw new Error('down');
					return { status: 'differs', pending: { upload: true, download: true } };
				}
			})
		]);
		await h.check('s3');
		fail = true;
		await h.check('s3');
		assert.isUndefined(h.snapshotOf('s3').pending);
	});

	test('a failed check is an error with its message', async () => {
		const { h } = hub([
			fake('s3', {
				check: async () => {
					throw new Error('bucket unreachable');
				}
			})
		]);
		const s = await h.check('s3');
		assert.equal(s.status, 'error');
		assert.equal(s.error, 'bucket unreachable');
	});

	test('a second check joins the one already running', async () => {
		let release!: () => void;
		const ch = fake('peer', {
			check: () => new Promise<'same'>((r) => (release = () => r('same')))
		});
		const { h } = hub([ch]);
		const first = h.check('peer');
		const second = h.check('peer');
		release();
		const [a, b] = await Promise.all([first, second]);
		assert.deepEqual(ch.calls, ['check'], 'the channel was contacted only once');
		assert.equal(a.status, 'same');
		assert.equal(b.status, 'same');
	});

	test('an unavailable channel is not contacted', async () => {
		const p = fake('peer', { unavailable: 'Peer sync is off' });
		const { h } = hub([p]);
		const s = await h.check('peer');
		assert.equal(s.status, 'error');
		assert.equal(s.error, 'Peer sync is off');
		assert.deepEqual(p.calls, []);
	});

	test('checkAll skips disabled and unavailable channels', async () => {
		const on = fake('webdav');
		const off = fake('s3', { enabled: false });
		const down = fake('peer', { unavailable: 'x' });
		const { h } = hub([on, off, down]);
		await h.checkAll();
		assert.deepEqual(on.calls, ['check']);
		assert.deepEqual(off.calls, []);
		assert.deepEqual(down.calls, []);
	});

	test('a successful sync marks the channel in sync and stores the time', async () => {
		const { h, saved, merged } = hub([fake('webdav')]);
		const r = await h.sync('webdav');
		assert.deepEqual(r, { ok: true, merged: false, decisions: 0, errors: [] });
		const s = h.snapshotOf('webdav');
		assert.equal(s.status, 'same');
		assert.equal(s.lastSync?.getTime(), NOW.getTime());
		assert.isFalse(s.busy);
		assert.deepEqual(saved, [{ webdav: NOW.toISOString() }]);
		assert.equal(merged(), 0);
	});

	test('files that wait for the user leave the channel not in sync, with the time stored', async () => {
		const { h, saved } = hub([
			fake('s3', { sync: async () => ({ errors: [], merged: false, decisions: 2 }) })
		]);
		const r = await h.sync('s3');
		assert.isTrue(r.ok);
		assert.equal(h.snapshotOf('s3').status, 'differs');
		assert.equal(h.snapshotOf('s3').pending?.files?.conflict, 2);
		assert.deepEqual(saved, [{ s3: NOW.toISOString() }]);
	});

	test('a sync that merged records reloads the ledger', async () => {
		const { h, merged } = hub([fake('s3', { sync: async () => ({ errors: [], merged: true }) })]);
		const r = await h.sync('s3');
		assert.isTrue(r.merged);
		assert.equal(merged(), 1);
	});

	test('per-item errors fail the sync and do not store a time', async () => {
		const { h, saved } = hub([
			fake('s3', { sync: async () => ({ errors: ['one', 'two'], merged: false }) })
		]);
		const r = await h.sync('s3');
		assert.isFalse(r.ok);
		assert.deepEqual(r.errors, ['one', 'two']);
		assert.equal(h.snapshotOf('s3').status, 'error');
		assert.equal(h.snapshotOf('s3').error, 'one; two');
		assert.isNull(h.snapshotOf('s3').lastSync);
		assert.deepEqual(saved, []);
	});

	test('a thrown sync is reported and leaves the channel not busy', async () => {
		const { h } = hub([
			fake('webdav', {
				sync: async () => {
					throw new Error('offline');
				}
			})
		]);
		const r = await h.sync('webdav');
		assert.deepEqual(r, { ok: false, merged: false, decisions: 0, errors: ['offline'] });
		assert.isFalse(h.snapshotOf('webdav').busy);
	});

	test('a second sync while one runs is refused', async () => {
		let release!: () => void;
		const gate = new Promise<void>((r) => (release = r));
		const c = fake('s3', {
			sync: async () => {
				await gate;
				return { errors: [], merged: false };
			}
		});
		const { h } = hub([c]);
		const first = h.sync('s3');
		const second = await h.sync('s3');
		assert.isFalse(second.ok);
		assert.deepEqual(c.calls, ['sync']);
		release();
		assert.isTrue((await first).ok);
	});

	test('overall reflects the enabled channels', async () => {
		const { h } = hub([
			fake('webdav', { check: async () => 'differs' }),
			fake('s3', { enabled: false })
		]);
		assert.equal(h.overall, 'stale');
		await h.check('webdav');
		assert.equal(h.overall, 'attention');
	});

	test('an unknown channel id is an error', async () => {
		const { h } = hub([fake('s3')]);
		let message = '';
		try {
			await h.check('webdav');
		} catch (e) {
			message = (e as Error).message;
		}
		assert.match(message, /Unknown sync channel/);
	});
});

describe('peerStatus', () => {
	test('a different document or file makes it differ', () => {
		assert.equal(peerStatus({ ydoc: false, scx: true }, undefined), 'differs');
		assert.equal(peerStatus({ ydoc: true }, { pull: 0, conflict: 1 }), 'differs');
	});

	test('same when everything that can be compared matches', () => {
		assert.equal(
			peerStatus({ settings: true, ydoc: true, scx: null }, { pull: 0, conflict: 0 }),
			'same'
		);
	});

	test('unknown only when no document could be read', () => {
		assert.equal(peerStatus({ settings: null, ydoc: null, scx: null }, undefined), 'unknown');
	});
});

describe('compareHashes', () => {
	test('equal hashes compare same, different ones differ', () => {
		assert.equal(compareHashes('a', 'a'), true);
		assert.equal(compareHashes('a', 'b'), false);
	});

	test('a missing hash on either side is not comparable, not different', () => {
		assert.isNull(compareHashes(null, 'a'));
		assert.isNull(compareHashes('a', null));
		assert.isNull(compareHashes(null, null));
	});
});

describe('SyncHub.peerSynced', () => {
	const detail = (over: Partial<PeerDetail> = {}): PeerDetail => ({
		id: 'p1',
		name: 'Phone',
		status: 'differs',
		docs: { ydoc: false },
		...over
	});

	/** A peer channel whose last check found `peers`, and whose notice handling is `apply`. */
	async function checked(peers: PeerDetail[], apply?: SyncChannel['applyPeerNotice']) {
		const ch = fake('peer', {
			check: async () => ({ status: 'differs', peers }),
			applyPeerNotice: apply
		});
		const ctx = hub([ch]);
		await ctx.h.check('peer');
		ch.calls.length = 0;
		return { ...ctx, ch };
	}

	test('settles what the notice covers, and counts as a sync here too', async () => {
		const { h, ch, saved } = await checked([detail()], async (_id, _n, peers) =>
			peers.map((p) => ({ ...p, docs: { ydoc: true }, status: 'same' as const }))
		);
		await h.peerSynced('p1', { docs: { ydoc: 'h' } });
		const s = h.snapshotOf('peer');
		assert.equal(s.status, 'same');
		assert.equal(s.peers?.[0].status, 'same');
		assert.equal(s.lastSync?.getTime(), NOW.getTime());
		assert.deepEqual(saved.at(-1), { peer: NOW.toISOString() });
		assert.deepEqual(ch.calls, [], 'nothing was contacted');
	});

	test('another device that still differs keeps the channel at differs', async () => {
		const { h } = await checked(
			[detail(), detail({ id: 'p2', name: 'Tablet' })],
			async (id, _n, peers) =>
				peers.map((p) => (p.id === id ? { ...p, status: 'same' as const } : p))
		);
		await h.peerSynced('p1', { docs: {} });
		assert.equal(h.snapshotOf('peer').status, 'differs');
	});

	test('without an earlier result the channel is checked instead', async () => {
		const ch = fake('peer', { applyPeerNotice: async () => assert.fail('no result to update') });
		const { h } = hub([ch]);
		await h.peerSynced('p1', { docs: { ydoc: 'h' } });
		assert.deepEqual(ch.calls, ['check']);
		assert.equal(h.snapshotOf('peer').lastSync?.getTime(), NOW.getTime());
	});

	test('is ignored while this device is syncing', async () => {
		let release!: () => void;
		const ch = fake('peer', {
			sync: () => new Promise((r) => (release = () => r({ errors: [], merged: false }))),
			applyPeerNotice: async () => assert.fail('our own sync sets the result')
		});
		const { h } = hub([ch]);
		const running = h.sync('peer');
		await h.peerSynced('p1', { docs: {} });
		release();
		await running;
	});

	test('a notice that arrives during a check updates the settled result', async () => {
		let release!: (r: ChannelCheck) => void;
		const ch = fake('peer', {
			check: () => new Promise<ChannelCheck>((r) => (release = r)),
			applyPeerNotice: async (_id, _n, peers) =>
				peers.map((p) => ({ ...p, docs: { ydoc: true }, status: 'same' as const }))
		});
		const { h } = hub([ch]);
		const checking = h.check('peer'); // still in flight when the notice arrives
		const noticed = h.peerSynced('p1', { docs: { ydoc: 'h' } });
		release({ status: 'differs', peers: [detail()] });
		await checking;
		await noticed;
		const s = h.snapshotOf('peer');
		assert.equal(s.status, 'same', 'the notice was applied to the settled result, not dropped');
		assert.equal(s.peers?.[0].status, 'same');
		assert.equal(s.lastSync?.getTime(), NOW.getTime());
		assert.deepEqual(ch.calls, ['check'], 'no second check was needed');
	});

	test('a notice that arrives during a failed check re-checks instead of staying failed', async () => {
		let release!: () => void;
		let fail = true;
		const ch = fake('peer', {
			check: () => {
				if (fail) {
					fail = false;
					return new Promise<ChannelCheck>((_, rej) => (release = () => rej(new Error('timeout'))));
				}
				return Promise.resolve<ChannelCheck>({
					status: 'same',
					peers: [detail({ status: 'same', docs: { ydoc: true } })]
				});
			},
			applyPeerNotice: async () => assert.fail('no result to update')
		});
		const { h } = hub([ch]);
		const checking = h.check('peer');
		const noticed = h.peerSynced('p1', { docs: { ydoc: 'h' } });
		release(); // the in-flight check fails
		await checking;
		await noticed;
		assert.deepEqual(ch.calls, ['check', 'check'], 'a fresh check replaced the failed one');
		assert.equal(h.snapshotOf('peer').status, 'same');
	});
});

describe('formatAge', () => {
	const ago = (ms: number) => new Date(NOW.getTime() - ms);
	test('unknown is never', () => assert.equal(formatAge(null, NOW), 'never'));
	test('under a minute is just now', () => assert.equal(formatAge(ago(30_000), NOW), 'just now'));
	test('a time in the future is just now', () =>
		assert.equal(formatAge(ago(-5000), NOW), 'just now'));
	test('minutes, hours and days, singular and plural', () => {
		assert.equal(formatAge(ago(60_000), NOW), '1 minute ago');
		assert.equal(formatAge(ago(5 * 60_000), NOW), '5 minutes ago');
		assert.equal(formatAge(ago(3_600_000), NOW), '1 hour ago');
		assert.equal(formatAge(ago(23 * 3_600_000), NOW), '23 hours ago');
		assert.equal(formatAge(ago(86_400_000), NOW), '1 day ago');
		assert.equal(formatAge(ago(10 * 86_400_000), NOW), '10 days ago');
	});
});
