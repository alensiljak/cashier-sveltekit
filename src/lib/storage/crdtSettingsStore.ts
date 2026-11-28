/**
 * The shared settings, kept in their own Yjs document with one record for each setting, and
 * persisted to IndexedDB. Code reads and writes them through `settings` in `#lib/settings`; get
 * the store itself through `getSettingsStore()` in `settingsStoreRegistry.ts`.
 *
 * Writing a value that is already there makes no change, so that it cannot win over a change
 * another device made.
 *
 * What comes in from elsewhere is checked before it is merged (see `checkIncoming`). Documents
 * that were made separately are not merged without asking about the settings they differ in (see
 * `meeting`).
 */
import { ulid } from 'ulid';
import * as Y from 'yjs';
import type { StoredSetting } from '#lib/services/backup/model';
import { DeviceSettingKeys } from '#lib/settings';
import { CrdtDocStore, REMOTE_ORIGIN } from './crdtDocStore';

const DB_NAME = 'cashier-settings';
const RECORDS_KEY = 'settings';

/**
 * Top-level map naming the separately made documents that this one comes from. A document gets a
 * name with its first change. When two documents that share none meet, their values were chosen
 * independently of each other.
 */
const ORIGINS_KEY = 'origins';

/** Transaction origin of changes made in another tab of this device. */
export const TAB_ORIGIN = 'tab';

/**
 * Keys that are never shared settings: those of device settings, some of which hold credentials.
 * The home cards are the exception, as they were shared once and are still read as a fallback.
 */
const DEVICE_ONLY_KEYS = new Set<string>(
	Object.values(DeviceSettingKeys).filter((key) => key !== DeviceSettingKeys.visibleCards)
);

/** A setting that two separately made documents both have, with different values. */
export interface SettingsDifference {
	key: string;
	/** The stored text here. */
	mine: string;
	/** The stored text in the other document. */
	theirs: string;
}

/** What the user has to decide before another, separately made document is merged. */
export interface SettingsMeeting {
	/** The state of the other document, which the differences are taken from. */
	state: Uint8Array;
	differences: SettingsDifference[];
}

const isSetting = (key: string, record: unknown): record is StoredSetting => {
	const { key: own, value } = (record ?? {}) as Partial<StoredSetting>;
	return key !== '' && own === key && typeof value === 'string';
};

const originsOf = (doc: Y.Doc): string[] => [...doc.getMap(ORIGINS_KEY).keys()];

export class CrdtSettingsStore extends CrdtDocStore<StoredSetting> {
	protected readonly kind = 'settings';
	private readonly channel?: BroadcastChannel;

	constructor(dbName: string = DB_NAME) {
		super(dbName, RECORDS_KEY);
		this.channel = this.joinTabs();
	}

	/**
	 * Every tab holds a document of its own, and the database does not tell one tab of what another
	 * wrote. Without this, a tab would go on showing old settings, and writing over newer ones.
	 */
	private joinTabs(): BroadcastChannel | undefined {
		if (typeof BroadcastChannel === 'undefined') return undefined;
		const channel = new BroadcastChannel(`cashier-store:${this.dbName}`);
		// Changes made here (no origin) and merges done here. Not what another tab sent, and not
		// the load from the database.
		this.onUpdate((update, origin) => {
			if (origin === null || origin === undefined || typeof origin === 'string') {
				if (origin !== TAB_ORIGIN) channel.postMessage(update);
			}
		});
		channel.onmessage = async ({ data }: MessageEvent<Uint8Array>) => {
			await this.ready();
			Y.applyUpdate(this.doc, data, TAB_ORIGIN);
		};
		return channel;
	}

	/** Stops listening to other tabs. For a store that is no longer used, e.g. in tests. */
	close(): void {
		this.channel?.close();
	}

	/** The stored text of a setting. */
	async value(key: string): Promise<string | undefined> {
		await this.ready();
		return this.records.get(key)?.value;
	}

	/** Every setting, sorted by key. */
	async entries(): Promise<StoredSetting[]> {
		await this.ready();
		return [...this.records.values()]
			.map(({ key, value }) => ({ key, value }))
			.sort((a, b) => a.key.localeCompare(b.key));
	}

	/** Adds and overwrites the settings in `list`; the others stay. */
	async put(list: StoredSetting[]): Promise<void> {
		await this.write(list, []);
	}

	async remove(key: string): Promise<void> {
		await this.write([], [key]);
	}

