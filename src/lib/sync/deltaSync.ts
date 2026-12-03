/**
 * Delta sync of a CRDT store through a remote object store (S3, WebDAV). See
 * doc/projects/2026-10-16_delta-sync.md.
 *
 * Bucket layout, per store kind:
 * - `crdt/<kind>/snap-<ulid>.ydoc`        full state plus what it covers: the last delta of each device
 * - `crdt/<kind>/<deviceId>.<seq>.upd`    changes of one device, numbered in order
 * - `crdt/<kind>/<deviceId>.<seq>.repair.upd`  a delta that makes good what the storage had lost
 *
 * The names are flat (no folder per device), so any store that lists a folder can hold them.
 *
 * A device writes only its own deltas and never overwrites an object. Updates are idempotent and
 * commutative, so applying one twice or out of order is harmless.
 */
import * as Y from 'yjs';
import { decodeTime, ulid } from 'ulid';
import {
	AdoptDeclinedError,
	BUCKET_ORIGIN,
	REMOTE_ORIGIN,
	type ReplaceReason,
	type UnsentChange
} from '#lib/storage/crdtDocStore';
import type { SettingsMeeting } from '#lib/storage/crdtSettingsStore';
import type { DocKind } from '#lib/sync/ydocDevices';
import { isDerivedId } from './deviceId';
import { ObjectRejectedError, type RemoteStore } from './remoteStore';
import {
	hasNumber,
	intersectRanges,
	parseDeviceRanges,
	setRanges,
	withoutNumbers,
	type DeviceRanges
} from './numberRanges';

/** Every document delta sync carries, in the order they are synced. */
export const DOC_KINDS: readonly DocKind[] = ['settings', 'xacts', 'scx'];

export const isDocKind = (value: unknown): value is DocKind =>
	(DOC_KINDS as readonly unknown[]).includes(value);

/**
 * Why nothing of a document is synced with a remote for now (see `DeltaDoc.meeting`): `choice`,
 * the user has to choose between values; `unreadable`, what the storage holds cannot be compared,
 * e.g. because no device that wrote it is trusted.
 */
export type Hold =
	| { reason: 'choice'; meeting: SettingsMeeting }
	/** `deviceIds`: the devices that uploaded it and whose data is not merged here. */
	| { reason: 'unreadable'; deviceIds: string[] };

/** What to tell the user about a document that is not synced for now. */
export const heldMessage = (reason: Hold['reason']): string =>
	reason === 'choice'
		? 'Shared settings: not synced until you choose between the values that differ.'
		: 'Shared settings: not synced yet. First trust at least one device that uploaded to this storage, and do not set it to read-only. It may be an earlier installation on this device.';

/** Yjs state vector as JSON: client id -> clock. */
export type StateVectorJson = Record<string, number>;

/** What this device remembers between syncs; one per store kind. */
export interface DeltaState {
	/** Number for this device's next delta. */
	nextSeq: number;
	/** Newest snapshot applied here. */
	snapId: string | null;
	/** Highest delta of each device that was applied here (or is covered by an applied snapshot). */
	applied: Record<string, number>;
	/**
	 * Numbers below `applied` that were not there when this device read past them. They are read if
	 * they turn up. Those that are not `quiet` are shown to the user.
	 */
	missing?: DeviceRanges;
	/**
	 * Deltas read while the document waited for an earlier change. Yjs keeps what waits in memory
	 * only, so they are read again until nothing waits.
	 */
	waiting?: Record<string, number[]>;
	/** The same for a snapshot: its id. */
	waitingSnapshot?: string;
	/** What the newest snapshot this device applied or wrote includes. */
	base?: SnapshotIndex;
	/** The files gone from the storage that it was last compared for (see `compare`). */
	compared?: string;
	/** What the bucket is known to hold: its snapshot and every delta applied or uploaded here. */
	bucketSV: StateVectorJson;
	/** Changes not yet uploaded, as one Yjs update in base64. */
	outbox: string | null;
	/** Legacy per-device state files already merged: device -> `size|modified` at that time. */
	legacy?: Record<string, string>;
	/** The acknowledgement last published (JSON), to publish only when it changed. */
	acked?: string;
	/** This device reset its document: the bucket still needs the new generation's snapshot. */
	pendingSnapshot?: boolean;
	/**
	 * The device ID that `nextSeq` and `acked` belong to. A device that switches to a key-derived ID
	 * starts at delta 1 under it, as readers expect of a device they have not seen (see `load`).
	 */
	owner?: string;
	/** Legacy IDs of this device whose objects were removed from the bucket (see `retire`). */
	retired?: string[];
	/**
	 * This device destroyed its copy of the document and has not got it back from this bucket yet
	 * (see `stateAfterDestroy`). Until a download applies everything without a problem, this
	 * device's own objects are applied like any other, every download starts from the beginning,
	 * and nothing is removed from the bucket or published about what this device holds.
	 */
	rebuilding?: boolean;
	/** Which destroy of the local store this progress was started after. */
	epoch?: string;
	/** Removals of devices after which the storage was compared with this device (see `removals`). */
	checkedRemovals?: string[];
	/**
	 * This device's document and what this remote holds have met (see `DeltaDoc.meeting`), so it
	 * is not looked at again before syncing. Not kept when the document is destroyed.
	 */
	met?: boolean;
}

/** What this device tells the others it has applied, so they can compact. Own deltas not included. */
export interface DeltaAck {
	snapId: string | null;
	applied: Record<string, number>;
}

/** Compact when this many delta objects have piled up, or the newest snapshot is this old. */
export const COMPACT_MIN_DELTAS = 30;
export const COMPACT_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
/** A device whose acknowledgement is older than this no longer holds back clean-up. */
export const ACK_ACTIVE_WINDOW_MS = 30 * 24 * 3600 * 1000;
/** Nothing the app writes is this large; a larger object is not read. */
export const MAX_OBJECT_BYTES = 64 * 1024 * 1024;
/**
 * An emptied document keeps the ids of everything that was in it. Resetting it is worth the
 * trouble from this size on (a fresh one is about 100 bytes).
 */
export const RESET_MIN_STATE_BYTES = 2048;

export interface DeltaStateStorage {
	load(): Promise<DeltaState | null>;
	save(state: DeltaState): Promise<void>;
}

/** The part of a CRDT store that delta sync needs (see `CrdtDocStore`). */
export interface DeltaDoc {
	stateVector(): Promise<Uint8Array>;
	/** Whether it holds changes that wait for earlier ones, which are not saved. */
	hasPending(): Promise<boolean>;
	exportState(): Promise<Uint8Array>;
	exportDelta(since: Map<number, number>): Promise<Uint8Array>;
	/** Called when the document is replaced by a new generation (reset, or adopting another's). */
	onReplaced?(handler: (reason: ReplaceReason) => void): () => void;
	/** Registers a check, asked before another device's reset is adopted, for changes not uploaded yet. */
	onAdoptCheck?(check: () => Promise<boolean>): () => void;
	/** How many records the document holds. Needed to reset it automatically. */
	recordCount?(): Promise<number>;
	/** Replaces the document by a fresh one, which only works while it holds no records. */
	reset?(): Promise<void>;
	importState(
		update: Uint8Array,
		opts: { relay?: boolean; origin?: unknown }
	): Promise<readonly unknown[]>;
	/**
	 * Dry run of `importState` for several updates in turn: the record changes each would make.
	 * Needed by `DeltaSync.review`.
	 */
	previewImport?(updates: Uint8Array[]): Promise<readonly (readonly { id: string }[])[]>;
	/** The record changes an upload would carry (see `CrdtDocStore`). Needed by `DeltaSync.waiting`. */
	unsentChanges?(
		sent: Map<number, number>,
		captured: Uint8Array[]
	): Promise<UnsentChange<unknown>[]>;
	/**
	 * For a document whose values must not be merged without a question when it was made
	 * separately from the remote's: what the user has to decide before `updates`, everything the
	 * remote holds, may be merged, or null when there is nothing to ask. Asked before this device
	 * first takes from a remote or adds to it.
	 */
	meeting?(updates: Uint8Array[]): Promise<SettingsMeeting | null>;
	onUpdate(handler: (update: Uint8Array, origin: unknown) => void): () => void;
}

// --- object keys and formats ---

const pad = (seq: number) => String(seq).padStart(6, '0');

export const kindPrefix = (kind: DocKind) => `crdt/${kind}/`;
export const snapshotKey = (kind: DocKind, id: string) => `${kindPrefix(kind)}snap-${id}.ydoc`;
/** Start of every object a device wrote: its deltas, and its legacy state file. */
export const deviceDeltaPrefix = (kind: DocKind, deviceId: string) =>
	`${kindPrefix(kind)}${deviceId}.`;
export const deltaKey = (kind: DocKind, deviceId: string, seq: number, repair = false) =>
	`${deviceDeltaPrefix(kind, deviceId)}${pad(seq)}${repair ? '.repair' : ''}.upd`;
export const legacyKey = (kind: DocKind, deviceId: string) => `${kindPrefix(kind)}${deviceId}.ydoc`;

/** What a device has applied, for the others to read before they compact. Rewritten when it changes. */
export const ackKey = (kind: DocKind, deviceId: string) => `${kindPrefix(kind)}${deviceId}.ack`;

export type ParsedKey =
	| { type: 'snapshot'; id: string }
	/**
	 * `repair`: with the rest of the storage, it holds everything its device held, so nothing is
	 * missing from that device's earlier numbers any more.
	 */
	| { type: 'delta'; deviceId: string; seq: number; repair?: true }
	| { type: 'ack'; deviceId: string }
	/** `crdt/<kind>/<deviceId>.ydoc`: the whole state of one device, as the app wrote it before delta sync. */
	| { type: 'legacy'; deviceId: string };

