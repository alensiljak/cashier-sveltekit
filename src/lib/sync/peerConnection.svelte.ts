/*
	Singleton peer-sync connection shared across the whole app.

	Wraps one `PeerPresence` (room join/leave, identity, trust) plus the
	protocols built on top of it:
	  - the CRDT stores (shared settings, working set, scheduled transactions):
	    hash, two-way merge and live-update actions each, merged rather than
	    diffed. The hash lets sync/peer/+page.svelte show a same/different pill
	    per item without transferring the content
	  - the full ledger file protocol (list-files/read-file) used by
	    sync/beancount/+page.svelte

	Shared settings that were set up separately are not merged without asking
	(see `CrdtSettingsStore.meeting`). Only a document's whole state says where
	it comes from, so the settings are always sent whole, live updates included.

	Both protocols answer requests from any trusted peer regardless of which
	page is currently open, and the room stays joined across navigation —
	only an explicit `disconnect()` (the Peer Sync page's Connect toggle) or
	leaving the app tears it down. Pages consume the exported `peerConnection`
	singleton instead of owning their own `PeerPresence`, so switching pages
	never drops the room or re-triggers the `hello` handshake.
*/

import * as Y from 'yjs';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import { getReadyScxStore } from '#lib/services/scxService';
import { describeScxChanges, type ScxMergeReport } from '#lib/services/scxMergeReport';
import { PeerPresence, type RelayStrategy } from './peerPresence.svelte';
import { PeerProtocol } from './PeerSource';
import { OpfsSource } from './OpfsSource';

import { getXactStore } from '#lib/storage/xactStoreRegistry';
import { getScxStore } from '#lib/storage/scxStoreRegistry';
import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
import { REMOTE_ORIGIN } from '#lib/storage/crdtDocStore';
import { askAboutSettings } from './settingsQuestion';
import type { CrdtScxStore } from '#lib/storage/crdtScxStore';
import type { CrdtDocStore } from '#lib/storage/crdtDocStore';
import type { MessageAction, RequestAction } from '@trystero-p2p/core';
import type { PeerSyncNotice } from './channel';

const REQUEST_TIMEOUT_MS = 30_000;
const HASH_TIMEOUT_MS = 10_000;
const SETTINGS_REFUSED =
	'Peer refused the settings sync (not trusted, or its settings differ and it has to choose first)';
/** Groups a burst of store updates into one "store changed" notice. */
const CHANGE_NOTICE_DELAY_MS = 300;

type StoreKind = 'settings' | 'ydoc' | 'scx';

/**
 * Merges the whole state of a peer's settings, unless the user has to be asked first. Returns
 * whether it merged.
 */
async function mergePeerSettings(state: Uint8Array): Promise<boolean> {
	const store = await getSettingsStore();
	if (await store.meeting([state])) return false;
	await store.importState(state);
	return true;
}

/**
 * The scheduled-transactions store if it exists on this device, else `null`.
 * For answering peers: a request from another device must not create the store,
 * which would pre-empt the first-launch migration prompt.
 */
async function existingScxStore(): Promise<CrdtScxStore | null> {
	const store = await getScxStore();
	return (await store.isInitialized()) ? store : null;
}

class PeerConnection {
	readonly presence = new PeerPresence();
	protocol = $state<PeerProtocol | null>(null);
	/**
	 * Bumped when a CRDT store changed on this device or on a trusted peer, i.e.
	 * whenever an earlier comparison of the two may be stale.
	 */
	storeRevision = $state<Record<StoreKind, number>>({ settings: 0, ydoc: 0, scx: 0 });

	/**
	 * Called when a trusted device tells us its sync with us is over. Set by the Sync hub, which
	 * this module cannot import (the hub's channels import this one).
	 */
	onSyncComplete: ((fromTrysteroId: string, notice: PeerSyncNotice) => void) | null = null;

