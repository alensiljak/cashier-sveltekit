/*
    Various configuration-related things
*/
import { USER_BOOK_FILENAME } from '#lib/constants';
import db from '#lib/data/db';
import { Setting } from '#lib/data/model';

/**
 * Contains all the values required for the selection mode to function.
 * When an object of this type exists in the state store, we are in selection mode.
 */
export class SelectionModeMetadata {
	// The selection requestor. Can be used to explicitly name the origin and
	// avoid confusion in unexpected navigation routes.
	origin = '';

	postingIndex?: number;

	// The type of item being selected. Useful on return to the original entity.
	selectionType?: string;

	// The id of the selected item.
	selectedId: unknown;

	// Initial value to populate the calculator with
	initialValue?: number;

	// Restrict the account picker (/accounts) to names starting with this
	// prefix, e.g. 'Expenses:' for the Budget category picker.
	accountFilterPrefix?: string;
}

export const Constants = {
	CacheName: 'cashier',
	ForecastDays: 7
};

export interface AccountGroup {
	title: string;
	accounts: string[];
	color?: string;
}

export const defaultAccountGroups: AccountGroup[] = [
	{ title: 'Cash Accounts', accounts: [] },
	{ title: 'Bank Accounts', accounts: [] },
	{ title: 'Savings Accounts', accounts: [] },
	{ title: 'Credit Cards', accounts: [] },
	{ title: 'Loans', accounts: [] }
];

/** A single budgeted category: an account (and its descendants) plus a monthly target amount, in the default currency. */
export interface BudgetCategory {
	account: string;
	amount: number;
	/** Opt-in: unspent budget carries forward within the same calendar year. */
	rollover?: boolean;
	/** Month ('YYYY-MM') rollover accumulation starts from; set when rollover is first turned on. */
	since?: string;
}

/**
 * Settings shared across all devices (exported/importable). Every key declared here or in
 * `DeviceSettingKeys` needs a backup rule (services/backup/rules.ts).
 */
export const SettingKeys = {
	// asset allocation settings
	assetAllocationDefinition: 'aa.definition',
	rootInvestmentAccount: 'aa.rootAccount',
	//
	currency: 'currency',
	favouriteAccounts: 'favouriteAccounts',
	// forecast
	forecastAccounts: 'forecast.accounts',
	forecastDays: 'forecast.days',
	// synchronization choices
	syncAccounts: 'syncAccounts',
	syncAaValues: 'syncAaValues',
	// syncAssetAllocation: 'syncAssetAllocation',
	syncPayees: 'syncPayees',
	syncOpeningBalances: 'syncOpeningBalances',
	// Peer sync
	// Relay network used for peer discovery signaling — must match between
	// devices to find each other (see src/lib/sync/peerPresence.svelte.ts)
	peerRelayStrategy: 'peerRelayStrategy',
	// Account groups for the groups page
	accountGroups: 'accountGroups',
	// Date display format (format string, see formatDate in utils/dates)
	dateFormat: 'dateFormat',
	// Short date display format — day and month only
	shortDateFormat: 'shortDateFormat',
	// import book file spec (same across all devices)
	importBookFileSpec: 'importBookFileSpec',
	// the book's main file in OPFS
	userBookFilename: USER_BOOK_FILENAME,
	// Expenses report filter
	expensesHiddenAccounts: 'expenses.hiddenAccounts',
	// Expense Trend report filter (separate from the Expenses one)
	expenseTrendHiddenAccounts: 'expenseTrend.hiddenAccounts',
	// Budget category definitions (monthly targets)
	budgetDefinition: 'budget.definition',
	// Tax summary report definition (year start + account categories)
	taxReportConfig: 'taxReport.config',
	// Price download (see doc/projects/2026-11-15_price-download.md). Shared so
	// every device writes the same destination file the same way.
	// provider: registry id ('ecb-frankfurter'); default: first registered.
	// targetFile: OPFS path, default PRICES_DEFAULT_DESTINATION.
	// writeMode: 'overwrite' | 'append', default 'overwrite'.
	// symbols: Record<providerId, string[]> — the symbols the user chose to
	// download for that provider. A missing provider entry means "all
	// book-relevant candidates".
	priceProvider: 'prices.provider',
	priceTargetFile: 'prices.targetFile',
	priceWriteMode: 'prices.writeMode',
	priceSymbols: 'prices.symbols',
	// catalogueSelection: Record<providerId, CatalogueProduct[]> — the products the user
	// picked from a securities provider's catalogue. Self-contained (id, label, identifiers)
	// so a routine download never needs the catalogue itself.
	priceCatalogueSelection: 'prices.catalogueSelection',
	// Book-driven price download (doc/projects/2026-11-16_book-driven-price-download.md).
	// nicknames: Record<string, providerId> — maps the `source` part of a commodity's
	// Beancount `price` meta (`QUOTE:source/SYMBOL`) to a registered provider id.
	// ignored: string[] — commodities acknowledged as deliberately not priced.
	priceNicknames: 'prices.nicknames',
	priceIgnored: 'prices.ignored',
	// disabledProviders: string[] — provider ids switched off on a provider's settings page.
	// Disabled providers are skipped by the book-driven download. Default: none (all on).
	priceDisabledProviders: 'prices.disabledProviders',
	// History snapshots (doc/backup.md#history); the defaults are in services/history/options.ts.
	// Whether automatic and safety snapshots are made. Boolean; default on.
	historyAutomatic: 'history.automatic',
	historySafety: 'history.safety',
	// An automatic snapshot is made after this many changed records, or after any change once the
	// latest one is this many days old.
	historyChanges: 'history.changes',
	historyDays: 'history.days',
	// How many snapshots each device keeps, apart from those marked Keep.
	historyLimit: 'history.limit',
	// Common account-resolution defaults: account role -> template, shared by all
	// providers (see lib/accountResolution/defaults.ts). Templates only, no secrets.
	accountResolutionDefaults: 'accountResolution.defaults'
} as const;

