import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import { ulid } from 'ulid';
import notifier from '#lib/utils/notifier';
import { scheduleUpload } from '#lib/services/uploadQueue';
import type { DocKind } from '#lib/sync/ydocDevices';
import { beforeRiskyOperation } from './safetyHook';

/**
 * Transaction origin of updates merged in from another device, so live sync doesn't echo them back.
 */
export const REMOTE_ORIGIN = 'remote';

/** Transaction origin of changes relayed in from another tab of this device, so they aren't echoed back. */
export const TAB_ORIGIN = 'tab';

/**
 * Transaction origin of updates imported from the remote storage (S3, WebDAV). Like
 * `REMOTE_ORIGIN` it marks a merge, but the delta-sync outbox uploads peer merges and skips
 * these, as the bucket already holds them.
 */
export const BUCKET_ORIGIN = 'bucket';

/** Whether an IndexedDB database of this name exists, without creating it. */
async function databaseExists(name: string): Promise<boolean> {
	if (!indexedDB.databases) return false;
	return (await indexedDB.databases()).some((d) => d.name === name);
}

async function sha256Hex(data: Uint8Array<ArrayBuffer>): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', data);
	return Array.from(new Uint8Array(digest))
		.map((b) => b.toString(16).padStart(2, '0'))
		.join('');
}

/** Name of the top-level `Y.Map` holding the reset marker (see `CrdtDocStore.reset()`). */
const META_KEY = 'meta';

/**
 * Marks a document as the product of a reset. `resetId` is a ULID, so a later reset sorts
 * higher; `retired` is the state vector (client -> clock) of everything that existed before,
 * which this document must never take back in.
 */
interface ResetMeta {
	resetId: string;
	retired: Record<string, number>;
}

type UpdateHandler = (update: Uint8Array, origin: unknown) => void;

/**
 * Why the document was replaced: `reset` on this device, `adopt` of another device's reset, or
 * `destroy` of this device's copy (which, unlike a reset, concerns no other device). `tab` means
 * another tab of this device replaced it and this one reloaded the result from the database: the
 * new state is already saved and was already reported to the other devices by that tab.
 */
export type ReplaceReason = 'reset' | 'adopt' | 'destroy' | 'tab';

/** Sent to the other tabs after a tab replaced its document (reset, adopt, destroy), so they reload it. */
interface ReplacedMessage {
	replaced: true;
}

/** What adopting another device's reset would do to this device's records. */
export interface AdoptInfo {
	kind: DocKind;
	/** Records created here that the other device had not seen: they are kept. */
	carried: number;
	/** Records here that the other device had deleted before it reset: they are dropped, and so is any edit made to them here. */
	dropped: number;
}

/** Thrown by an import that did not go ahead because the user chose to wait; nothing was changed. */
export class AdoptDeclinedError extends Error {
	constructor() {
		super('Adopting the reset of another device was postponed');
		this.name = 'AdoptDeclinedError';
	}
}

type AdoptConfirm = (info: AdoptInfo) => boolean | Promise<boolean>;
let adoptConfirm: AdoptConfirm | undefined;

/**
 * Sets what asks the user whether to adopt another device's reset when that would drop records
 * that have unsent changes. Without one, the reset is adopted without asking.
 */
export function setAdoptConfirm(confirm: AdoptConfirm | undefined): void {
	adoptConfirm = confirm;
}

function readMeta(doc: Y.Doc): ResetMeta {
	const meta = doc.getMap<unknown>(META_KEY);
	return {
		resetId: (meta.get('resetId') as string | undefined) ?? '',
		retired: (meta.get('retired') as Record<string, number> | undefined) ?? {}
	};
}

/** The reset marker carried by a Yjs update; empty when the update has none (e.g. an incremental one). */
export function readUpdateMeta(update: Uint8Array): ResetMeta {
	const scratch = new Y.Doc();
	try {
		Y.applyUpdate(scratch, update);
		return readMeta(scratch);
	} finally {
		scratch.destroy();
	}
}