	private initPromise: Promise<void> | null = null;
	private syncCompleteAction: MessageAction<PeerSyncNotice> | null = null;
	private storeChangedAction: MessageAction<StoreKind> | null = null;
	private settingsHashAction: RequestAction<null, string> | null = null;
	private settingsStateAction: RequestAction<null, Uint8Array> | null = null;
	private settingsSyncAction: RequestAction<Uint8Array, Uint8Array> | null = null;
	private settingsUpdateAction: MessageAction<Uint8Array> | null = null;
	private ydocHashAction: RequestAction<null, string> | null = null;
	private ydocSyncAction: RequestAction<Uint8Array, Uint8Array> | null = null;
	private ydocUpdateAction: MessageAction<Uint8Array> | null = null;
	private scxHashAction: RequestAction<null, string> | null = null;
	private scxSyncAction: RequestAction<Uint8Array, Uint8Array> | null = null;
	private scxUpdateAction: MessageAction<Uint8Array> | null = null;
	private stopLiveSyncFns: (() => void)[] = [];

	/** Loads identity/room/trusted-peers from storage. Safe to call from every
	 *  page's `onMount` — only runs once for the lifetime of the app. */
	ensureInit(): Promise<void> {
		this.initPromise ??= this.presence.init().catch((e) => {
			this.initPromise = null;
			throw e;
		});
		return this.initPromise;
	}

	/** Joins the room (if not already joined) and registers both protocols. No-op if already connected. */
	connect(): Promise<void> {
		this.connectPromise ??= this.doConnect().finally(() => {
			this.connectPromise = null;
		});
		return this.connectPromise;
	}

	private connectPromise: Promise<void> | null = null;