/** What an object under `crdt/<kind>/` is; null for anything else (strangers). */
export function parseKey(kind: DocKind, key: string): ParsedKey | null {
	const rest = key.startsWith(kindPrefix(kind)) ? key.slice(kindPrefix(kind).length) : null;
	if (rest === null) return null;
	const snap = /^snap-([0-9A-Za-z]+)\.ydoc$/.exec(rest);
	if (snap) return { type: 'snapshot', id: snap[1] };
	const delta = /^([^/.]+)\.(\d+)(\.repair)?\.upd$/.exec(rest);
	if (delta) {
		const parsed = { type: 'delta' as const, deviceId: delta[1], seq: Number(delta[2]) };
		return delta[3] ? { ...parsed, repair: true } : parsed;
	}
	const ack = /^([^/.]+)\.ack$/.exec(rest);
	if (ack) return { type: 'ack', deviceId: ack[1] };
	const legacy = /^([^/.]+)\.ydoc$/.exec(rest);
	if (legacy) return { type: 'legacy', deviceId: legacy[1] };
	return null;
}

/** The device that wrote an object, or null for a snapshot (written by whichever device compacted). */
export function deviceOfKey(kind: DocKind, key: string): string | null {
	const parsed = parseKey(kind, key);
	return parsed && parsed.type !== 'snapshot' ? parsed.deviceId : null;
}

/** What a snapshot includes. */
export interface SnapshotIndex {
	id: string;
	/** Highest delta of each device that it includes. */
	coverage: Record<string, number>;
	/** The numbers below that which it does not include. */
	missing: DeviceRanges;
}

export interface SnapshotContent {
	coverage: Record<string, number>;
	missing?: DeviceRanges;
	update: Uint8Array;
}

/**
 * A snapshot object: 4-byte header length, the JSON header `{ coverage, missing }`, then the Yjs
 * update.
 */
export function encodeSnapshot({ coverage, missing, update }: SnapshotContent): Uint8Array {
	const gaps = missing && Object.keys(missing).length ? missing : undefined;
	const header = new TextEncoder().encode(JSON.stringify({ coverage, missing: gaps }));
	const out = new Uint8Array(4 + header.length + update.length);
	new DataView(out.buffer).setUint32(0, header.length);
	out.set(header, 4);
	out.set(update, 4 + header.length);
	return out;
}

export function decodeSnapshot(bytes: Uint8Array): Required<SnapshotContent> {
	if (bytes.length < 4) throw new Error('Snapshot is too short');
	const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
	if (4 + headerLength > bytes.length) throw new Error('Snapshot header is truncated');
	const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerLength)));
	const coverage: Record<string, number> = {};
	for (const [device, seq] of Object.entries(header?.coverage ?? {})) {
		if (typeof seq === 'number' && Number.isFinite(seq)) coverage[device] = seq;
	}
	const missing = parseDeviceRanges(header?.missing);
	return { coverage, missing, update: bytes.subarray(4 + headerLength) };
}

// --- small helpers ---

const toBase64 = (bytes: Uint8Array): string => {
	let s = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(s);
};

const fromBase64 = (text: string): Uint8Array =>
	Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/**
 * The clocks an update reaches, per client. Unlike `Y.encodeStateVectorFromUpdate`, which only
 * counts structs that start at clock 0, this works for a delta that begins later.
 */
export function vectorOf(update: Uint8Array): Map<number, number> {
	const reach = new Map<number, number>();
	for (const s of Y.decodeUpdate(update).structs) {
		if (s.constructor.name === 'Skip') continue;
		reach.set(s.id.client, Math.max(reach.get(s.id.client) ?? 0, s.id.clock + s.length));
	}
	return reach;
}

/**
 * Moves each clock in `covered` on over what `update` holds without a gap from there. An update
 * that starts further on does not cover what lies between.
 */
function extend(covered: Map<number, number>, update: Uint8Array): void {
	// In the order of each client's clocks.
	for (const s of Y.decodeUpdate(update).structs) {
		if (s.constructor.name === 'Skip') continue;
		const reach = covered.get(s.id.client) ?? 0;
		if (s.id.clock <= reach) {
			covered.set(s.id.client, Math.max(reach, s.id.clock + s.length));
		}
	}
}

const toMap = (json: StateVectorJson): Map<number, number> =>
	new Map(Object.entries(json).map(([client, clock]) => [Number(client), clock]));

function raise(into: StateVectorJson, from: Map<number, number>): void {
	for (const [client, clock] of from) {
		into[client] = Math.max(into[client] ?? 0, clock);
	}
}

const emptyState = (): DeltaState => ({
	nextSeq: 1,
	snapId: null,
	applied: {},
	bucketSV: {},
	outbox: null
});

/**
 * The progress to continue with after the local store was destroyed: nothing counts as applied
 * and nothing waits to be uploaded. The numbering of this device's deltas goes on where it was,
 * as the other devices skip numbers they have applied.
 */
export function stateAfterDestroy(previous: DeltaState | null, epoch: string): DeltaState {
	return {
		...emptyState(),
		nextSeq: previous?.nextSeq ?? 1,
		owner: previous?.owner,
		retired: previous?.retired,
		checkedRemovals: previous?.checkedRemovals,
		rebuilding: true,
		epoch
	};
}

/** True when the object an adapter returned is missing, e.g. compacted since it was listed. */
class Vanished extends Error {}

/** An object in the bucket that belongs to this store. */
export interface BucketObject {
	key: string;
	type: ParsedKey['type'];
	/** Null for a snapshot. */
	deviceId: string | null;
	size: number;
	lastModified: Date | null;
}

export interface BucketUpdate {
	object: BucketObject;
	update: Uint8Array;
}

export interface DownloadResult {
	/** Objects in the bucket written by other devices (or snapshots). Zero: nobody has uploaded yet. */
	foreign: number;
	/** A newer snapshot was applied. */
	snapshot: boolean;
	/** Deltas applied. */
	deltas: number;
	/** Legacy per-device state files merged. */
	legacy: number;
	/** Records changed by what was applied. */
	changes: number;
	/** The changes themselves, as the store reported them. */
	records: unknown[];
	/** Devices whose deltas were not applied, with the reason (e.g. not trusted). */
	skipped: { deviceId: string; reason: string }[];
	/**
	 * Numbers of trusted devices that are missing from the bucket, to tell the user about: from
	 * `expected` up to, not including, `found`. What follows them is applied.
	 */
	gaps: { deviceId: string; expected: number; found: number }[];
	/** Devices with changes that are not applied, as they wait for earlier ones. */
	waiting: string[];
	errors: { key: string; message: string }[];
	/**
	 * Another device reset the store, which would have dropped records here that have unsent
	 * changes, and the user chose to wait. Nothing was applied in this run.
	 */
	declined: boolean;
	/** Records that came in but are not valid records of the store (see `DeltaSyncOptions.validate`). */
	invalid: { id: string; reason: string }[];
	/** Nothing was applied, as the document is not synced with this remote for now. */
	held?: Hold;
}

/** Numbers that are missing from the bucket. */
export type DeltaGap = DownloadResult['gaps'][number];

/** What `DeltaSync.review` found, by record changes rather than by file listing. */
export interface DeltaReview {
	/** Another trusted device has changes that a download would bring in here. */
	download: boolean;
	/** This device has changes that the bucket lacks. */
	upload: boolean;
	gaps: DeltaGap[];
	/** Objects applied silently because they changed no records here. */
	settled: number;
	/** The document is not synced with this remote for now. */
	held?: Hold;
}

/** What waits to be uploaded, as far as this device can tell on its own. */
export interface Waiting {
	/** Whether the next upload would send something. */
	waiting: boolean;
	/** The records it concerns. Can be empty although something waits. */
	changes: UnsentChange<unknown>[];
	/** Everything is sent, not just changes: after a reset. */
	wholeState: boolean;
	/** After a removal: the storage is compared with this device, and what it lacks is uploaded. */
	comparison: boolean;
}

export interface UploadResult {
	/** The number of the delta written, or null when none was. */
	seq: number | null;
	bytes: number;
	/** Nothing was uploaded, as the document is not synced with this remote for now. */
	held?: Hold;
}

export interface ResetResult {
	reset: boolean;
	/** Why it was not reset. */
	reason?: string;
}

export interface CompactResult {
	/** Id of the snapshot written, or null when there was nothing to compact. */
	snapshot: string | null;
	deleted: number;
	/** Why nothing was done, when that is not simply "nothing to do". */
	skipped?: string;
}

/**
 * Whether it is time to compact, from a listing alone: enough deltas have piled up, or some have
 * waited longer than a week for a snapshot.
 */
export function needsCompaction(objects: BucketObject[], now = Date.now()): boolean {
	const deltas = objects.filter((o) => o.type === 'delta');
	if (!deltas.length) return false;
	if (deltas.length >= COMPACT_MIN_DELTAS) return true;
	const times = (type: BucketObject['type']) =>
		objects.filter((o) => o.type === type && o.lastModified).map((o) => o.lastModified!.getTime());
	const snapshots = times('snapshot');
	// Without a snapshot, the oldest delta is what has been waiting.
	const since = snapshots.length ? Math.max(...snapshots) : Math.min(...times('delta'));
	return Number.isFinite(since) && now - since > COMPACT_MAX_AGE_MS;
}

export interface Removal {
	/** Names this removal, so that removing a device again counts anew. */
	name: string;
	/** The IDs the removed device had. */
	ids: string[];
}

/** What comparing the storage with this device found. */
interface Comparison {
	removals: Removal[];
	/** What to upload as a repair delta; null when nothing is needed. */
	send: Uint8Array | null;
	/** The state vector of what the storage holds. */
	stored: Map<number, number>;
}

export interface DeltaSyncOptions {
	kind: DocKind;
	deviceId: string;
	doc: DeltaDoc;
	remote: RemoteStore;
	storage: DeltaStateStorage;
	/** Why a device's data is not applied here (not trusted, read-only), or null to apply it. */
	ignore?: (deviceId: string) => string | null;
	/**
	 * The removals of other devices that this device knows of. A removal deletes the removed
	 * device's objects, and what others changed afterwards can build on changes that were only in
	 * those. So after each, the next upload compares the storage with this device (see `compare`),
	 * and what is saved about the removed device is forgotten.
	 */
	removals?: () => Promise<Removal[]>;
	/** Checks a record that came in from another device: a reason when it is not valid, else null. */
	validate?: (record: unknown) => string | null;
	/** Told what every listing of the bucket found, e.g. to note when each device was last seen. */
	onListed?: (objects: BucketObject[]) => void;
	/** Told when a download or an upload did not go ahead (see `Hold`), e.g. to ask the user. */
	onHeld?: (hold: Hold) => void;
}