/** Whether the update carries operations that predate a reset, i.e. come from a retired generation. */
export function hasRetiredOps(update: Uint8Array, retired: Record<string, number>): boolean {
	return Y.decodeUpdate(update).structs.some((s) => {
		const limit = retired[s.id.client];
		return limit !== undefined && s.id.clock < limit;
	});
}

const toVector = (retired: Record<string, number>) =>
	new Map(Object.entries(retired).map(([client, clock]) => [Number(client), clock]));

/** One record's change caused by merging in another device's state. */
export interface RecordChange<R> {
	id: string;
	action: 'add' | 'update' | 'delete';
	/** The record before the merge; absent for an add. */
	before?: R;
	/** The record after the merge; absent for a delete. */
	after?: R;
}

/** A record's change that is waiting to be uploaded. */
export interface UnsentChange<R> {
	id: string;
	action: 'add' | 'update' | 'delete';
	/** The record as it is now. Absent for a deletion: Yjs keeps nothing of a deleted record. */
	record?: R;
}

/** Whether the delete sets of `updates` include the operation at `client`, `clock`. */
function deletionsIn(updates: Uint8Array[]): (client: number, clock: number) => boolean {
	const sets = updates.map((u) => Y.decodeUpdate(u).ds.clients);
	return (client, clock) =>
		sets.some((set) => set.get(client)?.some((d) => clock >= d.clock && clock < d.clock + d.len));
}

/** Applies `update` to `doc` and reports the changes to its records. Identical rewrites are left out. */
function applyObserved<R>(doc: Y.Doc, recordsKey: string, update: Uint8Array): RecordChange<R>[] {
	const records = doc.getMap<R>(recordsKey);
	const changes: RecordChange<R>[] = [];
	const onRecords = (event: Y.YMapEvent<R>) => {
		for (const [id, change] of event.changes.keys) {
			const before = change.oldValue as R | undefined;
			const after = records.get(id);
			if (change.action === 'update' && JSON.stringify(before) === JSON.stringify(after)) continue;
			changes.push({ id, action: change.action, before, after });
		}
	};
	records.observe(onRecords);
	try {
		Y.applyUpdate(doc, update, REMOTE_ORIGIN);
	} finally {
		records.unobserve(onRecords);
	}
	return changes;
}

/** The changes that turn the records `before` into `after`. */
function diffRecords<R>(before: Y.Map<R>, after: Y.Map<R>): RecordChange<R>[] {
	const changes: RecordChange<R>[] = [];
	for (const [id, a] of after) {
		const b = before.get(id);
		if (!b) changes.push({ id, action: 'add', after: a });
		else if (JSON.stringify(b) !== JSON.stringify(a))
			changes.push({ id, action: 'update', before: b, after: a });
	}
	for (const [id, b] of before) {
		if (!after.has(id)) changes.push({ id, action: 'delete', before: b });
	}
	return changes;
}

/**
 * A keyed collection of plain JSON records, kept in a Yjs document and
 * persisted to its own IndexedDB database via y-indexeddb. Holds everything
 * that doesn't depend on what the records are: opening and initialisation, state
 * export/merge for backup and sync, change subscription, and relaying changes
 * between the browser tabs of this device.
 *
 * Each record is one plain JSON value in a `Y.Map`, so concurrent edits of the
 * same record resolve last-writer-wins per record, while adds/removes of
 * different records merge cleanly.
 *
 * The IndexedDB database is opened (and so created) on first use, not in the
 * constructor, so its existence tells whether the store was set up on this
 * device; see `isInitialized()`.
 */
export abstract class CrdtDocStore<R> {
	// Replaced by `reset()` and by adopting another device's reset, so callers must not
	// hold on to `doc`/`records`; use `subscribe()` and `onUpdate()`, which survive a swap.
	private _doc: Y.Doc;
	private _records: Y.Map<R>;
	private opening?: Promise<void>;
	private persistence?: IndexeddbPersistence;
	private existedBeforeOpen?: Promise<boolean>;
	private initializedHere = false;
	private queue: Promise<unknown> = Promise.resolve();
	private readonly recordListeners = new Set<() => void>();
	private readonly updateListeners = new Set<UpdateHandler>();
	private readonly replaceListeners = new Set<(reason: ReplaceReason) => void>();
	private readonly adoptChecks = new Set<() => Promise<boolean>>();
	private readonly channel?: BroadcastChannel;
	private leaveTabs?: () => void;
	private closed = false;
	/** True while a new document is swapped in: what it is populated with reaches other tabs as a reload, not as updates. */
	private replacing = false;