	private async doConnect(): Promise<void> {
		await this.ensureInit();
		if (this.presence.isInRoom) return;
		await this.presence.join();

		// Shared settings (CRDT store). As for the other stores, an empty result means
		// "not available".
		this.settingsHashAction = this.presence.makeRequestAction<null, string>(
			'settings-hash',
			async (_request, { peerId: fromId }) => {
				if (!this.presence.peersMap[fromId]?.isTrusted) return '';
				return (await getSettingsStore()).contentHash();
			}
		);

		// The whole state, for the requester to look at before it merges anything.
		this.settingsStateAction = this.presence.makeRequestAction<null, Uint8Array>(
			'settings-state',
			async (_request, { peerId: fromId }) => {
				if (!this.presence.peersMap[fromId]?.isTrusted) return new Uint8Array(0);
				return (await getSettingsStore()).exportState();
			}
		);

		this.settingsSyncAction = this.presence.makeRequestAction<Uint8Array, Uint8Array>(
			'settings-sync',
			async (remoteState, { peerId: fromId }) => {
				if (!this.presence.peersMap[fromId]?.isTrusted) return new Uint8Array(0);
				const store = await getSettingsStore();
				if (this.presence.isReadOnly(fromId)) return store.diffOnly(remoteState);
				// The requester settles what differs before it sends its state.
				if (await store.meeting([remoteState])) return new Uint8Array(0);
				return store.mergeAndDiff(remoteState);
			}
		);

		this.settingsUpdateAction = this.presence.makeAction<Uint8Array>('settings-update');
		this.settingsUpdateAction.onMessage(async (state, { peerId: fromId }) => {
			if (!this.presence.peersMap[fromId]?.isTrusted) return;
			if (this.presence.isReadOnly(fromId)) return;
			// What needs a question is left for a sync started by hand.
			await mergePeerSettings(state).catch((e) =>
				console.warn('[peer-sync] Settings from a peer were not merged:', e)
			);
		});
		// Local Transactions (CRDT store). Payloads are binary Yjs updates; an
		// empty result means "not available" (untrusted requester).
		this.ydocHashAction = this.presence.makeRequestAction<null, string>(
			'ydoc-hash',
			async (_request, { peerId: fromId }) => {
				if (!this.presence.peersMap[fromId]?.isTrusted) return '';
				return (await getXactStore()).contentHash();
			}
		);

		// The requester sends its full state; we merge it and answer with what it lacks.
		this.ydocSyncAction = this.presence.makeRequestAction<Uint8Array, Uint8Array>(
			'ydoc-sync',
			async (remoteState, { peerId: fromId }) => {
				if (!this.presence.peersMap[fromId]?.isTrusted) return new Uint8Array(0);
				if (this.presence.isReadOnly(fromId)) {
					return (await getXactStore()).diffOnly(remoteState);
				}
				const diff = await (await getXactStore()).mergeAndDiff(remoteState);
				void this.reloadAfterMerge();
				return diff;
			}
		);

		// Live sync: local edits are pushed to every online trusted peer, and
		// pushed updates are merged as they arrive.
		this.ydocUpdateAction = this.presence.makeAction<Uint8Array>('ydoc-update');
		this.ydocUpdateAction.onMessage(async (update, { peerId: fromId }) => {
			if (!this.presence.peersMap[fromId]?.isTrusted) return;
			if (this.presence.isReadOnly(fromId)) return;
			await (await getXactStore()).importState(update);
			void this.reloadAfterMerge();
		});
		// Scheduled transactions (CRDT store): the same three protocols. An empty
		// result means "not available" (untrusted requester, or no store on this
		// device yet).
		this.scxHashAction = this.presence.makeRequestAction<null, string>(
			'scx-hash',
			async (_request, { peerId: fromId }) => {
				if (!this.presence.peersMap[fromId]?.isTrusted) return '';
				return (await (await existingScxStore())?.contentHash()) ?? '';
			}
		);
		this.scxSyncAction = this.presence.makeRequestAction<Uint8Array, Uint8Array>(
			'scx-sync',
			async (remoteState, { peerId: fromId }) => {
				if (!this.presence.peersMap[fromId]?.isTrusted) return new Uint8Array(0);
				const store = await existingScxStore();
				if (!store) return new Uint8Array(0);
				return this.presence.isReadOnly(fromId)
					? store.diffOnly(remoteState)
					: store.mergeAndDiff(remoteState);
			}
		);
		this.scxUpdateAction = this.presence.makeAction<Uint8Array>('scx-update');
		this.scxUpdateAction.onMessage(async (update, { peerId: fromId }) => {
			if (!this.presence.peersMap[fromId]?.isTrusted) return;
			if (this.presence.isReadOnly(fromId)) return;
			await (await existingScxStore())?.importState(update);
		});
		// A peer's store changed; nothing is transferred, we only re-compare.
		this.storeChangedAction = this.presence.makeAction<StoreKind>('store-changed');
		this.storeChangedAction.onMessage((kind, { peerId: fromId }) => {
			if (!this.presence.peersMap[fromId]?.isTrusted) return;
			if (kind in this.storeRevision) this.storeRevision[kind]++;
		});
		// A peer finished syncing with us: what it covered is now settled on its side. It changes
		// what we show, nothing else, so a peer that may only read is fine.
		this.syncCompleteAction = this.presence.makeAction<PeerSyncNotice>('sync-complete');
		this.syncCompleteAction.onMessage((notice, { peerId: fromId }) => {
			if (!this.presence.peersMap[fromId]?.isTrusted) return;
			this.onSyncComplete?.(fromId, notice);
		});
		void this.startLiveSync();

		this.protocol = new PeerProtocol(this.presence, new OpfsSource());
	}

	/**
	 * Tells a trusted peer that our sync with it is over, and what it covered. Best effort: the
	 * sync is done, and a peer that misses this only shows an older status until it checks.
	 */
	async notifySyncComplete(targetTrysteroId: string, notice: PeerSyncNotice): Promise<void> {
		if (!this.syncCompleteAction) return;
		if (!Object.keys(notice.docs).length && !notice.files) return;
		try {
			await this.syncCompleteAction.send(notice, { target: targetTrysteroId });
		} catch (e) {
			console.warn('[peer-sync] Could not tell the peer that the sync is complete', e);
		}
	}