const stampOf = (o: { size: number; lastModified: Date | null }) =>
	`${o.size}|${o.lastModified?.toISOString() ?? ''}`;

export class DeltaSync {
	private o: DeltaSyncOptions;
	private state: DeltaState = emptyState();
	/** Changes captured since the last upload, oldest first. */
	private pending: Uint8Array[] = [];
	/** Captured changes that an upload under way is sending. They stay saved until it is done. */
	private sending: Uint8Array[] = [];
	private loaded?: Promise<void>;
	private detach?: () => void;
	private detachReplaced?: () => void;
	private detachAdoptCheck?: () => void;
	private queue: Promise<unknown> = Promise.resolve();
	/** `close` was called: no new work is taken on. */
	private closing = false;
	/** `close` has finished: the saved progress belongs to someone else now. */
	private closed = false;
	/** The device that `removeDevice` is removing now: nothing more of it is merged. */
	private removing: string | null = null;
	/** The repair deltas seen in the last listing, as `<device>.<seq>`. */
	private repairs = new Set<string>();
	/** Objects fetched for a review, by key. They never change; dropped once applied. */
	private fetched = new Map<string, Uint8Array>();

	constructor(options: DeltaSyncOptions) {
		this.o = options;
	}

	/**
	 * Loads the saved state and starts capturing the document's changes for upload. Call it as
	 * soon as the store exists: changes made before are found later by `healOutbox`, at a cost.
	 */
	async attach(): Promise<void> {
		await this.load();
		if (this.detach || this.closing) return;
		this.detach = this.o.doc.onUpdate((update, origin) => {
			// Local edits have no origin; a peer merge carries REMOTE_ORIGIN. The bucket's own
			// updates, and the load from IndexedDB, are not ours to upload.
			if (origin === BUCKET_ORIGIN) return;
			if (origin !== null && origin !== undefined && origin !== REMOTE_ORIGIN) return;
			this.pending.push(update);
			void this.serial(() => this.persist());
		});
		this.detachReplaced = this.o.doc.onReplaced?.((reason) => this.replaced(reason));
		// While rebuilding, what the document holds came from the bucket or a backup: adopting a
		// reset on top of it needs no question.
		this.detachAdoptCheck = this.o.doc.onAdoptCheck?.(async () =>
			this.state.rebuilding ? false : this.hasUnsent()
		);
	}

	/**
	 * Ends this sync for good: waits for the work under way, then refuses more and never saves
	 * progress again, so that a caller still holding it cannot overwrite what comes after.
	 */
	async close(): Promise<void> {
		this.dispose();
		this.closing = true;
		await this.loaded?.catch(() => undefined);
		await this.queue;
		this.closed = true;
	}

	dispose(): void {
		this.detach?.();
		this.detach = undefined;
		this.detachReplaced?.();
		this.detachReplaced = undefined;
		this.detachAdoptCheck?.();
		this.detachAdoptCheck = undefined;
	}

	/**
	 * A new generation of the document: what was captured, and what we knew of the bucket, belongs
	 * to the old one. After our own reset the bucket also needs the new generation's snapshot,
	 * which the next upload writes.
	 */
	private replaced(reason: ReplaceReason): void {
		// Another tab replaced the document and did all of this; the saved progress is shared.
		if (reason === 'tab') return;
		this.pending = [];
		this.state.bucketSV = {};
		if (reason === 'reset') this.state.pendingSnapshot = true;
		void this.serial(() => this.persist());
	}

	/** Replaces the transport or the ignore list, e.g. when the bucket settings or trust list changed. */
	configure(changes: Partial<Pick<DeltaSyncOptions, 'remote' | 'ignore'>>): void {
		this.o = { ...this.o, ...changes };
	}

	private load(): Promise<void> {
		this.loaded ??= (async () => {
			this.state = (await this.o.storage.load()) ?? emptyState();
			const { deviceId } = this.o;
			if (this.state.owner !== deviceId) {
				// Progress saved under another ID, or before IDs were recorded and this one is key-derived:
				// the device switched. Its deltas count from 1 under the new ID, and the old acknowledgement is not its own.
				if (this.state.owner !== undefined || isDerivedId(deviceId)) {
					this.state.nextSeq = 1;
					this.state.acked = undefined;
				}
				this.state.owner = deviceId;
			}
			if (this.state.outbox) this.pending.unshift(fromBase64(this.state.outbox));
		})();
		return this.loaded;
	}

	private serial<T>(task: () => Promise<T>): Promise<T> {
		if (this.closing) {
			return Promise.reject(new Error('The local store was destroyed meanwhile. Sync again.'));
		}
		const run = this.queue.then(task);
		this.queue = run.catch(() => undefined);
		return run;
	}

	private async persist(): Promise<void> {
		if (this.closed) return;
		const unsent = [...this.sending, ...this.pending];
		this.state.outbox = unsent.length ? toBase64(Y.mergeUpdates(unsent)) : null;
		await this.o.storage.save(this.state);
	}

	/** The last delta of each device that this device holds, itself included. */
	async coverage(): Promise<Record<string, number>> {
		await this.load();
		return this.coverageNow();
	}

	private coverageNow(): Record<string, number> {
		return { ...this.state.applied, [this.o.deviceId]: this.state.nextSeq - 1 };
	}

	/**
	 * Tells the other devices what this device has applied, so they know which deltas they may
	 * delete. One small object per device and store, written only when that changed. Returns
	 * whether it wrote. This device's own uploads are not part of it, so frequent uploads leave
	 * it alone.
	 */
	async publishAck(): Promise<boolean> {
		await this.load();
		return this.serial(async () => {
			if (this.state.rebuilding) return false;
			const applied = { ...this.state.applied };
			delete applied[this.o.deviceId];
			const ack: DeltaAck = { snapId: this.state.snapId, applied };
			const json = JSON.stringify(ack);
			if (json === this.state.acked) return false;
			await this.o.remote.put(ackKey(this.o.kind, this.o.deviceId), new TextEncoder().encode(json));
			this.state.acked = json;
			await this.persist();
			return true;
		});
	}

	/**
	 * What each active device has applied. A device is active when `isActive` says so (it is
	 * trusted) and its acknowledgement was written within `ACK_ACTIVE_WINDOW_MS`. A device without
	 * an acknowledgement (an old app version, or never synced) does not hold anything back, and one
	 * whose acknowledgement cannot be read holds everything back until it writes a new one.
	 */
	private async readAcks(
		objects: BucketObject[],
		isActive: (deviceId: string) => boolean,
		now: number
	): Promise<Record<string, Record<string, number>>> {
		const acks: Record<string, Record<string, number>> = {};
		for (const o of objects) {
			if (o.type !== 'ack' || !o.deviceId || o.deviceId === this.o.deviceId) continue;
			if (!isActive(o.deviceId)) continue;
			if (o.lastModified && now - o.lastModified.getTime() > ACK_ACTIVE_WINDOW_MS) continue;
			// A forged acknowledgement would let the others delete what this device lacks: ignore it.
			const raw = await this.o.remote.get(o.key).catch(rejectedAsMissing);
			if (!raw) continue;
			try {
				const parsed = JSON.parse(new TextDecoder().decode(raw));
				acks[o.deviceId] = parsed && typeof parsed.applied === 'object' ? parsed.applied : {};
			} catch {
				acks[o.deviceId] = {};
			}
		}
		return acks;
	}

	/**
	 * Compacts when it is time (see `needsCompaction`), judging by the active devices'
	 * acknowledgements. Returns null when it is not time. Pass `force` to compact regardless.
	 */
	async compactIfDue(opts: {
		isActive: (deviceId: string) => boolean;
		force?: boolean;
		now?: number;
	}): Promise<CompactResult | null> {
		await this.load();
		const now = opts.now ?? Date.now();
		const objects = await this.objects();
		if (!opts.force && !needsCompaction(objects, now)) return null;
		return this.compact(await this.readAcks(objects, opts.isActive, now));
	}

	/**
	 * Deletes the legacy state files (`<deviceId>.ydoc`) of devices that have moved on to deltas.
	 * A device's first delta carries everything its legacy file held, so once this device holds
	 * that delta (directly or through a snapshot) the file adds nothing. A device on an old app
	 * version keeps writing its legacy file and is left alone. Returns how many were deleted.
	 */
	async cleanLegacy(): Promise<number> {
		await this.load();
		return this.serial(async () => {
			// This device's own legacy file may be what it still has to get back.
			if (this.state.rebuilding) return 0;
			const coverage = this.coverageNow();
			let deleted = 0;
			for (const o of await this.objects()) {
				if (o.type !== 'legacy' || !o.deviceId || (coverage[o.deviceId] ?? 0) < 1) continue;
				await this.o.remote.delete(o.key);
				deleted++;
			}
			return deleted;
		});
	}

	/**
	 * Resets the document, which throws away the ids of everything ever deleted from it, when that
	 * is worth doing and safe: it holds no records (they were all sorted out), what is left of its
	 * history is more than `RESET_MIN_STATE_BYTES`, and every active trusted device has applied
	 * everything this device has, the deletions included. The new generation is published as a
	 * snapshot at once; the other devices adopt it when they next sync.
	 *
	 * A device that has not synced for a long time (see `ACK_ACTIVE_WINDOW_MS`) is not waited for.
	 * What it created and never uploaded is kept when it adopts the reset; only an edit to a record
	 * that was deleted meanwhile is lost.
	 */
	async resetIfDue(opts: { trusted: string[]; now?: number }): Promise<ResetResult> {
		await this.load();
		const { doc, deviceId } = this.o;
		// A reset replaces the other devices' documents, which must not happen to the settings.
		if (this.o.kind === 'settings') return { reset: false, reason: 'Never reset' };
		if (!doc.recordCount || !doc.reset) return { reset: false, reason: 'Not supported' };
		return this.serial(async () => {
			if ((await doc.recordCount!()) > 0) return { reset: false, reason: 'Records remain' };
			if ((await doc.exportState()).length < RESET_MIN_STATE_BYTES) {
				return { reset: false, reason: 'Nothing worth clearing' };
			}
			const down = await this.downloadRetry();
			if (
				down.errors.length ||
				down.gaps.length ||
				this.hasWaiting() ||
				down.held ||
				this.state.rebuilding
			) {
				return { reset: false, reason: 'Not everything in the bucket could be merged' };
			}
			// What was just merged may have brought records back.
			if ((await doc.recordCount!()) > 0) return { reset: false, reason: 'Records remain' };
			await this.uploadLocked();

			const now = opts.now ?? Date.now();
			const objects = await this.objects();
			const trusted = opts.trusted.filter((id) => id !== deviceId);
			const acks = await this.readAcks(objects, (id) => trusted.includes(id), now);
			const coverage = this.coverageNow();

			for (const id of trusted) {
				const theirs = objects.filter((o) => o.deviceId === id);
				if (!theirs.length) continue; // Never synced: nothing to wait for.
				const ack = acks[id];
				if (!ack) {
					const ackObject = theirs.find((o) => o.type === 'ack');
					const stale =
						ackObject?.lastModified &&
						now - ackObject.lastModified.getTime() > ACK_ACTIVE_WINDOW_MS;
					if (stale) continue;
					return { reset: false, reason: `Waiting for ${id} to sync` };
				}
				for (const [device, seq] of Object.entries(coverage)) {
					if (device !== id && (ack[device] ?? 0) < seq) {
						return { reset: false, reason: `Waiting for ${id} to sync` };
					}
				}
			}

			try {
				await doc.reset!();
			} catch (e) {
				return { reset: false, reason: errorText(e) };
			}
			await this.uploadLocked();
			return { reset: true };
		});
	}