/**
 * Settings that used to be shared and are now device settings, under the same keys. A list of
 * shared settings from an older version may still hold them; they are not taken from it.
 */
export const MOVED_TO_DEVICE_KEYS: string[] = [
	'webdav-settings',
	'netWorth.period',
	'expensesCard.periodType',
	'expensesCard.rollingDays',
	'prices.skippedProviders'
];

/**
 * Settings specific to this device. They are never synced. What a backup holds of them is said
 * by the backup rules; credentials leave the device only in its encrypted credentials group.
 */
export const DeviceSettingKeys = {
	// Downloaded provider catalogues: Record<providerId, { fetchedAt: ISO, products: CatalogueProduct[] }>.
	// A cache for browsing the catalogue; refreshed only by an explicit button press.
	priceCatalogues: 'prices.catalogues',
	// Home screen cards: visible card names, in display order. Each device keeps its own layout.
	// (Previously a shared setting under the same key; read as a fallback in appService.getVisibleCards.)
	visibleCards: 'homeCardNames',
	// Titles of the account groups shown collapsed on the Account Groups page. Shape: string[]
	collapsedAccountGroups: 'accountGroups.collapsed',
	// Net worth card period
	netWorthPeriod: 'netWorth.period',
	// Expenses home card: 'calendar-month' or 'rolling-days'
	expensesCardPeriodType: 'expensesCard.periodType',
	// Expenses home card: window size when periodType is 'rolling-days'
	expensesCardRollingDays: 'expensesCard.rollingDays',
	// skippedProviders: string[] — providers unticked on the Price Download page. They stay
	// enabled and mapped, but are left out of the next download. Default: none (all included).
	priceSkippedProviders: 'prices.skippedProviders',
	// WebDAV connection. Shape: WebDavSettings (url, username, password). Holds a credential.
	webdavSettings: 'webdav-settings',
	// Peer sync identity for this device
	peerId: 'peerId',
	peerName: 'peerName',
	// The UUID this device had before its ID was derived from its key. Kept until the objects it
	// wrote under that ID are forgotten (see doc/projects/2026-11-11_device-identity.md, step 5).
	previousDeviceId: 'previousDeviceId',
	// Only set by earlier versions, when `previousDeviceId` was the device of a restored backup.
	// Such a record is dropped (see services/restoredDevice.ts).
	previousDeviceHeld: 'previousDeviceHeld',
	// Fields a restore left empty because they are secrets, e.g. 'webdav.password' (see
	// restoreMissing.ts). The pages mark them as required until they are filled in.
	restoreMissing: 'restoreMissing',
	// Secret shared by the devices paired with each other (base64, 32 bytes). The Peer Sync room and
	// its signaling password are derived from it (sync/syncGroup.ts). Device-only: it is a credential.
	syncGroupSecret: 'syncGroupSecret',
	// Set once the devices paired before `TrustedPeer.syncGroupId` existed have been given one.
	syncGroupMembersMarked: 'syncGroupMembersMarked',
	// Whether to automatically reload the ledger after a peer sync pull/merge (default: true)
	peerAutoReload: 'peerAutoReload',
	// TURN/ICE servers (JSON array) for peer connections that can't go direct. Device-only: holds credentials
	peerIceServers: 'peerIceServers',
	// import book from filesystem via File System API
	importBookDirectory: 'importBookDirectory',
	// Whether to automatically reload the ledger after an OPFS import (default: true)
	importAutoReload: 'importAutoReload',
	// export book to filesystem via File System API
	exportBookDirectory: 'exportBookDirectory',
	// Whether to use the binary ledger cache on load (default: true)
	ledgerCacheEnabled: 'ledgerCacheEnabled',
	// IDs of the sample transactions seeded into the CRDT store by the demo data (removed with it)
	demoXactIds: 'demoXactIds',
	// IDs of the sample scheduled transactions seeded by the demo data (removed with it)
	demoScxIds: 'demoScxIds',
	// OPFS file metadata snapshot for staleness detection (path -> "size|lastModified")
	ledgerMetaSnapshot: 'ledger.metaSnapshot',
	// Scheduled-transaction reminder: enabled flag, time of day ('HH:mm') and the date it last fired
	notificationsEnabled: 'notifications.enabled',
	notificationTime: 'notifications.time',
	notificationLastShown: 'notifications.lastShown',
	// Auto-upload changes to WebDAV after each write. The stored key keeps its old name:
	// files of the released formats hold it.
	webdavAutoUpload: 'webdav-auto-backup',
	// Per-file remote timestamps at last successful WebDAV upload or download
	// Shape: { settings: ISO | null, scheduled: ISO | null }
	webdavLastSyncTs: 'webdav-last-sync-ts',
	// What this device remembers about the storage of a channel, key `<this>:<folder id>`: which
	// storage and key it used, and a conversion under way, with its passphrases (see
	// services/folder/storageState.ts). Device-only.
	storageState: 'storage-state',
	// S3 sync bucket connection. Device-only: holds credentials.
	// Shape: { endpoint, region, bucket, prefix, accessKeyId, secretAccessKey, encrypt }
	s3Settings: 's3-settings',
	// The passphrase of its own that an earlier version gave the S3 bucket, until the bucket has
	// been opened with it. A credential.
	s3EarlierPassphrase: 's3-earlier-passphrase',
	// Content hash of each Beancount file at the last sync with the S3 bucket, as the common
	// ancestor for conflict detection. Shape: Record<path, hash>
	s3SyncBase: 's3-sync-base',
	// Hashes verified (by comparing the text) to be the same content as the base hash, e.g. a copy
	// that differs only in line endings. Counted as the base when classifying, so they are not
	// conflicts. Shape: Record<path, { base: hash, hashes: hash[] }>; void once the base changes.
	s3SyncEquiv: 's3-sync-equiv',
	// The same two for the WebDAV folder.
	webdavSyncBase: 'webdav-sync-base',
	webdavSyncEquiv: 'webdav-sync-equiv',
	// Delta sync progress per store and bucket, key prefix: `<this>:<kind>:<bucket id>`.
	// Shape: DeltaState (see sync/deltaSync.ts). Device-only: it says what this device has applied.
	deltaSyncState: 'delta-sync-state',
	// Set when a local CRDT store is destroyed, key `<this>:<kind>`: delta-sync progress saved
	// before it no longer counts (see sync/deltaStateStorage.ts). Shape: ULID string.
	deltaSyncEpoch: 'delta-sync-epoch',
	// When this device last completed an S3 upload or download. Shape: ISO string
	s3LastSync: 's3-last-sync',
	// Auto-upload changes to the S3 bucket after each write. Shape: boolean.
	// The stored key keeps its old name: files of the released formats hold it.
	s3AutoUpload: 's3-auto-backup',
	// Which sync options are enabled on this device (shown in the menu). Shape: boolean.
	// When unset, an option counts as enabled if it was already configured (see syncOptions.svelte.ts)
	syncWebdavEnabled: 'sync.webdav.enabled',
	syncS3Enabled: 'sync.s3.enabled',
	syncPeerEnabled: 'sync.peer.enabled',
	// When each sync channel last completed a sync from the Sync hub or home card.
	// Shape: Record<channelId, ISO string>. S3 also has its own s3LastSync, which takes precedence.
	syncChannelLastSync: 'sync.channel.last-sync',
	// Days without a completed sync before the Sync page warns. Number; default 7.
	syncStaleDays: 'sync.stale-days',
	// Minutes between the last change and the automatic upload, for all channels (see
	// services/uploadQueue.ts). Number; default 2.
	uploadDelayMinutes: 'sync.upload-delay-minutes',
	// The CORS proxy (worker/proxy.ts), one connection so that its key stays with its URL.
	// Shape: { url, key }. url: e.g. 'https://your-worker.workers.dev/api/proxy'; empty: the
	// app's own same-origin '/api/proxy'. key: a credential.
	proxy: 'proxy',
	// Aware Super's site API key (sent as X-API-KEY via the proxy). A credential.
	awareApiKey: 'prices.aware.api-key',
	// Price download bookkeeping for this device. Shape: PriceDownloadStatus
	// (see services/prices/priceDownloadService.ts): lastRun, fixingDate,
	// written/added/updated counts, fetched and skipped symbols, lastError.
	priceDownloadStatus: 'prices.download.status',
	// Speech Entry transcription engine: 'builtin' (the browser's Web Speech API,
	// the default) or 'mistral' (Mistral Voxtral, see services/speechService.ts).
	speechEngine: 'speech.engine',
	// BCP-47 language tag for transcription ('en-US', 'de-DE', …). Empty: the
	// engine's own default.
	speechLanguage: 'speech.language',
	// Whether Quick Entry shows the microphone button (Voice mode). Boolean; default off.
	speechVoiceMode: 'speech.voice-mode',
	// Mistral API key for Voxtral transcription. A credential.
	mistralApiKey: 'speech.mistral.api-key',
	// Voxtral model id used for transcription. Default: MISTRAL_TRANSCRIPTION_MODEL.
	mistralTranscriptionModel: 'speech.mistral.model',
	// Scalable Capital tokens pasted from scripts/scalable_token.py (Scalable
	// importer, src/lib/importers/scalable/auth.ts). Credentials.
	scalableTokens: 'importer.scalable.tokens',
	// Enable Banking app credentials (application ID + private key PEM, Enable
	// Banking importer, src/lib/importers/enablebanking/auth.ts). Credentials.
	enableBankingCredentials: 'importer.enablebanking.credentials',
	// Enable Banking sessions created on this device (consent references +
	// account lists, src/lib/importers/enablebanking/sessions.ts). Credentials: only usable
	// together with the private key above.
	enableBankingSessions: 'importer.enablebanking.sessions',
	// Bank authorizations in progress (keyed by `state`, expiring), and the last
	// fetched account balances. Device-only, like the sessions they belong to.
	enableBankingPendingAuth: 'importer.enablebanking.pendingAuth',
	enableBankingBalances: 'importer.enablebanking.balances',
	// IBKR Flex Web Service token and query ID (IBKR download,
	// src/lib/downloaders/ibkr/credentials.ts). Credentials.
	ibkrFlexCredentials: 'importer.ibkr.flex-credentials',
	// The user's security key (doc/backup.md#security-key): one key for sensitive operations and,
	// later, encrypted storage and saved files. Device-only: it is a credential, never displayed.
	securityKey: 'securityKey',
	// A salted, deliberately slow hash of the security key, to check what the user types. Not a
	// credential: it stays when the credentials are removed (see services/securityKey.ts).
	securityKeyHash: 'securityKeyHash',
	// When this device first had data for its history and no snapshot of it yet, from which the
	// days to the first automatic one count. Shape: ISO string.
	historyFirstDataAt: 'history.first-data-at',
	// Which history snapshots this device uploaded to a channel's folder, key
	// `<this>:<folder id>`. Shape: CopyState (see services/history/copyState.ts). Device-only.
	historyCopies: 'history.copies',
	// Removed devices whose data is still to be deleted from a channel's folder. Shape:
	// PendingRemoval[] (see services/removal.ts). Device-only.
	pendingRemovals: 'sync.pending-removals',
	// What signed this device out, for the notice (see services/signOut.ts). Shape: SignedOut.
	signedOut: 'sync.signed-out',
	// When the user last entered the secrets of a connection, the security key or a sync group.
	// An older removal of this device does not sign it out. Number: ms since the epoch.
	secretsEnteredAt: 'sync.secrets-entered-at'
} as const;