	/**
	 * A merge may have added records the loaded full ledger doesn't know yet, so
	 * reload it, unless auto-reload is off. The device journal views don't depend
	 * on this: they subscribe to the store itself.
	 */
	private async reloadAfterMerge(): Promise<void> {
		try {
			const autoReload =
				(await deviceSettings.get<boolean>(DeviceSettingKeys.peerAutoReload)) ?? true;
			if (!autoReload) return;
			const { reloadLedgerFromOpfs } = await import('#lib/services/ledgerReload');
			await reloadLedgerFromOpfs();
		} catch (e) {
			console.error('Reload after peer merge failed', e);
		}
	}

	/** Broadcasts local (non-remote) CRDT updates to online trusted peers while connected. */
	private async startLiveSync(): Promise<void> {
		const [settingsStore, xactStore, scxStore] = await Promise.all([
			getSettingsStore(),
			getXactStore(),
			getScxStore()
		]);
		if (!this.ydocUpdateAction || !this.scxUpdateAction) return;
		this.stopLiveSync();
		this.stopLiveSyncFns = [
			this.pushLocalUpdates(
				settingsStore,
				() => this.settingsUpdateAction,
				() => settingsStore.exportState()
			),
			this.announceChanges(settingsStore, 'settings'),
			this.pushLocalUpdates(xactStore, () => this.ydocUpdateAction),
			// Listening on a store that isn't open yet is harmless: nothing is
			// written to it until it exists.
			this.pushLocalUpdates(scxStore, () => this.scxUpdateAction),
			this.announceChanges(xactStore, 'ydoc'),
			this.announceChanges(scxStore, 'scx')
		];
	}

	/**
	 * After any update to `store`, merges included, tells online trusted peers
	 * that it changed. A syncing peer applies our reply only after we have merged
	 * its state, so its notice is what tells us both sides have settled.
	 * Returns the unsubscribe function.
	 */
	private announceChanges(
		store: Pick<CrdtDocStore<unknown>, 'onUpdate'>,
		kind: StoreKind
	): () => void {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const unsubscribe = store.onUpdate(() => {
			clearTimeout(timer);
			timer = setTimeout(() => {
				this.storeRevision[kind]++;
				for (const peer of this.presence.activePeerList) {
					if (!peer.isTrusted) continue;
					void this.storeChangedAction?.send(kind, { target: peer.trysteroId });
				}
			}, CHANGE_NOTICE_DELAY_MS);
		});
		return () => {
			clearTimeout(timer);
			unsubscribe();
		};
	}

	/**
	 * Sends `doc`'s local (non-remote) updates to every online trusted peer, or what `whole`
	 * returns in their place. Returns the unsubscribe function.
	 */
	private pushLocalUpdates(
		store: Pick<CrdtDocStore<unknown>, 'onUpdate'>,
		action: () => MessageAction<Uint8Array> | null,
		whole?: () => Promise<Uint8Array>
	): () => void {
		const handler = async (update: Uint8Array, origin: unknown) => {
			// Local edits have no origin; remote merges and IndexedDB loads carry one.
			if (origin !== null && origin !== undefined) return;
			const payload = whole ? await whole() : update;
			for (const peer of this.presence.activePeerList) {
				if (!peer.isTrusted) continue;
				void action()?.send(payload, { target: peer.trysteroId });
			}
		};
		return store.onUpdate((update, origin) => void handler(update, origin));
	}

	private stopLiveSync(): void {
		for (const stop of this.stopLiveSyncFns) stop();
		this.stopLiveSyncFns = [];
	}

	async disconnect(): Promise<void> {
		this.stopLiveSync();
		this.ydocUpdateAction = null;
		this.scxUpdateAction = null;
		this.scxHashAction = null;
		this.scxSyncAction = null;
		this.storeChangedAction = null;
		this.syncCompleteAction = null;
		await this.presence.leave();
		this.settingsHashAction = null;
		this.settingsStateAction = null;
		this.settingsSyncAction = null;
		this.settingsUpdateAction = null;
		this.ydocHashAction = null;
		this.ydocSyncAction = null;
		this.protocol = null;
	}