	// --- upload ---

	/**
	 * Adds to the outbox what the document holds beyond what the bucket and the outbox cover:
	 * changes made before `attach`, or an outbox that was lost (IndexedDB cleared, a crash). It
	 * sends more than the changes themselves would (the whole delete set), but it is correct.
	 */
	private async healOutbox(): Promise<Uint8Array | undefined> {
		const covered = toMap(this.state.bucketSV);
		// The outbox may hold later changes and not earlier ones, made before `attach`.
		if (this.pending.length) extend(covered, Y.mergeUpdates(this.pending));
		const own = Y.decodeStateVector(await this.o.doc.stateVector());
		const ahead = [...own].some(([client, clock]) => clock > (covered.get(client) ?? 0));
		if (!ahead) return undefined;
		const added = await this.o.doc.exportDelta(covered);
		this.pending.push(added);
		return added;
	}

	/**
	 * The outbox without what the bucket holds already, as one update; null when nothing is left.
	 * Operations merged from a peer can be in the outbox although another device uploaded them
	 * (it is in `bucketSV` once `learnBucket` read it). Sending them again makes the other devices
	 * see a new delta that has nothing new. The delete set cannot be trimmed, so a deletion merged
	 * from a peer is still sent.
	 */
	private outgoing(): Uint8Array | null {
		if (!this.pending.length) return null;
		const merged = Y.mergeUpdates(this.pending);
		const trimmed = Y.diffUpdate(merged, Y.encodeStateVector(toMap(this.state.bucketSV)));
		const { structs, ds } = Y.decodeUpdate(trimmed);
		return structs.length || ds.clients.size ? trimmed : null;
	}

	/**
	 * Notes in `bucketSV` what other devices' deltas that are not applied here already hold, so
	 * `outgoing` does not send it again. Reads (and caches) those deltas; applies nothing.
	 */
	private async learnBucket(): Promise<void> {
		const { snapshotId, deltas } = this.scan(await this.objects());
		if (snapshotId && (!this.state.snapId || snapshotId > this.state.snapId)) {
			const raw = await this.fetchObject(snapshotKey(this.o.kind, snapshotId));
			if (raw) raise(this.state.bucketSV, vectorOf(decodeSnapshot(raw).update));
		}
		for (const run of this.unapplied(deltas)) {
			// Up to the first missing number: what lies beyond may need what is not there.
			let previous = this.state.applied[run.device] ?? 0;
			for (const seq of run.seqs) {
				if (seq > previous + 1) break;
				previous = Math.max(previous, seq);
				const raw = await this.fetchObject(this.keyOf(run.device, seq));
				if (!raw) break;
				raise(this.state.bucketSV, vectorOf(raw));
			}
		}
	}

	/** An object of the bucket, fetched once: snapshots and deltas are never overwritten. */
	private async fetchObject(key: string): Promise<Uint8Array | null> {
		const cached = this.fetched.get(key);
		if (cached) return cached;
		const raw = await this.o.remote.get(key).catch(rejectedAsMissing);
		if (!raw || oversize(raw.length)) return null;
		this.fetched.set(key, raw);
		return raw;
	}

	/** Forgets cached objects that this device has applied. */
	private pruneFetched(): void {
		for (const key of this.fetched.keys()) {
			const parsed = parseKey(this.o.kind, key);
			const done =
				parsed?.type === 'delta'
					? parsed.seq <= (this.state.applied[parsed.deviceId] ?? 0)
					: parsed?.type === 'snapshot'
						? !!this.state.snapId && parsed.id <= this.state.snapId
						: true;
			if (done) this.fetched.delete(key);
		}
	}

	/** Why another device's data is not applied now, or null (or nothing) to apply it. */
	private ignored(device: string): string | null | undefined {
		return device === this.removing ? 'Device is being removed' : this.o.ignore?.(device);
	}

	/** The key of a delta that the last listing held. */
	private keyOf(device: string, seq: number): string {
		return deltaKey(this.o.kind, device, seq, this.repairs.has(`${device}.${seq}`));
	}

	/** Whether this device has not read the delta: a new number, or one it read past. */
	private isNew(device: string, seq: number): boolean {
		return seq > (this.state.applied[device] ?? 0) || hasNumber(this.state.missing?.[device], seq);
	}

	/** Per other device that is not ignored: the deltas a download would apply for the first time. */
	private unapplied(deltas: Map<string, number[]>): { device: string; seqs: number[] }[] {
		const runs: { device: string; seqs: number[] }[] = [];
		for (const [device, seqs] of deltas) {
			if (device === this.o.deviceId ? !this.state.rebuilding : this.ignored(device)) continue;
			const run = seqs.filter((seq) => this.isNew(device, seq));
			if (run.length) runs.push({ device, seqs: run });
		}
		return runs;
	}

	/** Notes that a delta was applied: what was read past, and whether it has to be read again. */
	private async noteApplied(device: string, seq: number): Promise<void> {
		const state = this.state;
		const done = state.applied[device] ?? 0;
		const missing = (state.missing ??= {});
		let gaps = missing[device] ?? [];
		if (this.repairs.has(`${device}.${seq}`)) {
			gaps = withoutNumbers(gaps, 1, seq);
		} else if (seq > done + 1) {
			// Nothing of the device was ever read here: it may well have started further on.
			gaps = [
				...gaps,
				done ? { from: done + 1, to: seq - 1 } : { from: 1, to: seq - 1, quiet: true }
			];
		} else {
			gaps = withoutNumbers(gaps, seq, seq);
		}
		// Only of the others: this device's own numbers are what it wrote.
		if (device !== this.o.deviceId) setRanges(missing, device, gaps);
		state.applied[device] = Math.max(done, seq);
		if (await this.o.doc.hasPending()) {
			const waiting = (state.waiting ??= {});
			if (!waiting[device]?.includes(seq)) waiting[device] = [...(waiting[device] ?? []), seq];
		}
	}

	/** Takes over what an applied snapshot includes. */
	private async noteSnapshot(index: SnapshotIndex): Promise<void> {
		const state = this.state;
		const missing = (state.missing ??= {});
		for (const [device, covered] of Object.entries(index.coverage)) {
			const done = state.applied[device] ?? 0;
			const high = Math.max(done, covered);
			const beyond = (n: number) => (high > n ? [{ from: n + 1, to: high }] : []);
			// What is missing now is what neither this device nor the snapshot has.
			if (device !== this.o.deviceId) {
				setRanges(
					missing,
					device,
					intersectRanges(
						[...(missing[device] ?? []), ...beyond(done)],
						[...(index.missing[device] ?? []), ...beyond(covered)]
					)
				);
			}
			state.applied[device] = high;
		}
		state.snapId = index.id;
		state.base = index;
		state.waitingSnapshot = (await this.o.doc.hasPending()) ? index.id : undefined;
	}

	/**
	 * Forgets what waited for an earlier change, once nothing waits: what was read again in this
	 * run (`read`), and what a snapshot has taken over since.
	 */
	private async settleWaiting(
		read: Set<string>,
		deltas: Map<string, number[]>,
		base: SnapshotIndex | null
	): Promise<void> {
		if (await this.o.doc.hasPending()) return;
		const waiting = this.state.waiting ?? {};
		for (const [device, seqs] of Object.entries(waiting)) {
			const left = seqs.filter(
				(seq) =>
					!read.has(`${device}.${seq}`) &&
					!(!deltas.get(device)?.includes(seq) && base && includes(base, device, seq))
			);
			if (left.length) waiting[device] = left;
			else delete waiting[device];
		}
	}

	private hasWaiting(): boolean {
		return !!this.state.waitingSnapshot || Object.keys(this.state.waiting ?? {}).length > 0;
	}

	/** Whether something that waited was lost with the document's memory, so it is to be read again. */
	private async mustReadAgain(): Promise<boolean> {
		return this.hasWaiting() && !(await this.o.doc.hasPending());
	}

	/** The missing numbers to tell the user about, of the devices whose data is merged here. */
	private gapsNow(): DeltaGap[] {
		return Object.entries(this.state.missing ?? {}).flatMap(([deviceId, ranges]) =>
			this.ignored(deviceId)
				? []
				: ranges
						.filter((r) => !r.quiet)
						.map((r) => ({ deviceId, expected: r.from, found: r.to + 1 }))
		);
	}

	/** Stops telling the user about what is missing of a device. It is still read if it turns up. */
	async dismissMissing(deviceId: string): Promise<void> {
		await this.load();
		await this.serial(async () => {
			dismissMissingIn(this.state, deviceId);
			await this.persist();
		});
	}

	// --- comparing the storage with this device ---

	/**
	 * The removals after which the storage is still to be compared. None while rebuilding, as this
	 * device does not hold everything then.
	 */
	private async removalsDue(): Promise<Removal[]> {
		if (this.state.rebuilding || !this.o.removals) return [];
		const done = new Set(this.state.checkedRemovals);
		return (await this.o.removals()).filter((r) => !done.has(r.name));
	}