	/** Which document this is. */
	protected abstract readonly kind: DocKind;
	protected readonly dbName: string;
	private readonly recordsKey: string;

	/**
	 * @param dbName Name of the IndexedDB database holding the document.
	 * @param recordsKey Name of the top-level `Y.Map` holding the records.
	 */
	protected constructor(dbName: string, recordsKey: string) {
		this.dbName = dbName;
		this.recordsKey = recordsKey;
		this._doc = new Y.Doc();
		this._records = this._doc.getMap<R>(recordsKey);
		this.channel = this.joinTabs();
	}

	get doc(): Y.Doc {
		return this._doc;
	}

	protected get records(): Y.Map<R> {
		return this._records;
	}

	/** Whether the database existed before this store first opened it (memoized, so opening can't change the answer). */
	private existed(): Promise<boolean> {
		return (this.existedBeforeOpen ??= databaseExists(this.dbName));
	}

	/** Opens the database if needed and resolves once its state is loaded into the document. */
	protected async ready(): Promise<void> {
		this.opening ??= (async () => {
			await this.existed();
			this.persistence = this.openPersistence(this.doc);
			await this.persistence.whenSynced;
			// Opening creates the database, so from here on the store exists, whatever
			// `existed()` found before (it is memoized and would stay false).
			this.initializedHere = true;
		})();
		await this.opening;
	}