	/** Forces rediscovery by leaving and rejoining the same room. Trystero's
	 *  peer announce only fires once per relay subscription, so a peer whose
	 *  join was missed (relay race/drop) stays invisible until one side
	 *  resubscribes — this is the same recovery a page refresh gives, without
	 *  the reload. No-op if not currently connected. */
	async rescan(): Promise<void> {
		if (!this.presence.isInRoom) return;
		await this.disconnect();
		await this.connect();
	}

	/** Leaves the current room, if any, and creates a new group with only this device in it. */
	async startNewGroup(): Promise<void> {
		await this.ensureInit();
		await this.disconnect();
		await this.presence.startNewGroup();
	}

	/** Reconnects with a different relay strategy (see PeerPresence.setStrategy). */
	async setStrategy(value: RelayStrategy): Promise<void> {
		if (this.presence.strategy === value) return;
		const wasConnected = this.presence.isInRoom;
		if (wasConnected) await this.disconnect();
		await this.presence.setStrategy(value);
		if (wasConnected) await this.connect();
	}

	/** Content hash of a peer's shared settings, or `null` if it gives none. */
	async fetchRemoteSettingsHash(targetTrysteroId: string): Promise<string | null> {
		if (!this.settingsHashAction) throw new Error('Not connected');
		const hash = await this.settingsHashAction.request(null, {
			target: targetTrysteroId,
			timeoutMs: HASH_TIMEOUT_MS
		});
		return hash || null;
	}

	/** Content hash of this device's shared settings. */
	async getLocalSettingsHash(): Promise<string> {
		return (await getSettingsStore()).contentHash();
	}

	/**
	 * Two-way merges the shared settings with a trusted, online peer. When the two were set up
	 * separately and differ, nothing is merged: the user is asked, and the sync goes on once they
	 * have chosen. `waiting` says that this happened. Idempotent, so safe to repeat.
	 */
	async syncSettings(targetTrysteroId: string): Promise<{ changed: boolean; waiting: boolean }> {
		if (!this.settingsStateAction || !this.settingsSyncAction) throw new Error('Not connected');
		const store = await getSettingsStore();
		const request = { target: targetTrysteroId, timeoutMs: REQUEST_TIMEOUT_MS };
		const theirs = await this.settingsStateAction.request(null, request);
		if (theirs.length === 0) throw new Error(SETTINGS_REFUSED);
		const meeting = await store.meeting([theirs]);
		if (meeting) {
			const name = this.presence.peersMap[targetTrysteroId]?.name;
			askAboutSettings({
				source: name || 'the other device',
				meeting,
				origin: REMOTE_ORIGIN,
				resume: () => this.syncSettings(targetTrysteroId)
			});
			return { changed: false, waiting: true };
		}
		const before = await store.contentHash();
		const diff = await this.settingsSyncAction.request(await store.exportState(), request);
		if (diff.length === 0) throw new Error(SETTINGS_REFUSED);
		await store.importState(diff);
		return { changed: (await store.contentHash()) !== before, waiting: false };
	}

	/** Content hash of a peer's Local Transactions, or `null` if it has none to compare. */
	async fetchRemoteYdocHash(targetTrysteroId: string): Promise<string | null> {
		if (!this.ydocHashAction) throw new Error('Not connected');
		const hash = await this.ydocHashAction.request(null, {
			target: targetTrysteroId,
			timeoutMs: HASH_TIMEOUT_MS
		});
		return hash || null;
	}

	/** Content hash of this device's Local Transactions. */
	async getLocalYdocHash(): Promise<string> {
		return (await getXactStore()).contentHash();
	}

