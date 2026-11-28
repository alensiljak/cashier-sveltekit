/**
 * The shared settings, kept in their own Yjs document with one record for each setting, and
 * persisted to IndexedDB. Code reads and writes them through `settings` in `#lib/settings`; get
 * the store itself through `getSettingsStore()` in `settingsStoreRegistry.ts`.
 *
 * Writing a value that is already there makes no change, so that it cannot win over a change
 * another device made.
 */
import { ulid } from 'ulid';
import * as Y from 'yjs';
import type { StoredSetting } from '#lib/services/backup/model';
import { DeviceSettingKeys } from '#lib/settings';
import { CrdtDocStore } from './crdtDocStore';

const DB_NAME = 'cashier-settings';
const RECORDS_KEY = 'settings';

/**
 * Top-level map naming the separately made documents that this one comes from. A document gets a
 * name with its first change. When two documents that share none meet, their values were chosen
 * independently of each other.
 */
const ORIGINS_KEY = 'origins';

/** Transaction origin of changes made in another tab of this device. */
const TAB_ORIGIN = 'tab';

/**
 * Keys that are never shared settings: those of device settings, some of which hold credentials.
 * The home cards are the exception, as they were shared once and are still read as a fallback.
 */
const DEVICE_ONLY_KEYS = new Set<string>(
	Object.values(DeviceSettingKeys).filter((key) => key !== DeviceSettingKeys.visibleCards)
);

export class CrdtSettingsStore extends CrdtDocStore<StoredSetting> {
	protected readonly kind = 'settings';
	private readonly channel?: BroadcastChannel;

	constructor(dbName: string = DB_NAME) {
		super(dbName, RECORDS_KEY);
		this.channel = this.joinTabs();
	}

	/** Nothing is uploaded on a change: the settings are not part of delta sync yet. */
	protected override uploadChanges(): void {}

	/**
	 * Every tab holds a document of its own, and the database does not tell one tab of what another
	 * wrote. Without this, a tab would go on showing old settings, and writing over newer ones.
	 */
	private joinTabs(): BroadcastChannel | undefined {
		if (typeof BroadcastChannel === 'undefined') return undefined;
		const channel = new BroadcastChannel(`cashier-store:${this.dbName}`);
		// A local change has no origin.
		this.onUpdate((update, origin) => {
			if (origin === null || origin === undefined) channel.postMessage(update);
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
		await this.write(list, () => []);
	}

	/** Makes `list` the settings: those it does not have are deleted. */
	async replaceAll(list: StoredSetting[]): Promise<void> {
		const keep = new Set(list.map((s) => s.key));
		await this.write(list, () => [...this.records.keys()].filter((key) => !keep.has(key)));
	}

	async remove(key: string): Promise<void> {
		await this.write([], () => (this.records.has(key) ? [key] : []));
	}

	/** One transaction with what actually differs. Resolves once it is saved. */
	private async write(list: StoredSetting[], removals: () => string[]): Promise<void> {
		await this.ready();
		await this.serial(async () => {
			const changed = list.filter(
				(s) => !DEVICE_ONLY_KEYS.has(s.key) && this.records.get(s.key)?.value !== s.value
			);
			const removed = removals();
			if (changed.length === 0 && removed.length === 0) return;
			const first = Y.decodeStateVector(Y.encodeStateVector(this.doc)).size === 0;
			this.doc.transact(() => {
				if (first) this.doc.getMap(ORIGINS_KEY).set(ulid(), true);
				for (const { key, value } of changed) this.records.set(key, { key, value });
				for (const key of removed) this.records.delete(key);
			});
			await this.flush();
		});
	}

	/** The names of the separately made documents this one comes from. */
	async origins(): Promise<string[]> {
		await this.ready();
		return [...this.doc.getMap(ORIGINS_KEY).keys()];
	}
}