	/** One transaction with what actually differs. Resolves once it is saved. */
	private async write(list: StoredSetting[], removals: string[]): Promise<void> {
		await this.ready();
		await this.serial(async () => {
			const changed = list.filter(
				(s) => !DEVICE_ONLY_KEYS.has(s.key) && this.records.get(s.key)?.value !== s.value
			);
			const removed = removals.filter((key) => this.records.has(key));
			if (changed.length === 0 && removed.length === 0) return;
			const first = Y.decodeStateVector(Y.encodeStateVector(this.doc)).size === 0;
			this.doc.transact(() => {
				if (first) this.doc.getMap(ORIGINS_KEY).set(ulid(), true);
				for (const { key, value } of changed) this.records.set(key, { key, value });
				for (const key of removed) this.records.delete(key);
			});
			this.uploadChanges();
			await this.flush();
		});
	}

	/**
	 * The settings are never reset: a reset replaces the documents of the other devices, with
	 * whatever they hold.
	 */
	override async reset(): Promise<void> {
		throw new Error('The shared settings cannot be reset');
	}

	/**
	 * Changes from elsewhere are tried out on a copy first. They are refused as a whole when they
	 * would leave an invalid entry, bring in a device setting, which may hold a secret, or empty
	 * the settings, which is more likely damage than meant.
	 */
	protected override checkIncoming(update: Uint8Array): void {
		const next = new Y.Doc();
		try {
			Y.applyUpdate(next, Y.encodeStateAsUpdate(this.doc));
			Y.applyUpdate(next, update);
			if (next.getMap('meta').size > 0) {
				throw new Error('The incoming shared settings carry a reset, so nothing was changed');
			}
			const records = next.getMap<unknown>(RECORDS_KEY);
			for (const [key, record] of records) {
				if (JSON.stringify(record) === JSON.stringify(this.records.get(key))) continue;
				if (!isSetting(key, record)) {
					throw new Error('The incoming shared settings have an invalid entry');
				}
				if (DEVICE_ONLY_KEYS.has(key)) {
					throw new Error(`The incoming shared settings hold the device setting "${key}"`);
				}
			}
			if (this.records.size > 0 && records.size === 0) {
				throw new Error('The incoming shared settings are empty, so nothing was changed');
			}
		} finally {
			next.destroy();
		}
	}

	/** The names of the separately made documents this one comes from. */
	async origins(): Promise<string[]> {
		await this.ready();
		return originsOf(this.doc);
	}

	/**
	 * What has to be asked before another document is merged. `updates` must add up to everything
	 * that is known of it, as only its first change names it. Null when there is nothing to ask:
	 * either side is untouched, they share an origin, or what both have is the same.
	 */
	async meeting(updates: Uint8Array[]): Promise<SettingsMeeting | null> {
		await this.ready();
		const mine = originsOf(this.doc);
		if (mine.length === 0) return null;
		const other = new Y.Doc();
		try {
			for (const update of updates) Y.applyUpdate(other, update);
			const theirs = originsOf(other);
			if (theirs.length === 0 || theirs.some((origin) => mine.includes(origin))) return null;
			const differences: SettingsDifference[] = [];
			for (const [key, record] of other.getMap<unknown>(RECORDS_KEY)) {
				const local = this.records.get(key);
				if (!local || !isSetting(key, record) || record.value === local.value) continue;
				differences.push({ key, mine: local.value, theirs: record.value });
			}
			if (differences.length === 0) return null;
			differences.sort((a, b) => a.key.localeCompare(b.key));
			return { state: Y.encodeStateAsUpdate(other), differences };
		} finally {
			other.destroy();
		}
	}

	/**
	 * Settles a meeting: merges the other document, then writes the chosen values as new changes.
	 * Settings that only one side has are kept.
	 *
	 * @param takeTheirs The keys of the differences where the other document's value is wanted.
	 * @param origin Transaction origin of the merge: `BUCKET_ORIGIN` for the remote storage,
	 *   `REMOTE_ORIGIN` for a peer (see `crdtDocStore.ts`).
	 */
	async resolveMeeting(
		meeting: SettingsMeeting,
		takeTheirs: ReadonlySet<string>,
		origin: unknown = REMOTE_ORIGIN
	): Promise<void> {
		await this.ready();
		// What is here now, which may be newer than what was shown. Taken before the merge.
		const mine = new Map([...this.records.values()].map((s) => [s.key, s.value]));
		await this.importState(meeting.state, { backup: false, origin });
		await this.put(
			meeting.differences.flatMap(({ key, theirs }) => {
				const value = takeTheirs.has(key) ? theirs : mine.get(key);
				return value === undefined ? [] : [{ key, value }];
			})
		);
		this.uploadChanges();
	}
}
