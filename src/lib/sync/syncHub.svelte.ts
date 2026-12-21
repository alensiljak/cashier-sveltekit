/*
	The Sync hub's state: the last known status of every sync channel, kept in memory so that
	opening the hub or the home card costs no network traffic. A channel is only contacted when the
	user asks (`check`, `sync`), or, for `checkAll`, when the caller decides to.

	Channels and storage are injected so this can be tested without services; the app's instance is
	in hub.ts.
*/
import {
	DEFAULT_STALE_MS,
	emptySnapshot,
	newestSync,
	overallState,
	type ChannelId,
	type ChannelSnapshot,
	type OverallState,
	type PeerSyncNotice,
	type SyncChannel,
	type SyncResult
} from './channel';
import { withExclusiveLock } from '#lib/utils/webLock';

export interface SyncHubDeps {
	now?: () => Date;
	/** Persists when each channel last synced (ISO strings by channel id). */
	store?: {
		load(): Promise<Record<string, string>>;
		save(map: Record<string, string>): Promise<void>;
	};
	/** Persists how many days without a sync count as stale. */
	staleDays?: {
		load(): Promise<number | null>;
		save(days: number): Promise<void>;
	};
	/** Called after a sync merged records into the ledger. */
	onMerged?: () => Promise<void>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class SyncHub {
	readonly channels: SyncChannel[];
	private readonly deps: Required<SyncHubDeps>;

	snapshots = $state<Record<string, ChannelSnapshot>>({});
	loaded = $state(false);
	/** Checks currently running, by channel. Callers join these rather than start a second one. */
	private readonly inflight = new Map<ChannelId, Promise<ChannelSnapshot>>();
	/** Days without a completed sync before `overall` becomes `stale`. */
	staleDays = $state(DEFAULT_STALE_MS / DAY_MS);

	constructor(channels: SyncChannel[], deps: SyncHubDeps = {}) {
		this.channels = channels;
		this.deps = {
			now: deps.now ?? (() => new Date()),
			store: deps.store ?? { load: async () => ({}), save: async () => undefined },
			staleDays: deps.staleDays ?? { load: async () => null, save: async () => undefined },
			onMerged: deps.onMerged ?? (async () => undefined)
		};
		for (const c of channels) this.snapshots[c.id] = emptySnapshot();
	}

	/** The channels the user turned on, in display order. */
	get enabled(): SyncChannel[] {
		return this.channels.filter((c) => c.isEnabled());
	}

	/** One verdict across the enabled channels (see `overallState`). */
	get overall(): OverallState {
		return overallState(
			this.enabled.map((c) => this.snapshotOf(c.id)),
			this.deps.now(),
			this.staleDays * DAY_MS
		);
	}

	/** The most recent completed sync across the enabled channels. */
	get newestSync(): Date | null {
		return newestSync(this.enabled.map((c) => this.snapshotOf(c.id)));
	}

	snapshotOf(id: ChannelId): ChannelSnapshot {
		return this.snapshots[id] ?? emptySnapshot();
	}

	private patch(id: ChannelId, patch: Partial<ChannelSnapshot>) {
		this.snapshots[id] = { ...this.snapshotOf(id), ...patch };
	}

	private channel(id: ChannelId): SyncChannel {
		const c = this.channels.find((x) => x.id === id);
		if (!c) throw new Error(`Unknown sync channel: ${id}`);
		return c;
	}

	/** Reads the stored last-sync times. Local only. Safe to call on every page open. */
	async load() {
		const stored = await this.deps.store.load();
		for (const c of this.channels) {
			const own = await c.lastSync?.().catch(() => null);
			const iso = stored[c.id];
			this.patch(c.id, { lastSync: own ?? (iso ? new Date(iso) : null) });
		}
		const days = await this.deps.staleDays.load().catch(() => null);
		if (days && days > 0) this.staleDays = days;
		this.loaded = true;
	}

	/** Changes how long without a sync counts as stale, and remembers it. */
	async setStaleDays(days: number) {
		if (!(days > 0)) return;
		this.staleDays = days;
		await this.deps.staleDays.save(days);
	}

	/** Compares one channel with the other side. Contacts the network. */
	async check(id: ChannelId): Promise<ChannelSnapshot> {
		const channel = this.channel(id);
		const current = this.snapshotOf(id);
		if (current.busy) return current;
		// Join a check that is already running instead of handing back a stale snapshot:
		// callers such as a peer's sync notice still need the settled result.
		const running = this.inflight.get(id);
		if (running) return running;
		const reason = channel.unavailableReason();
		if (reason) {
			this.patch(id, { status: 'error', error: reason, checkedAt: this.deps.now() });
			return this.snapshotOf(id);
		}
		const promise = this.runCheck(id, channel);
		this.inflight.set(id, promise);
		try {
			return await promise;
		} finally {
			this.inflight.delete(id);
		}
	}

	private async runCheck(id: ChannelId, channel: SyncChannel): Promise<ChannelSnapshot> {
		this.patch(id, { status: 'checking', error: undefined, pending: undefined, peers: undefined });
		try {
			const { status, pending, peers } = await channel.check();
			this.patch(id, { status, pending, peers, checkedAt: this.deps.now() });
		} catch (e) {
			this.patch(id, { status: 'error', error: message(e), checkedAt: this.deps.now() });
		}
		return this.snapshotOf(id);
	}

	/** Checks every enabled channel that can be reached right now. */
	async checkAll() {
		await Promise.all(
			this.enabled.filter((c) => !c.unavailableReason()).map((c) => this.check(c.id))
		);
	}

	/** Syncs one channel. Reports the outcome instead of notifying: the caller decides how to show it. */
	async sync(id: ChannelId, onLine?: Parameters<SyncChannel['sync']>[0]): Promise<SyncResult> {
		const channel = this.channel(id);
		const refused = (error: string) => ({
			ok: false,
			merged: false,
			decisions: 0,
			errors: [error]
		});
		if (this.snapshotOf(id).busy) return refused('Already syncing');
		const reason = channel.unavailableReason();
		if (reason) {
			this.patch(id, { status: 'error', error: reason });
			return refused(reason);
		}
		this.patch(id, { busy: true, error: undefined });
		try {
			// One run per channel across all tabs; a second tab waits for the first to finish.
			const result = await withExclusiveLock(`cashier-sync:${id}`, () => channel.sync(onLine));
			const { errors, merged, decisions } = result;
			if (merged) await this.deps.onMerged();
			if (errors.length) {
				this.patch(id, { status: 'error', error: errors.join('; '), checkedAt: this.deps.now() });
				return { ...result, ok: false };
			}
			// What waits for the user is not in sync, but everything else was transferred.
			const at = this.deps.now();
			this.patch(id, {
				status: decisions ? 'differs' : 'same',
				checkedAt: at,
				lastSync: at,
				pending: decisions
					? {
							upload: false,
							download: false,
							files: { upload: 0, download: 0, conflict: decisions }
						}
					: undefined,
				peers: undefined
			});
			await this.remember(id, at);
			return { ...result, ok: true };
		} catch (e) {
			this.patch(id, { status: 'error', error: message(e), checkedAt: this.deps.now() });
			return refused(message(e));
		} finally {
			this.patch(id, { busy: false });
		}
	}

	/**
	 * A device that synced with us says it is done (peer channel). What its notice covers is
	 * updated in the last result, without contacting it, and the sync counts as ours too. With no
	 * result to update, the channel is checked instead.
	 */
	async peerSynced(fromId: string, notice: PeerSyncNotice) {
		const channel = this.channel('peer');
		// Our own sync will set the result when it ends.
		if (!channel.applyPeerNotice || this.snapshotOf('peer').busy) return;
		const at = this.deps.now();
		try {
			// A check may still be running (e.g. one triggered when the peer appeared). Wait for it
			// so this notice updates its settled result instead of being dropped.
			const running = this.inflight.get('peer');
			if (running) await running;
			const snap = this.snapshotOf('peer');
			if (snap.busy) return; // our own sync started meanwhile; it sets the result
			if (snap.peers && (snap.status === 'same' || snap.status === 'differs')) {
				const peers = await channel.applyPeerNotice(fromId, notice, snap.peers);
				this.patch('peer', {
					status: peers.some((p) => p.status === 'differs') ? 'differs' : 'same',
					error: undefined,
					checkedAt: at,
					peers
				});
			} else {
				// No usable result to update (never checked, or the last check failed): check
				// fresh. The peer just synced with us, so it is reachable now.
				await this.check('peer');
			}
		} catch (e) {
			console.warn('[sync-hub] Could not apply a peer notice', e);
		}
		this.patch('peer', { lastSync: at });
		await this.remember('peer', at);
	}

	private async remember(id: ChannelId, at: Date) {
		try {
			const stored = await this.deps.store.load();
			await this.deps.store.save({ ...stored, [id]: at.toISOString() });
		} catch (e) {
			console.warn('[sync-hub] Could not store the last sync time', e);
		}
	}
}