	/**
	 * Resolves once every change made so far is committed to IndexedDB. y-indexeddb
	 * writes updates in the background and doesn't report when they are done, so a
	 * caller that must not lose a write (a restore, a save followed by navigation)
	 * awaits this. A read transaction on the updates store is queued behind the
	 * pending write transactions, so it completes only after they have.
	 */
	protected async flush(): Promise<void> {
		const db = this.persistence?.db;
		if (!db) return;
		await new Promise<void>((resolve, reject) => {
			const tx = db.transaction('updates', 'readonly');
			tx.objectStore('updates').count();
			tx.oncomplete = () => resolve();
			tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('IndexedDB flush aborted'));
		});
	}

	/**
	 * Initialized once the IndexedDB database exists, i.e. the store was opened
	 * on this device before (by `initialize()`, or by merging in another
	 * device's state). Nothing is kept inside the document for this.
	 */
	async isInitialized(): Promise<boolean> {
		return this.initializedHere || (await this.existed());
	}

	/** Creates the (empty) database. */
	async initialize(): Promise<void> {
		await this.ready();
		this.initializedHere = true;
	}

	/** Whether changes merged here wait for earlier ones. They are not saved until those arrive. */
	async hasPending(): Promise<boolean> {
		await this.ready();
		return !!(this.doc.store.pendingStructs || this.doc.store.pendingDs);
	}

	/** The full document state as a Yjs update, for backup or relay to other devices. */
	async exportState(): Promise<Uint8Array> {
		await this.ready();
		return Y.encodeStateAsUpdate(this.doc);
	}

	/**
	 * Merge a Yjs update (e.g. another device's exported state) into the document.
	 * Idempotent. Returns what the merge changed, for a one-off report; nothing
	 * is kept, so a later call can't tell what an earlier one did.
	 */
	async importState(
		update: Uint8Array,
		{ relay = true, origin = REMOTE_ORIGIN }: { relay?: boolean; origin?: unknown } = {}
	): Promise<RecordChange<R>[]> {
		await this.ready();
		return this.serial(async () => {
			this.checkIncoming(update);
			const local = readMeta(this._doc);
			const remote = readUpdateMeta(update);
			// The sender reset its document after ours: this device's document is from a retired generation.
			if (remote.resetId > local.resetId) return this.adopt(update, remote, origin);
			// Operations from before our own reset would bring back what was deleted; ignore them.
			if (hasRetiredOps(update, local.retired)) return [];
			return this.merge(update, relay, origin);
		});
	}

	/**
	 * @param relay Re-upload this device's delta after a merge. Peers relay what they merge;
	 *   the remote storage already holds the merged records, so it passes `false`.
	 * @param origin Transaction origin of the merge; `BUCKET_ORIGIN` for the remote storage.
	 */
	private async merge(
		update: Uint8Array,
		relay: boolean,
		origin: unknown
	): Promise<RecordChange<R>[]> {
		let changed = false;
		const onUpdate = () => {
			changed = true;
		};
		const changes: RecordChange<R>[] = [];
		const onRecords = (event: Y.YMapEvent<R>) => {
			for (const [id, change] of event.changes.keys) {
				const before = change.oldValue as R | undefined;
				const after = this.records.get(id);
				// A record rewritten with identical content isn't a change worth reporting.
				if (change.action === 'update' && JSON.stringify(before) === JSON.stringify(after))
					continue;
				changes.push({ id, action: change.action, before, after });
			}
		};
		this.doc.on('update', onUpdate);
		this.records.observe(onRecords);
		try {
			Y.applyUpdate(this.doc, update, origin);
		} finally {
			this.doc.off('update', onUpdate);
			this.records.unobserve(onRecords);
		}
		// Merged records reach other devices through this device's own file too,
		// but a no-op merge leaves nothing new to upload.
		if (changed) {
			if (relay) this.uploadChanges();
			await this.flush();
		}
		return changes;
	}

	/**
	 * Dry run of `importState` for several updates in turn, each on top of the ones before it:
	 * what each would change. Works on a copy, so nothing is written.
	 */
	async previewImport(updates: Uint8Array[]): Promise<RecordChange<R>[][]> {
		await this.ready();
		let doc = new Y.Doc();
		Y.applyUpdate(doc, Y.encodeStateAsUpdate(this._doc));
		try {
			const result: RecordChange<R>[][] = [];
			for (const update of updates) {
				const local = readMeta(doc);
				const remote = readUpdateMeta(update);
				if (remote.resetId > local.resetId) {
					// The sender reset its document: ours would be replaced by theirs, keeping what
					// the sender had not seen (see `adopt()`).
					const records = doc.getMap<R>(this.recordsKey);
					const unseen = this.recordsBeyond(
						doc,
						toVector(remote.retired),
						new Map(records.entries())
					);
					const next = new Y.Doc();
					Y.applyUpdate(next, update);
					const nextRecords = next.getMap<R>(this.recordsKey);
					for (const [id, record] of unseen) nextRecords.set(id, record);
					result.push(diffRecords(records, nextRecords));
					doc.destroy();
					doc = next;
				} else if (hasRetiredOps(update, local.retired)) {
					result.push([]);
				} else {
					result.push(applyObserved(doc, this.recordsKey, update));
				}
			}
			return result;
		} finally {
			doc.destroy();
		}
	}

	/**
	 * Whether `importState` would ignore `update` altogether, because it was made before this
	 * document was reset.
	 */
	async wouldIgnore(update: Uint8Array): Promise<boolean> {
		await this.ready();
		const local = readMeta(this._doc);
		return readUpdateMeta(update).resetId <= local.resetId && hasRetiredOps(update, local.retired);
	}

	/**
	 * Dry run of an upload: what this device's state would change in the documents other devices
	 * build from `bucketStates` (the files already in the bucket). Nothing is written.
	 */
	async previewExportOnto(bucketStates: Uint8Array[]): Promise<RecordChange<R>[]> {
		await this.ready();
		const doc = new Y.Doc();
		try {
			for (const state of bucketStates) Y.applyUpdate(doc, state);
			return applyObserved(doc, this.recordsKey, Y.encodeStateAsUpdate(this._doc));
		} finally {
			doc.destroy();
		}
	}

	/**
	 * The record changes that an upload would carry, from what is on this device alone: records
	 * written beyond `sent`, the state vector of what the storage holds, and records deleted by
	 * `captured`, the changes waiting to be uploaded. A record that the storage never had and that
	 * is gone again is left out.
	 */
	async unsentChanges(
		sent: Map<number, number>,
		captured: Uint8Array[]
	): Promise<UnsentChange<R>[]> {
		await this.ready();
		const isSent = (id: { client: number; clock: number }) => id.clock < (sent.get(id.client) ?? 0);
		const isWaitingDeletion = deletionsIn(captured);
		const changes: UnsentChange<R>[] = [];
		for (const [id, item] of this._records._map) {
			// To the left of a key's current value are its earlier ones; the first created the record.
			let first = item;
			while (first.left) first = first.left;
			if (!item.deleted) {
				if (isSent(item.id)) continue;
				const action = isSent(first.id) ? 'update' : 'add';
				changes.push({ id, action, record: this._records.get(id) });
			} else if (isSent(first.id) && isWaitingDeletion(item.lastId.client, item.lastId.clock)) {
				changes.push({ id, action: 'delete' });
			}
		}
		return changes;
	}

	/** What this document holds beyond the state vector `since` (client -> clock), as a Yjs update. */
	async exportDelta(since: Map<number, number>): Promise<Uint8Array> {
		await this.ready();
		return Y.encodeStateAsUpdate(this.doc, Y.encodeStateVector(since));
	}

	/**
	 * Writes `upserts` and removes `deletes` directly, as new local changes, not a merge. For a
	 * partial restore: the record as it is in a source becomes the current one here.
	 */
	async writeRecords(upserts: Map<string, R>, deletes: Iterable<string> = []): Promise<void> {
		await this.ready();
		await this.serial(async () => {
			this.doc.transact(() => {
				for (const [id, record] of upserts) this.records.set(id, record);
				for (const id of deletes) this.records.delete(id);
			});
			this.uploadChanges();
			await this.flush();
		});
	}

	/** How many records the document holds now. */
	async recordCount(): Promise<number> {
		await this.ready();
		return this._records.size;
	}

	/** Whether the document has ever held anything. False when new or just destroyed. */
	async hasHistory(): Promise<boolean> {
		await this.ready();
		return Y.decodeStateVector(Y.encodeStateVector(this._doc)).size > 0;
	}

	/** State vector, describing which updates this document already has. */
	async stateVector(): Promise<Uint8Array> {
		await this.ready();
		return Y.encodeStateVector(this.doc);
	}

	/**
	 * Hash of the document's content: the state vector plus the delete set, so
	 * deletions count too. Equal on two devices exactly when they hold the same
	 * records.
	 */
	async contentHash(): Promise<string> {
		await this.ready();
		return sha256Hex(Y.encodeSnapshot(Y.snapshot(this.doc)) as Uint8Array<ArrayBuffer>);
	}

	/**
	 * Two-way sync step for a peer: merges the peer's full state and returns the
	 * updates the peer is still missing, computed from the state vector of what
	 * it sent.
	 */
	async mergeAndDiff(remoteState: Uint8Array): Promise<Uint8Array> {
		const remoteVector = Y.encodeStateVectorFromUpdate(remoteState);
		await this.importState(remoteState);
		return Y.encodeStateAsUpdate(this.doc, remoteVector);
	}

	/** The updates a peer is missing, given its full state, without merging that state in. */
	async diffOnly(remoteState: Uint8Array): Promise<Uint8Array> {
		await this.ready();
		return Y.encodeStateAsUpdate(this.doc, Y.encodeStateVectorFromUpdate(remoteState));
	}

	/**
	 * Calls `callback` whenever the set of records changes, whatever the
	 * cause (local edit, merge from another device, clear). Returns the unsubscribe function.
	 */
	subscribe(callback: () => void): () => void {
		// The map exists from construction, so this works before the database is open;
		// the initial load from IndexedDB is reported as a change too.
		this.recordListeners.add(callback);
		this._records.observe(callback);
		return () => {
			this.recordListeners.delete(callback);
			this._records.unobserve(callback);
		};
	}

	/**
	 * Calls `handler` for every update to the document, with its transaction origin
	 * (none for a local edit). Unlike `doc.on('update')`, it keeps working after a reset.
	 * Returns the unsubscribe function.
	 */
	onUpdate(handler: UpdateHandler): () => void {
		this.updateListeners.add(handler);
		this._doc.on('update', handler);
		return () => {
			this.updateListeners.delete(handler);
			this._doc.off('update', handler);
		};
	}

	/**
	 * Every tab holds a document of its own, and the database does not tell one tab of what another
	 * wrote. Without this, a tab would go on showing old records, and writing over newer ones.
	 */
	private joinTabs(): BroadcastChannel | undefined {
		if (typeof BroadcastChannel === 'undefined') return undefined;
		const channel = new BroadcastChannel(`cashier-store:${this.dbName}`);
		// Changes made here (no origin) and merges done here. Not what another tab sent, and not
		// the load from the database.
		this.leaveTabs = this.onUpdate((update, origin) => {
			if (this.closed || this.replacing) return;
			if (origin === null || origin === undefined || typeof origin === 'string') {
				if (origin !== TAB_ORIGIN) channel.postMessage(update);
			}
		});
		channel.onmessage = async ({ data }: MessageEvent<Uint8Array | ReplacedMessage>) => {
			try {
				if (this.closed) return;
				if (ArrayBuffer.isView(data)) {
					// The same path as a merge from elsewhere, so the change is serialized with this
					// tab's own writes, adopts a reset relayed from another tab, and fires the local
					// subscribers and the upload queue in this tab too. `TAB_ORIGIN` keeps the update
					// from being echoed back, and from being saved again (the sending tab saved it).
					await this.importState(data, { origin: TAB_ORIGIN });
				} else if (data?.replaced && this.opening) {
					// A store this tab never opened has nothing to reload: opening it reads the new state.
					await this.opening;
					if (!this.closed) await this.serial(() => this.reloadFromDatabase());
				}
			} catch (e) {
				// A reset this tab chose to wait for changed nothing here.
				if (e instanceof AdoptDeclinedError) return;
				// A message that can't be applied (or a closing database) must not break the channel;
				// the database holds the state for the next load.
				console.warn('[store] Could not take over a change from another tab:', e);
			}
		};
		return channel;
	}

	/**
	 * Opens the persistence of `doc`. Changes relayed in from another tab are not written again:
	 * that tab saves them itself, and y-indexeddb would otherwise store every update whose origin
	 * isn't the persistence. They still reach `doc`, and its subscribers, as usual.
	 */
	private openPersistence(doc: Y.Doc): IndexeddbPersistence {
		const persistence = new IndexeddbPersistence(this.dbName, doc);
		const store = persistence._storeUpdate;
		doc.off('update', store);
		persistence._storeUpdate = (update, origin) => {
			if (origin === TAB_ORIGIN) return;
			try {
				store(update, origin);
			} catch {
				// The database was deleted or closed by another tab replacing the document; its
				// 'replaced' message follows and reloads this one.
			}
		};
		// destroy() detaches _storeUpdate by property, so it takes this one off again.
		doc.on('update', persistence._storeUpdate);
		return persistence;
	}

	/** Stops listening to other tabs, and stops telling them of changes. For a store that is no longer used, e.g. in tests. */
	close(): void {
		this.closed = true;
		this.leaveTabs?.();
		this.leaveTabs = undefined;
		this.channel?.close();
	}

	/**
	 * Another tab replaced its document and saved the result. Loads that into a new document,
	 * without clearing the database (that was done) or telling the other tabs again.
	 */
	private async reloadFromDatabase(): Promise<void> {
		const next = new Y.Doc();
		// Closes the connection, which the other tab's deletion of the database would close anyway.
		await this.persistence?.destroy();
		this.persistence = this.openPersistence(next);
		await this.persistence.whenSynced;
		this.initializedHere = true;
		this.swapDoc(next);
		for (const callback of this.recordListeners) callback();
		this.notifyReplaced('tab');
	}

	/**
	 * Calls `handler` after the document was replaced by a new generation: `reset` here, or `adopt`
	 * of another device's reset. What was captured from the old document no longer applies.
	 * Returns the unsubscribe function.
	 */
	onReplaced(handler: (reason: ReplaceReason) => void): () => void {
		this.replaceListeners.add(handler);
		return () => {
			this.replaceListeners.delete(handler);
		};
	}

	/**
	 * Registers a check, asked before another device's reset is adopted, of whether this device
	 * has changes it has not uploaded yet (resolves to true). Returns the unsubscribe function.
	 */
	onAdoptCheck(check: () => Promise<boolean>): () => void {
		this.adoptChecks.add(check);
		return () => {
			this.adoptChecks.delete(check);
		};
	}

	private notifyReplaced(reason: ReplaceReason): void {
		for (const handler of this.replaceListeners) handler(reason);
	}

	/**
	 * Throws when `update`, a saved state or changes from elsewhere, must not be merged. Nothing
	 * is checked unless a store overrides it.
	 */
	protected checkIncoming(_update: Uint8Array): void {}

	/** Sends this device's changes on, if the automatic upload is on. */
	protected uploadChanges(): void {
		scheduleUpload();
	}

	/** Runs `task` after every earlier one has finished, so documents are never swapped under a merge. */
	protected serial<T>(task: () => Promise<T>): Promise<T> {
		const run = this.queue.then(task);
		this.queue = run.catch(() => undefined);
		return run;
	}

	/**
	 * Throws away the document and its history, including every tombstone, and starts a
	 * fresh one that carries a reset marker. Only allowed while no records are left, so
	 * nothing is lost here; delete them first.
	 *
	 * Other devices recognise the marker when they next merge this document: they replace
	 * their own document with it, and refuse any later update that still carries operations
	 * from before the reset, so deleted records can't come back. Records such a device
	 * created that this one never saw are kept (see `adopt()`).
	 */
	async reset(): Promise<void> {
		await this.ready();
		await this.serial(async () => {
			if (this._records.size > 0) {
				throw new Error('Delete all records before resetting');
			}
			await beforeRiskyOperation('reset');
			const meta = readMeta(this._doc);
			const retired = toVector(meta.retired);
			for (const [client, clock] of Y.decodeStateVector(Y.encodeStateVector(this._doc))) {
				retired.set(client, Math.max(retired.get(client) ?? 0, clock));
			}
			const next = new Y.Doc();
			await this.replaceDoc(next, () => {
				next.transact(() => {
					const nextMeta = next.getMap<unknown>(META_KEY);
					nextMeta.set('resetId', ulid());
					nextMeta.set('retired', Object.fromEntries(retired));
				});
			});
			this.notifyReplaced('reset');
			this.uploadChanges();
		});
	}

	/**
	 * Deletes this device's copy: the records and the whole history, leaving an empty store that
	 * has never held anything. Unlike `reset()` it works while records remain, leaves no reset
	 * marker, and says nothing to other devices.
	 *
	 * Don't call this directly while the store may be synced: use `destroyLocalStore()` in
	 * `sync/deltaSyncRegistry.ts`, or the saved sync progress would make later syncs skip what
	 * this store no longer has.
	 */
	async destroy(): Promise<void> {
		await this.ready();
		await this.serial(async () => {
			await this.replaceDoc(new Y.Doc(), () => {});
			this.notifyReplaced('destroy');
		});
	}

	/**
	 * Replaces this device's document with `update`, the state of a document that was reset
	 * on another device. Records created here that the resetting device had not seen when
	 * it reset (they lie beyond `remote.retired`) are carried over to the new document and
	 * the user is told; everything else is dropped, as it was already archived.
	 */
	private async adopt(
		update: Uint8Array,
		remote: ResetMeta,
		origin: unknown
	): Promise<RecordChange<R>[]> {
		const before = new Map(this._records.entries());
		const unseen = this.recordsBeyond(this._doc, toVector(remote.retired), before);

		// Records here that the other device deleted are dropped. That is harmless when everything
		// here was synced, but changes not uploaded yet (an edit to such a record) are lost with
		// them, so the user is asked first. If they wait, nothing is changed.
		const dropped = before.size - unseen.size;
		if (dropped > 0 && adoptConfirm) {
			const unsent = (await Promise.all([...this.adoptChecks].map((check) => check()))).some(
				Boolean
			);
			if (unsent && !(await adoptConfirm({ kind: this.kind, carried: unseen.size, dropped }))) {
				throw new AdoptDeclinedError();
			}
		}

		await beforeRiskyOperation('adopt');

		const next = new Y.Doc();
		await this.replaceDoc(next, () => {
			Y.applyUpdate(next, update, origin);
			if (unseen.size > 0) {
				next.transact(() => {
					const nextRecords = next.getMap<R>(this.recordsKey);
					for (const [id, record] of unseen) nextRecords.set(id, record);
				});
			}
		});
		this.notifyReplaced('adopt');
		if (unseen.size > 0) {
			const what = {
				xacts: 'working set was',
				scx: 'scheduled transactions were',
				settings: 'shared settings were'
			}[this.kind];
			notifier.warning(
				`The ${what} reset on another device. ${unseen.size} record(s) on this device that it had not seen were kept.`
			);
		}
		this.uploadChanges();

		const changes: RecordChange<R>[] = [];
		for (const [id, after] of this._records) {
			const old = before.get(id);
			if (!old) changes.push({ id, action: 'add', after });
			else if (JSON.stringify(old) !== JSON.stringify(after))
				changes.push({ id, action: 'update', before: old, after });
		}
		for (const [id, old] of before) {
			if (!this._records.has(id)) changes.push({ id, action: 'delete', before: old });
		}
		return changes;
	}

	/** The records in `live`, those of `doc`, whose creating operation lies beyond the state vector `seen`. */
	private recordsBeyond(
		doc: Y.Doc,
		seen: Map<number, number>,
		live: Map<string, R>
	): Map<string, R> {
		const items = doc.getMap<R>(this.recordsKey)._map;
		return new Map(
			[...live].filter(([id]) => {
				let item = items.get(id);
				if (!item) return false;
				// To the left of a key's current value are its earlier ones; the first is the one
				// that created the record. So a record that was merely edited counts as seen.
				while (item.left) item = item.left;
				return item.id.clock >= (seen.get(item.id.client) ?? 0);
			})
		);
	}

	/**
	 * Swaps in `next` as the document: deletes the persisted database, attaches `next` to a
	 * new one, moves subscribers over, and runs `populate`. Resolves once it is all committed.
	 */
	private async replaceDoc(next: Y.Doc, populate: () => void): Promise<void> {
		await this.persistence?.clearData();
		this.persistence = this.openPersistence(next);
		await this.persistence.whenSynced;

		this.replacing = true;
		try {
			this.swapDoc(next);
			populate();
		} finally {
			this.replacing = false;
		}
		await this.flush();
		// Subscribers watch the new map from here on, so tell them about the swap itself.
		for (const callback of this.recordListeners) callback();
		// Other tabs reload what was just saved, instead of keeping (and writing back) the old records.
		this.channel?.postMessage({ replaced: true } satisfies ReplacedMessage);
	}

	/** Makes `next` the document, moving the subscribers over. */
	private swapDoc(next: Y.Doc): void {
		const previous = this._doc;
		for (const callback of this.recordListeners) this._records.unobserve(callback);
		for (const handler of this.updateListeners) previous.off('update', handler);
		this._doc = next;
		this._records = next.getMap<R>(this.recordsKey);
		for (const callback of this.recordListeners) this._records.observe(callback);
		for (const handler of this.updateListeners) next.on('update', handler);
		previous.destroy();
	}

	async clear(): Promise<void> {
		await this.ready();
		await beforeRiskyOperation('delete-all');
		this.doc.transact(() => this.records.clear());
		this.uploadChanges();
		await this.flush();
	}
}