/** The keys a shared setting can be written under. The importer configs have one each. */
export type SettingKey = (typeof SettingKeys)[keyof typeof SettingKeys] | `importer.${string}`;

/**
 * `K`, unless it is a declared device setting. Some of those start with `importer.` too and would
 * pass as an importer config, yet they hold credentials, which must not become shared settings.
 */
type NotDeviceKey<K> = K extends (typeof DeviceSettingKeys)[keyof typeof DeviceSettingKeys]
	? never
	: K;

/** Whether `key` is declared as a shared setting; for keys that come from outside the code. */
export const isSharedSettingKey = (key: string): key is SettingKey =>
	(Object.values(SettingKeys) as string[]).includes(key) ||
	(key.startsWith('importer.') && !(Object.values(DeviceSettingKeys) as string[]).includes(key));

/** The keys a device setting can be written under. Some have one entry per store or bucket. */
export type DeviceSettingKey =
	| (typeof DeviceSettingKeys)[keyof typeof DeviceSettingKeys]
	| `${typeof DeviceSettingKeys.deltaSyncState | typeof DeviceSettingKeys.deltaSyncEpoch}:${string}`
	| `${typeof DeviceSettingKeys.storageState | typeof DeviceSettingKeys.historyCopies}:${string}`;

/** Imported on demand: the store's modules import this one. */
const settingsStore = async () =>
	(await import('#lib/storage/settingsStoreRegistry')).getSettingsStore();