	/**
	 * Two-way merges Local Transactions with a trusted, online peer: sends this
	 * device's state, applies the updates the peer sends back. Returns whether
	 * this device received anything new. Idempotent, so safe to repeat.
	 */
	async syncYdoc(targetTrysteroId: string): Promise<boolean> {
		if (!this.ydocSyncAction) throw new Error('Not connected');
		const store = await getXactStore();
		const before = await store.contentHash();
		const diff = await this.ydocSyncAction.request(await store.exportState(), {
			target: targetTrysteroId,
			timeoutMs: REQUEST_TIMEOUT_MS
		});
		if (diff.length === 0) {
			throw new Error('Peer refused the sync (not trusted, or not using the CRDT store)');
		}
		await store.importState(diff);
		return (await store.contentHash()) !== before;
	}

	/** Content hash of a peer's scheduled transactions, or `null` if it has none to compare. */
	async fetchRemoteScxHash(targetTrysteroId: string): Promise<string | null> {
		if (!this.scxHashAction) throw new Error('Not connected');
		const hash = await this.scxHashAction.request(null, {
			target: targetTrysteroId,
			timeoutMs: HASH_TIMEOUT_MS
		});
		return hash || null;
	}

	/** Content hash of this device's scheduled transactions. Creates the store if needed: for
	 *  user-initiated syncs, which set the store up (and migrate) before merging into it. */
	async getLocalScxHash(): Promise<string> {
		return (await getReadyScxStore()).contentHash();
	}

	/**
	 * Content hash of this device's scheduled transactions, or null when they are not set up
	 * here yet. Like the hash answered to peers, reading it must not create the store: a
	 * background status check must not pre-empt the first-launch migration prompt.
	 */
	async getExistingScxHash(): Promise<string | null> {
		return (await existingScxStore())?.contentHash() ?? null;
	}

	/**
	 * Two-way merges the scheduled transactions with a trusted, online peer: sends
	 * this device's state, applies the updates the peer sends back. Returns
	 * whether this device received anything new, and a one-off report of what
	 * changed here. Idempotent, so safe to repeat.
	 */
	async syncScx(targetTrysteroId: string): Promise<{ changed: boolean; report: ScxMergeReport }> {
		if (!this.scxSyncAction) throw new Error('Not connected');
		const store = await getReadyScxStore();
		const before = await store.contentHash();
		const diff = await this.scxSyncAction.request(await store.exportState(), {
			target: targetTrysteroId,
			timeoutMs: REQUEST_TIMEOUT_MS
		});
		if (diff.length === 0) {
			throw new Error(
				'Peer refused the sync (not trusted, or its scheduled transactions are not set up yet)'
			);
		}
		const changes = await store.importState(diff);
		return {
			changed: (await store.contentHash()) !== before,
			report: describeScxChanges(changes)
		};
	}

	/**
	 * A trusted, online peer's current state for `kind`, without merging anything here or
	 * there: for opening it as a source (`services/source.ts`). For `ydoc`/`scx`, which have no
	 * "whole state" request of their own, an empty update makes the peer's sync handler merge
	 * nothing and answer with everything it has.
	 */
	async fetchRemoteState(kind: StoreKind, targetTrysteroId: string): Promise<Uint8Array> {
		const request = { target: targetTrysteroId, timeoutMs: REQUEST_TIMEOUT_MS };
		const refused = () => new Error('Peer refused the request (not trusted, or has no such store)');
		if (kind === 'settings') {
			if (!this.settingsStateAction) throw new Error('Not connected');
			const state = await this.settingsStateAction.request(null, request);
			if (state.length === 0) throw refused();
			return state;
		}
		const action = kind === 'ydoc' ? this.ydocSyncAction : this.scxSyncAction;
		if (!action) throw new Error('Not connected');
		const empty = Y.encodeStateAsUpdate(new Y.Doc());
		const state = await action.request(empty, request);
		if (state.length === 0) throw refused();
		return state;
	}
}

/** Single shared instance — the room stays joined across page navigation. */
export const peerConnection = new PeerConnection();