	/** Whether a comparison waits because of a removal. Local only. */
	private async owesComparison(): Promise<boolean> {
		if (!(await this.removalsDue()).length) return false;
		return holdsOperations(await this.o.doc.exportState());
	}

	/** What the newest snapshot in a listing includes; null without one that can be read. */
	private async newestIndex(snapshotId: string | null): Promise<SnapshotIndex | null> {
		if (!snapshotId) return null;
		if (this.state.base?.id === snapshotId) return this.state.base;
		const raw = await this.fetchObject(snapshotKey(this.o.kind, snapshotId));
		if (!raw) return null;
		try {
			const { coverage, missing } = decodeSnapshot(raw);
			return { id: snapshotId, coverage, missing };
		} catch {
			return null;
		}
	}

	/**
	 * The deltas that this device has read or written and that the storage no longer holds, neither
	 * as files nor in the newest snapshot. `signature` names them, '' when there are none.
	 */
	private async lost(objects: BucketObject[]): Promise<{ signature: string; own: boolean }> {
		const { snapshotId, deltas } = this.scan(objects);
		const gone: [string, number][] = [];
		for (const [device, high] of Object.entries(this.coverageNow())) {
			const present = new Set(deltas.get(device));
			for (let seq = 1; seq <= high; seq++) {
				if (!present.has(seq) && !hasNumber(this.state.missing?.[device], seq)) {
					gone.push([device, seq]);
				}
			}
		}
		if (!gone.length) return { signature: '', own: false };
		const index = await this.newestIndex(snapshotId);
		const lost = gone.filter(([device, seq]) => !(index && includes(index, device, seq)));
		if (!lost.length) return { signature: '', own: false };
		return {
			signature: `${snapshotId ?? ''}|${lost.map(([d, seq]) => `${d}.${seq}`).join()}`,
			own: lost.some(([device]) => device === this.o.deviceId)
		};
	}

	/** Whether files are gone that the storage has not been compared for. */
	private async lostUncompared(objects: BucketObject[]): Promise<boolean> {
		if (this.state.rebuilding) return false;
		const { signature } = await this.lost(objects);
		return !!signature && signature !== this.state.compared;
	}

	/**
	 * Builds what the storage holds and looks for what this device has beyond it, deletions
	 * included. Done after a removal, and when files that this device read or wrote are gone;
	 * null otherwise. What the removed devices wrote counts as gone.
	 */
	private async compare(): Promise<Comparison | null> {
		if (this.state.rebuilding) return null;
		const removals = await this.removalsDue();
		const objects = await this.objects();
		const lost = await this.lost(objects);
		if (!removals.length && (!lost.signature || lost.signature === this.state.compared)) {
			return null;
		}
		const removed = new Set(removals.flatMap((r) => r.ids));
		const { snapshotId, deltas, legacy } = this.scan(objects);
		const stored = new Y.Doc();
		const local = new Y.Doc();
		try {
			// What cannot be read or applied counts as not there.
			const add = (update: () => Uint8Array) => {
				try {
					Y.applyUpdate(stored, update());
				} catch (e) {
					console.warn('[delta-sync] An object in the storage cannot be used:', e);
				}
			};
			let index: SnapshotIndex | null = null;
			if (snapshotId) {
				const raw = await this.fetchObject(snapshotKey(this.o.kind, snapshotId));
				if (raw) {
					add(() => decodeSnapshot(raw).update);
					index = await this.newestIndex(snapshotId);
				}
			}
			for (const [device, seqs] of deltas) {
				if (removed.has(device)) continue;
				for (const seq of seqs) {
					if (index && includes(index, device, seq)) continue;
					const raw = await this.fetchObject(this.keyOf(device, seq));
					if (raw) add(() => raw);
				}
			}
			for (const file of legacy) {
				if (removed.has(file.deviceId!)) continue;
				const raw = await this.o.remote.get(file.key).catch(rejectedAsMissing);
				if (raw) add(() => raw);
			}

			Y.applyUpdate(local, await this.o.doc.exportState());
			const vector = Y.encodeStateVector(stored);
			const difference = Y.encodeStateAsUpdate(local, vector);
			const before = Y.snapshot(stored);
			Y.applyUpdate(stored, difference);
			const lacking = !Y.equalSnapshots(before, Y.snapshot(stored));
			// When files of this device's own are gone, a repair is uploaded even if the storage has
			// their content some other way: the others learn from it that they miss nothing.
			const needed = (lacking || lost.own) && holdsOperations(difference);
			return {
				removals,
				send: needed ? difference : null,
				stored: Y.decodeStateVector(vector)
			};
		} finally {
			stored.destroy();
			local.destroy();
		}
	}

	/** After a comparison, and the upload it asked for: it is not made again for the same. */
	private async noteCompared({ removals }: Comparison): Promise<void> {
		const state = this.state;
		if (removals.length) {
			state.checkedRemovals = [...(state.checkedRemovals ?? []), ...removals.map((r) => r.name)];
			// A removed device that is approved again joins anew.
			for (const id of removals.flatMap((r) => r.ids)) this.forgetDevice(id);
		}
		state.compared = (await this.lost(await this.objects())).signature;
	}

	/** Forgets what was read of a device. */
	private forgetDevice(device: string): void {
		delete this.state.applied[device];
		delete this.state.legacy?.[device];
		delete this.state.missing?.[device];
		delete this.state.waiting?.[device];
	}

	/**
	 * Before the first exchange with this remote: whether it has to wait, because the document and
	 * what the remote holds were made separately and differ (see `DeltaDoc.meeting`). The remote
	 * is read as a whole, as only a document's first delta says where it comes from. What this
	 * device uploaded is part of it: after a destroy, the new document is a separate one.
	 */
	private async hold(): Promise<Hold | null> {
		const { doc } = this.o;
		if (!doc.meeting || this.state.met) return null;
		const objects = await this.objects();
		if (!holdsData(objects)) return null;
		const readable = (await this.read({ unappliedOnly: false })).filter(
			({ object: { deviceId } }) =>
				!deviceId || deviceId === this.o.deviceId || !this.ignored(deviceId)
		);
		let held: Hold | null = null;
		if (!readable.length) {
			// An untouched document has nothing to compare or to upload, so nothing waits.
			if (!holdsOperations(await doc.exportState())) return null;
			const writers = objects.flatMap((o) =>
				o.type !== 'ack' && o.deviceId && o.deviceId !== this.o.deviceId ? [o.deviceId] : []
			);
			held = {
				reason: 'unreadable',
				deviceIds: [...new Set(writers)].filter((id) => this.ignored(id))
			};
		} else {
			const meeting = await doc.meeting(readable.map((r) => r.update));
			if (meeting) held = { reason: 'choice', meeting };
		}
		if (held) this.o.onHeld?.(held);
		return held;
	}

	/** Whether the next upload would send something. Local only. */
	async hasUpload(): Promise<boolean> {
		await this.load();
		return this.serial(async () => (await this.hasUnsent()) || (await this.owesComparison()));
	}

	/** What the next upload would send, for showing it. Local only: nothing is read from the bucket. */
	async waiting(): Promise<Waiting> {
		await this.load();
		return this.serial(async () => {
			const unsent = await this.hasUnsent();
			const comparison = await this.owesComparison();
			if (!unsent && !comparison) {
				return { waiting: false, changes: [], wholeState: false, comparison };
			}
			const changes =
				(await this.o.doc.unsentChanges?.(toMap(this.state.bucketSV), this.pending)) ?? [];
			return { waiting: true, changes, wholeState: !!this.state.pendingSnapshot, comparison };
		});
	}

	/**
	 * Whether the document has changes the bucket lacks. Does not wait in the queue, for use from
	 * inside a task that already holds it.
	 */
	private async hasUnsent(): Promise<boolean> {
		if (this.state.pendingSnapshot) return true;
		const before = this.pending.length;
		await this.healOutbox();
		// Not `pending.length`: operations merged from a peer sit in the outbox although the bucket
		// holds them already (see `outgoing`).
		const needed = this.outgoing() !== null;
		// A dry run: drop what healing added.
		this.pending.length = before;
		return needed;
	}

	/**
	 * Uploads the changes made since the last upload as one delta. When the storage has to be
	 * compared with this device first (see `compare`), the delta carries all that it lacks.
	 * `seq` is null when there is nothing to send.
	 */
	async upload(): Promise<UploadResult> {
		await this.load();
		return this.serial(() => this.uploadLocked());
	}

	/** `compare: false` leaves a comparison for the next upload. */
	private async uploadLocked({ compare = true } = {}): Promise<UploadResult> {
		const held = await this.hold();
		if (held) return { seq: null, bytes: 0, held };
		// Publishing a reset removes objects, which waits for a rebuild to finish.
		if (this.state.pendingSnapshot && !this.state.rebuilding) await this.publishReset();
		await this.learnBucket().catch(() => undefined);
		const healed = await this.healOutbox();
		const comparison = compare ? await this.compare() : null;
		const changes = comparison ? comparison.send : this.outgoing();
		if (!changes) {
			// Nothing, or only what the bucket holds already (operations merged from a peer that
			// another device uploaded first).
			if (this.pending.length || comparison) {
				this.pending = [];
				if (comparison) {
					this.state.bucketSV = Object.fromEntries(comparison.stored);
					await this.noteCompared(comparison);
				}
				await this.persist();
			}
			return { seq: null, bytes: 0 };
		}
		const repair = !!comparison;
		// What healing added is not kept: it is found again when needed, and it carries every
		// deletion there ever was, which would then be shown as waiting.
		this.sending = this.pending.filter((update) => update !== healed);
		this.pending = [];
		try {
			const { kind, deviceId, doc, remote } = this.o;
			// The counter is local state; the bucket is the truth when that was lost.
			let seq = this.state.nextSeq;
			for (const info of await remote.list(deviceDeltaPrefix(kind, deviceId))) {
				const parsed = parseKey(kind, info.key);
				if (parsed?.type === 'delta' && parsed.deviceId === deviceId) {
					seq = Math.max(seq, parsed.seq + 1);
				}
			}
			// While rebuilding, the saved number may be new (a bucket without saved progress), and
			// this device's deltas may all be compacted: the snapshot says how far they went.
			if (this.state.rebuilding) seq = Math.max(seq, (await this.ownSeqInSnapshot()) + 1);
			// An object under this number already holds something else: take the next number.
			for (let attempt = 0; ; attempt++) {
				const key = deltaKey(kind, deviceId, seq, repair);
				if (await remote.put(key, changes, { onlyIfAbsent: true })) break;
				if (attempt >= 10) throw new Error(`Could not claim a delta number near ${seq}`);
				seq++;
			}
			this.state.nextSeq = seq + 1;
			if (repair) this.repairs.add(`${deviceId}.${seq}`);
			// What a comparison found replaces what was believed about the storage.
			if (comparison) this.state.bucketSV = Object.fromEntries(comparison.stored);
			raise(this.state.bucketSV, vectorOf(changes));
			if (doc.meeting) this.state.met = true;
			this.sending = [];
			if (comparison) await this.noteCompared(comparison);
			await this.persist();
			return { seq, bytes: changes.length };
		} catch (e) {
			// Nothing was stored, or we cannot tell: keep the changes for the next try.
			this.pending = [...this.sending, ...this.pending];
			this.sending = [];
			await this.persist();
			throw e;
		}
	}