/** The shared settings, kept in a CRDT document (see storage/crdtSettingsStore.ts). */
class UserSettings {
	async get<T>(key: unknown): Promise<T | null> {
		const stored = await (await settingsStore()).value(key as string);

		if (stored === undefined) return null;

		let value = null;
		try {
			value = JSON.parse(stored);
		} catch {
			value = stored;
		}

		return value;
	}

	/** Every setting as stored. To sync, use `exportSettingsJson()`, which checks the list. */
	async getAllWithSecrets() {
		return (await settingsStore()).entries();
	}

	async set<K extends SettingKey>(key: NotDeviceKey<K>, value: unknown) {
		// `undefined` has no JSON form; stored as `null`, which reads the same.
		const jsonValue = JSON.stringify(value ?? null);

		await (await settingsStore()).put([{ key, value: jsonValue }]);
	}

	async delete(key: string) {
		await (await settingsStore()).remove(key);
	}
}

class DeviceSettings {
	async get<T>(key: unknown): Promise<T | null> {
		const setting = await db.deviceSettings.get(key);

		if (!setting) return null;

		let value = null;
		try {
			value = JSON.parse(setting.value);
		} catch {
			value = setting.value;
		}

		return value;
	}

	/** Every device setting as stored, credentials included. */
	async getAllWithSecrets() {
		return db.deviceSettings.toArray();
	}

	async set(key: DeviceSettingKey, value: unknown) {
		const jsonValue = JSON.stringify(value);
		const setting = new Setting(key, jsonValue);

		await db.deviceSettings.put(setting);
	}

	async delete(key: string) {
		await db.deviceSettings.delete(key);
	}
}

const settings = new UserSettings();
const deviceSettings = new DeviceSettings();

export { settings, deviceSettings };