	/** The last of this device's own deltas that the newest snapshot covers; 0 without one. */
	private async ownSeqInSnapshot(): Promise<number> {
		const { snapshotId } = this.scan(await this.objects());
		if (!snapshotId) return 0;
		const raw = await this.fetchObject(snapshotKey(this.o.kind, snapshotId));
		if (!raw) throw new Error('Could not read the newest snapshot. Download first.');
		return decodeSnapshot(raw).coverage[this.o.deviceId] ?? 0;
	}

	// --- snapshots and compaction ---

	/**
	 * Writes the whole document as a new snapshot that covers `coverage`. Everything captured so
	 * far is in it, so the outbox is emptied (and restored if the write fails).
	 */
	private async writeSnapshot(coverage: Record<string, number>): Promise<string> {
		const { kind, doc, remote } = this.o;
		const held = this.pending;
		this.pending = [];
		try {
			const update = await doc.exportState();
			const missing: DeviceRanges = {};
			for (const [device, ranges] of Object.entries(this.state.missing ?? {})) {
				if (coverage[device]) setRanges(missing, device, ranges);
			}
			const body = encodeSnapshot({ coverage, missing, update });
			// Only the newest snapshot is read, by name. It must sort after those there are, also
			// when one was named by a device whose clock is ahead.
			const after = this.scan(await this.objects()).snapshotId;
			let id = snapshotIdAfter(after);
			for (
				let attempt = 0;
				!(await remote.put(snapshotKey(kind, id), body, { onlyIfAbsent: true }));
			) {
				if (++attempt >= 5) throw new Error('Could not name the snapshot');
				id = snapshotIdAfter(after);
			}
			this.state.snapId = id;
			this.state.base = { id, coverage: { ...coverage }, missing: structuredClone(missing) };
			raise(this.state.bucketSV, vectorOf(update));
			await this.persist();
			return id;
		} catch (e) {
			this.pending = [...held, ...this.pending];
			throw e;
		}
	}

	/**
	 * After this device reset its document: publishes the new generation as a snapshot, and removes
	 * what belongs to the old one, which is this device's deltas and the older snapshots. Other
	 * devices' deltas stay: they are applied or refused as retired when read, like any other.
	 */
	private async publishReset(): Promise<void> {
		const { kind, deviceId, remote } = this.o;
		const id = await this.writeSnapshot(this.coverageNow());
		for (const o of await this.objects()) {
			const parsed = parseKey(kind, o.key);
			const older = parsed?.type === 'snapshot' && parsed.id < id;
			if (o.deviceId === deviceId || older) await remote.delete(o.key);
		}
		this.state.pendingSnapshot = false;
		await this.persist();
	}

	/**
	 * Folds what has piled up into a snapshot and deletes what it makes unnecessary: the deltas
	 * that every device in `acks` has applied, and all but the newest two snapshots. `acks` maps
	 * each active device to what it has applied (`DeltaAck.applied`).
	 *
	 * Deleting is never a risk to data: a snapshot holds everything it covers, so a device that
	 * has not applied a deleted delta takes the snapshot. The acknowledgements only keep that from
	 * happening to devices that sync regularly.
	 */
	async compact(acks: Record<string, Record<string, number>>): Promise<CompactResult> {
		await this.load();
		return this.serial(async () => {
			const { kind, remote } = this.o;
			const down = await this.downloadRetry();
			if (down.errors.length || this.hasWaiting() || down.held || this.state.rebuilding) {
				return {
					snapshot: null,
					deleted: 0,
					skipped: 'Not everything in the bucket could be merged'
				};
			}
			await this.uploadLocked();

			const coverage = this.coverageNow();
			const objects = await this.objects();
			const deletable = objects.filter((o) => {
				const parsed = parseKey(kind, o.key);
				if (parsed?.type !== 'delta') return false;
				if (parsed.seq > (coverage[parsed.deviceId] ?? 0)) return false;
				// Not in the snapshot: it turned up since.
				if (hasNumber(this.state.missing?.[parsed.deviceId], parsed.seq)) return false;
				return Object.entries(acks).every(
					([device, applied]) =>
						device === parsed.deviceId || (applied[parsed.deviceId] ?? 0) >= parsed.seq
				);
			});
			if (!deletable.length) return { snapshot: null, deleted: 0 };

			const snapshot = await this.writeSnapshot(coverage);
			for (const o of deletable) await remote.delete(o.key);
			const snapshots = (await this.objects())
				.filter((o) => o.type === 'snapshot')
				.sort((a, b) => b.key.localeCompare(a.key));
			for (const o of snapshots.slice(2)) await remote.delete(o.key);
			return { snapshot, deleted: deletable.length + Math.max(0, snapshots.length - 2) };
		});
	}

	/**
	 * Removes everything a device wrote from the bucket. First merges what it wrote (it must still
	 * be trusted) and publishes it in a snapshot, so nobody loses a change that only its deltas held.
	 */
	async forget(device: string): Promise<{ deleted: number }> {
		await this.load();
		return this.serial(async () => {
			const down = await this.downloadRetry();
			if (down.errors.length) {
				throw new Error(`Could not merge everything first: ${down.errors[0].message}`);
			}
			if (down.held) {
				// What an ignored device wrote is not merged anyway, so it can go. Nothing is published.
				if (this.ignored(device)) return { deleted: await this.deleteObjectsOf(device) };
				throw new Error(HELD_MESSAGE);
			}
			if (this.state.rebuilding) {
				throw new Error(
					'This device has not got back everything from the bucket yet. Download first.'
				);
			}
			await this.uploadLocked();
			await this.writeSnapshot(this.coverageNow());
			return { deleted: await this.deleteObjectsOf(device) };
		});
	}

	/**
	 * After this device switched to a key-derived ID: removes what it wrote under its legacy ID
	 * (`forget`, which merges first and publishes a snapshot, so no other device loses a change),
	 * once per store. The legacy ID must still be let through by `ignore` meanwhile. Returns null
	 * when it was done before. Throws when the merge did not succeed; it is tried again next time.
	 */
	async retire(previousId: string): Promise<{ deleted: number } | null> {
		await this.load();
		if (this.state.retired?.includes(previousId)) return null;
		const wrote = (await this.objects()).some((o) => o.deviceId === previousId);
		const result = wrote ? await this.forget(previousId) : { deleted: 0 };
		await this.serial(async () => {
			this.state.retired = [...(this.state.retired ?? []), previousId];
			await this.persist();
		});
		return result;
	}

	/**
	 * Removes everything a device wrote from the bucket, without merging what of it is not merged
	 * here (see "Keeping sync complete" in doc/backup.md). First publishes a snapshot of what this
	 * device holds. That needs the newest snapshot merged, or the new one would hide what only it
	 * holds. What the remaining devices hold beyond that gets back to the bucket as each learns of
	 * the removal (see `removals`).
	 */
	async removeDevice(device: string): Promise<{ deleted: number }> {
		await this.load();
		if (device === this.o.deviceId) throw new Error('A device cannot remove itself.');
		return this.serial(async () => {
			this.removing = device;
			try {
				const down = await this.downloadRetry();
				if (down.declined) {
					throw new Error('Another device reset the store. Download and accept that first.');
				}
				if (down.held) throw new Error(HELD_MESSAGE);
				if (this.state.rebuilding) {
					throw new Error(
						'This device has not got back everything from the bucket yet. Download first.'
					);
				}
				const { snapshotId } = this.scan(await this.objects());
				if (snapshotId && (!this.state.snapId || snapshotId > this.state.snapId)) {
					const why = down.errors[0] ? `: ${down.errors[0].message}` : '';
					throw new Error(`Could not merge the newest snapshot${why}`);
				}
				// The snapshot carries what this device holds; it is compared once the objects are gone.
				await this.uploadLocked({ compare: false });
				await this.writeSnapshot(this.coverageNow());
				return { deleted: await this.deleteObjectsOf(device) };
			} finally {
				this.removing = null;
			}
		});
	}

	/** Deletes what a device wrote, and forgets what of it was applied here. */
	private async deleteObjectsOf(device: string): Promise<number> {
		let deleted = 0;
		for (const o of await this.objects()) {
			if (o.deviceId !== device) continue;
			await this.o.remote.delete(o.key);
			deleted++;
		}
		this.forgetDevice(device);
		await this.persist();
		return deleted;
	}

	// --- download ---

	/**
	 * Applies the newest snapshot, if this device has not, and every delta of the other devices
	 * beyond what was applied. Safe to repeat. Imports with `BUCKET_ORIGIN` and without a
	 * relayed upload, so what was just downloaded is not sent back.
	 */
	async download(): Promise<DownloadResult> {
		await this.load();
		return this.serial(() => this.downloadRetry());
	}

	private async downloadRetry(): Promise<DownloadResult> {
		// A listed object can be compacted away before it is read; the listing is then stale.
		for (let attempt = 0; ; attempt++) {
			try {
				return await this.downloadOnce();
			} catch (e) {
				if (!(e instanceof Vanished) || attempt >= 3) throw e;
			}
		}
	}

	private async downloadOnce(): Promise<DownloadResult> {
		const { kind, deviceId, doc, remote } = this.o;
		const result: DownloadResult = {
			foreign: 0,
			snapshot: false,
			deltas: 0,
			legacy: 0,
			changes: 0,
			records: [],
			skipped: [],
			gaps: [],
			waiting: [],
			errors: [],
			declined: false,
			invalid: []
		};

		const objects = await this.objects();
		const { snapshotId, deltas, legacy } = this.scan(objects);
		const held = await this.hold();
		if (held) {
			result.foreign = objects.filter((o) => o.type !== 'ack').length;
			result.held = held;
			return result;
		}
		const state = this.state;
		const rebuilding = !!state.rebuilding;
		if (rebuilding) {
			// Start over each time. Yjs keeps an update that waits for another one in memory only, so
			// what an unfinished run counted as applied may be gone after a restart.
			state.snapId = null;
			state.applied = {};
			state.legacy = {};
			state.missing = {};
			state.waiting = {};
			state.waitingSnapshot = undefined;
		}
		/** The deltas applied in this run, as `<device>.<seq>`. */
		const read = new Set<string>();
		/** Whether the objects of `device` are left alone as this device's own. */
		const isOwn = (device: string) => !rebuilding && device === deviceId;
		const ignoreReason = (device: string) => (device === deviceId ? null : this.ignored(device));
		result.foreign = objects.filter(
			(o) => o.type !== 'ack' && !(o.deviceId && isOwn(o.deviceId))
		).length;
		const sizes = new Map(objects.map((o) => [o.key, o.size]));

		const unread = !state.snapId || (!!snapshotId && snapshotId > state.snapId);
		if (snapshotId && (unread || state.waitingSnapshot === snapshotId)) {
			const key = snapshotKey(kind, snapshotId);
			const tooBig = oversize(sizes.get(key));
			if (tooBig) {
				result.errors.push({ key, message: tooBig });
				return result;
			}
			// A snapshot that must not be used is reported and skipped; the deltas are still read.
			let rejected = false as boolean;
			const raw = await remote.get(key).catch((e) => {
				if (!(e instanceof ObjectRejectedError)) throw e;
				result.errors.push({ key, message: e.message });
				rejected = true;
				return null;
			});
			if (!raw && !rejected) throw new Vanished(key);
			if (raw) {
				try {
					const oversized = oversize(raw.length);
					if (oversized) throw new Error(oversized);
					const { coverage, missing, update } = decodeSnapshot(raw);
					this.apply(result, await doc.importState(update, importOpts));
					await this.noteSnapshot({ id: snapshotId, coverage, missing });
					this.keepNumbering(coverage[deviceId]);
					raise(state.bucketSV, vectorOf(update));
					result.snapshot = true;
				} catch (e) {
					if (e instanceof Vanished) throw e;
					if (e instanceof AdoptDeclinedError) result.declined = true;
					else result.errors.push({ key, message: errorText(e) });
					// Deltas that follow a snapshot we could not apply would not make sense: stop here.
					await this.persist();
					return result;
				}
			}
		}

		for (const [device, seqs] of deltas) {
			if (isOwn(device)) continue;
			const reason = ignoreReason(device);
			if (reason) {
				result.skipped.push({ deviceId: device, reason });
				continue;
			}
			for (const seq of seqs) {
				const again = !!state.waiting?.[device]?.includes(seq);
				if (!again && !this.isNew(device, seq)) continue;
				const key = this.keyOf(device, seq);
				const tooBig = oversize(sizes.get(key));
				if (tooBig) {
					result.errors.push({ key, message: tooBig });
					break;
				}
				let rejected = null as string | null;
				const raw = await remote.get(key).catch((e) => {
					if (!(e instanceof ObjectRejectedError)) throw e;
					rejected = e.message;
					return null;
				});
				if (rejected) {
					// Not signed by its device, or not verifiable: nothing after it is applied either.
					result.errors.push({ key, message: rejected });
					break;
				}
				if (!raw) throw new Vanished(key);
				try {
					const oversized = oversize(raw.length);
					if (oversized) throw new Error(oversized);
					this.apply(result, await doc.importState(raw, importOpts));
				} catch (e) {
					if (e instanceof AdoptDeclinedError) {
						// The user chose to wait: leave everything as it is until the next run.
						result.declined = true;
						await this.persist();
						return result;
					}
					result.errors.push({ key, message: errorText(e) });
					break;
				}
				await this.noteApplied(device, seq);
				read.add(`${device}.${seq}`);
				if (device === deviceId) this.keepNumbering(seq);
				raise(state.bucketSV, vectorOf(raw));
				result.deltas++;
			}
		}

		// State files of devices that have not been updated to delta sync: merged again whenever
		// the file changed.
		const stamps = (state.legacy ??= {});
		for (const file of legacy) {
			const device = file.deviceId!;
			if (isOwn(device)) continue;
			const reason = ignoreReason(device);
			if (reason) {
				if (!result.skipped.some((s) => s.deviceId === device)) {
					result.skipped.push({ deviceId: device, reason });
				}
				continue;
			}
			if (stamps[device] === stampOf(file)) continue;
			const tooBig = oversize(file.size);
			if (tooBig) {
				result.errors.push({ key: file.key, message: tooBig });
				continue;
			}
			const raw = await remote.get(file.key);
			if (!raw) throw new Vanished(file.key);
			try {
				const oversized = oversize(raw.length);
				if (oversized) throw new Error(oversized);
				this.apply(result, await doc.importState(raw, importOpts));
			} catch (e) {
				if (e instanceof AdoptDeclinedError) {
					result.declined = true;
					await this.persist();
					return result;
				}
				result.errors.push({ key: file.key, message: errorText(e) });
				continue;
			}
			stamps[device] = stampOf(file);
			raise(state.bucketSV, vectorOf(raw));
			result.legacy++;
		}

		await this.settleWaiting(read, deltas, await this.newestIndex(snapshotId).catch(() => null));
		const pending = await doc.hasPending();
		// Read again in this run, and nothing waits any more.
		if (!pending && result.snapshot) state.waitingSnapshot = undefined;
		result.gaps = this.gapsNow();
		if (pending) result.waiting = Object.keys(state.waiting ?? {});
		// A rebuild is done once nothing waits: a number that is missing alone may never come.
		const complete = !result.errors.length && !pending;
		if (rebuilding && complete) state.rebuilding = false;
		// Everything readable is merged here now, so the two share a history from here on.
		const merged = objects.some(
			(o) => o.type !== 'ack' && !(o.deviceId && ignoreReason(o.deviceId))
		);
		if (doc.meeting && complete && merged) state.met = true;
		await this.persist();
		return result;
	}

	/** Makes the next delta of this device follow `seq`, one of its own that exists already. */
	private keepNumbering(seq: number | undefined): void {
		if (seq !== undefined) this.state.nextSeq = Math.max(this.state.nextSeq, seq + 1);
	}

	/** Adds what an import changed to the result, and checks the records it brought in. */
	private apply(result: DownloadResult, changes: readonly unknown[]): void {
		result.changes += changes.length;
		result.records.push(...changes);
		const validate = this.o.validate;
		if (!validate) return;
		for (const change of changes as { id?: string; after?: unknown }[]) {
			if (change.after === undefined) continue;
			const reason = validate(change.after);
			if (reason) result.invalid.push({ id: String(change.id ?? ''), reason });
		}
	}

	/** The newest snapshot id, each device's delta numbers in ascending order, and the legacy files. */
	private scan(objects: BucketObject[]): {
		snapshotId: string | null;
		deltas: Map<string, number[]>;
		legacy: BucketObject[];
	} {
		let snapshotId: string | null = null;
		const deltas = new Map<string, number[]>();
		const legacy: BucketObject[] = [];
		this.repairs.clear();
		for (const o of objects) {
			const parsed = parseKey(this.o.kind, o.key);
			if (parsed?.type === 'snapshot') {
				if (!snapshotId || parsed.id > snapshotId) snapshotId = parsed.id;
			} else if (parsed?.type === 'delta') {
				const seqs = deltas.get(parsed.deviceId) ?? [];
				seqs.push(parsed.seq);
				if (parsed.repair) this.repairs.add(`${parsed.deviceId}.${parsed.seq}`);
				deltas.set(parsed.deviceId, seqs);
			} else if (parsed?.type === 'legacy') {
				legacy.push(o);
			}
		}
		for (const seqs of deltas.values()) seqs.sort((a, b) => a - b);
		return { snapshotId, deltas, legacy };
	}

	/** What the bucket holds for this store: one listing, nothing fetched or decrypted. */
	async objects(): Promise<BucketObject[]> {
		const { kind, remote } = this.o;
		const objects: BucketObject[] = [];
		for (const info of await remote.list(kindPrefix(kind))) {
			const parsed = parseKey(kind, info.key);
			if (!parsed) continue;
			objects.push({
				key: info.key,
				type: parsed.type,
				deviceId: parsed.type === 'snapshot' ? null : parsed.deviceId,
				size: info.size,
				lastModified: info.lastModified
			});
		}
		this.o.onListed?.(objects);
		return objects;
	}

	/**
	 * Fetches objects without applying them, for previews and diagnostics. Objects of ignored
	 * devices are left out. With `unappliedOnly`, only what a download would apply, in that order:
	 * a newer snapshot, other devices' deltas that were not read here, changed legacy files. Without it, everything the bucket holds.
	 */
	async read({
		unappliedOnly,
		includeIgnored = false
	}: {
		unappliedOnly: boolean;
		/** Also fetch the objects of devices on the ignore list. */
		includeIgnored?: boolean;
	}): Promise<BucketUpdate[]> {
		await this.load();
		const { deviceId, remote } = this.o;
		const objects = (await this.objects()).filter((o) => o.type !== 'ack');
		const { snapshotId } = this.scan(objects);
		const wanted: BucketObject[] = [];
		// Snapshots first, then legacy files, then each device's deltas in order: they build on them.
		const order = { snapshot: 0, legacy: 1, delta: 2, ack: 3 } as const;
		const seqOf = (o: BucketObject) => {
			const p = parseKey(this.o.kind, o.key);
			return p?.type === 'delta' ? p.seq : 0;
		};
		const sorted = objects.sort(
			(a, b) => order[a.type] - order[b.type] || a.key.localeCompare(b.key) || seqOf(a) - seqOf(b)
		);

		for (const o of sorted) {
			if (!includeIgnored && o.deviceId && o.deviceId !== deviceId && this.o.ignore?.(o.deviceId)) {
				continue;
			}
			// A rebuild applies everything again.
			if (!unappliedOnly || this.state.rebuilding) {
				wanted.push(o);
				continue;
			}
			const parsed = parseKey(this.o.kind, o.key)!;
			if (parsed.type === 'snapshot') {
				if (parsed.id === snapshotId && (!this.state.snapId || parsed.id > this.state.snapId)) {
					wanted.push(o);
				}
			} else if (parsed.type === 'legacy') {
				if (parsed.deviceId !== deviceId && this.state.legacy?.[parsed.deviceId] !== stampOf(o)) {
					wanted.push(o);
				}
			} else if (parsed.type === 'delta' && parsed.deviceId !== deviceId) {
				if (this.isNew(parsed.deviceId, parsed.seq)) wanted.push(o);
			}
		}

		const updates: BucketUpdate[] = [];
		for (const object of wanted) {
			const raw = await remote.get(object.key).catch(rejectedAsMissing);
			if (!raw) continue;
			updates.push({
				object,
				update: object.type === 'snapshot' ? decodeSnapshot(raw).update : raw
			});
		}
		return updates;
	}

	/**
	 * The IDs of the records that `devices` changed in the bucket and a merge would still change
	 * here, for asking before they are removed. Nothing is written. Throws when that cannot be told,
	 * as when one of their files is missing or cannot be read.
	 */
	async unmergedBy(devices: string[]): Promise<string[]> {
		await this.load();
		const { doc } = this.o;
		if (!doc.previewImport) throw new Error('This store cannot compare');
		const theirs = (o: BucketObject) => !!o.deviceId && devices.includes(o.deviceId);

		const objects = await this.objects();
		const stored = await this.read({ unappliedOnly: false, includeIgnored: true });
		const readable = new Set(stored.map((u) => u.object.key));
		if (objects.some((o) => o.type !== 'ack' && theirs(o) && !readable.has(o.key))) {
			throw new Error('Some of its files cannot be read');
		}
		// A change after a missing one cannot be applied, so the preview would not show it.
		const { snapshotId, deltas } = this.scan(objects);
		const snapshot = snapshotId
			? await this.fetchObject(snapshotKey(this.o.kind, snapshotId))
			: null;
		const coverage = snapshot ? decodeSnapshot(snapshot).coverage : {};
		for (const device of devices) {
			let done = Math.max(this.state.applied[device] ?? 0, coverage[device] ?? 0);
			for (const seq of [...(deltas.get(device) ?? [])].sort((a, b) => a - b)) {
				if (seq > done + 1) throw new Error('Some of its files are missing');
				done = Math.max(done, seq);
			}
		}

		// Theirs go last: what the others' files bring is not lost with them.
		const others = stored.filter((u) => !theirs(u.object));
		const ordered = [...others, ...stored.filter((u) => theirs(u.object))];
		const previews = await doc.previewImport(ordered.map((u) => u.update));
		return [
			...new Set(
				previews
					.slice(others.length)
					.flat()
					.map((change) => change.id)
			)
		];
	}

	// --- status ---

	/**
	 * Compares this device with the bucket from one listing, without fetching or decrypting
	 * anything: `download` = a newer snapshot or deltas not applied here; `upload` = changes the
	 * bucket lacks.
	 */
	async status(): Promise<{ upload: boolean; download: boolean; gaps: DeltaGap[] }> {
		await this.load();
		const objects = await this.objects();
		if (this.state.rebuilding) {
			return { upload: await this.hasUpload(), download: holdsData(objects), gaps: [] };
		}
		const { snapshotId, deltas, legacy } = this.scan(objects);
		const download =
			(!!snapshotId && (!this.state.snapId || snapshotId > this.state.snapId)) ||
			this.unapplied(deltas).length > 0 ||
			this.legacyChanged(legacy) ||
			(await this.mustReadAgain());
		const upload = (await this.hasUpload()) || (await this.lostUncompared(objects));
		return { upload, download, gaps: this.gapsNow() };
	}

	private legacyChanged(legacy: BucketObject[]): boolean {
		return legacy.some((file) => {
			const device = file.deviceId!;
			if (device === this.o.deviceId || this.o.ignore?.(device)) return false;
			return this.state.legacy?.[device] !== stampOf(file);
		});
	}

	/**
	 * Like `status`, but by what a download or an upload would change, not by which objects exist.
	 * Reads the other devices' unapplied objects (each only once per session) and checks them
	 * against the records here. What changes no record is applied on the spot: it only tells this
	 * device that it has seen the other device's changes. What would change records is left for
	 * the user to download. `upload` is true when the outbox holds operations the bucket lacks.
	 *
	 * Needs a store with `previewImport`; without it nothing is applied and every unapplied
	 * object counts as a download.
	 */
	async review(): Promise<DeltaReview> {
		await this.load();
		return this.serial(async () => {
			const objects = await this.objects();
			const { snapshotId, deltas, legacy } = this.scan(objects);
			const snapshotNew = () =>
				!!snapshotId && (!this.state.snapId || snapshotId > this.state.snapId);
			let settled = 0;

			// Settling merges too, so it waits like a download.
			const held = await this.hold();
			if (held) {
				return { download: held.reason === 'choice', upload: false, gaps: [], settled, held };
			}

			// Nothing is settled while rebuilding: only a complete download counts.
			if (this.state.rebuilding) {
				const upload = await this.hasUnsent();
				return { download: holdsData(objects), upload, gaps: [], settled };
			}

			if (snapshotNew()) {
				if (await this.settleSnapshot(snapshotId!).catch(() => false)) settled++;
			}
			if (!snapshotNew()) {
				for (const run of this.unapplied(deltas)) {
					settled += await this.settleRun(run.device, run.seqs).catch(() => 0);
				}
			}

			const download =
				snapshotNew() ||
				this.legacyChanged(legacy) ||
				this.unapplied(deltas).length > 0 ||
				(await this.mustReadAgain());

			await this.learnBucket().catch(() => undefined);
			const before = this.pending.length;
			await this.healOutbox();
			const unsent = !!this.state.pendingSnapshot || this.outgoing() !== null;
			// A dry run: drop what healing added.
			this.pending.length = before;
			const upload =
				unsent || (await this.owesComparison()) || (await this.lostUncompared(objects));

			this.pruneFetched();
			await this.persist();
			return { download, upload, gaps: this.gapsNow(), settled };
		});
	}

	/** Applies the newest snapshot when it changes no record here. False when it is left for a download. */
	private async settleSnapshot(id: string): Promise<boolean> {
		const { doc, kind } = this.o;
		if (!doc.previewImport) return false;
		const raw = await this.fetchObject(snapshotKey(kind, id));
		if (!raw) return false;
		const { coverage, missing, update } = decodeSnapshot(raw);
		raise(this.state.bucketSV, vectorOf(update));
		const [changes] = await doc.previewImport([update]);
		if (changes.length) return false;
		try {
			await doc.importState(update, importOpts);
		} catch {
			return false;
		}
		await this.noteSnapshot({ id, coverage, missing });
		return true;
	}

	/** Applies the leading deltas of one device that change no record here. Returns how many. */
	private async settleRun(device: string, seqs: number[]): Promise<number> {
		const { doc } = this.o;
		if (!doc.previewImport || !seqs.length) return 0;
		const raws: Uint8Array[] = [];
		let previous = this.state.applied[device] ?? 0;
		for (const seq of seqs) {
			// Past a missing number is left for a download.
			if (seq > previous + 1) break;
			previous = Math.max(previous, seq);
			const raw = await this.fetchObject(this.keyOf(device, seq));
			if (!raw) break;
			raws.push(raw);
		}
		if (!raws.length) return 0;
		const previews = await doc.previewImport(raws);
		let n = 0;
		for (; n < raws.length && previews[n].length === 0; n++) {
			try {
				await doc.importState(raws[n], importOpts);
			} catch {
				break;
			}
			await this.noteApplied(device, seqs[n]);
			raise(this.state.bucketSV, vectorOf(raws[n]));
		}
		return n;
	}
}

const importOpts = { relay: false, origin: BUCKET_ORIGIN };

const includes = (index: SnapshotIndex, device: string, seq: number): boolean =>
	seq <= (index.coverage[device] ?? 0) && !hasNumber(index.missing[device], seq);

/** Marks what is missing of a device as quiet in saved progress (see `DeltaState.missing`). */
export function dismissMissingIn(state: DeltaState, deviceId: string): void {
	for (const range of state.missing?.[deviceId] ?? []) range.quiet = true;
}

const HELD_MESSAGE =
	'The shared settings are not synced with this storage yet. Sync them and settle what differs first.';

/** Whether the bucket holds anything of the store besides acknowledgements. */
const holdsData = (objects: BucketObject[]) => objects.some((o) => o.type !== 'ack');

/** Whether an update carries anything at all; the state of an untouched document does not. */
function holdsOperations(update: Uint8Array): boolean {
	const { structs, ds } = Y.decodeUpdate(update);
	return structs.length > 0 || ds.clients.size > 0;
}

/** A new snapshot id that sorts after `newest`. */
function snapshotIdAfter(newest: string | null): string {
	const id = ulid();
	if (!newest || id > newest) return id;
	try {
		return ulid(decodeTime(newest) + 1);
	} catch {
		return id; // Not a ULID, or at the end of its range: nothing the app wrote.
	}
}

/** A message when an object is larger than anything the app writes, which is a sign of damage or abuse. */
function oversize(bytes: number | undefined): string | null {
	return bytes !== undefined && bytes > MAX_OBJECT_BYTES
		? `Larger than the limit of ${MAX_OBJECT_BYTES / 1024 / 1024} MB (${bytes} bytes); not read`
		: null;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** For `get(...).catch(...)` where an object that must not be used counts as missing. */
function rejectedAsMissing(e: unknown): null {
	if (e instanceof ObjectRejectedError) return null;
	throw e;
}
