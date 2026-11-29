/**
 * Format 3, not released yet: it may change until it is. The file is JSON, gzipped, and may be
 * encrypted as a whole (../envelope.ts); ../index.ts undoes both. Every section is optional:
 *
 * - settings:    the shared settings (Yjs state, base64)
 * - scx:         the scheduled transactions (Yjs state, base64)
 * - workingSet:  the working set of transactions (Yjs state, base64)
 * - device:      { id, settings }: portable device settings (secret fields blanked) and the device ID
 * - peers:       { peers, revocations }: trusted devices and the tombstones of evicted ones
 * - withheld:    the blanked secret fields that had a value ('s3.accessKeyId')
 * - credentials: { '<store>:<setting key>': the setting's value, whole and as stored }. The app
 *   writes them into encrypted files only
 *
 * `device` and `peers` together are "This device".
 *
 * A saved file says when it was made (`createdAt`). A history snapshot is such a file with the
 * first three sections only, and `snapshot`: when it was made, by which device, why, and its
 * record counts. Either is signed, by a last member `signature` (../signature.ts). A restore
 * reads none of these.
 *
 * The keys below are what files of this format hold.
 */
import * as Y from 'yjs';
import type { BackupData, Credential, StoredSetting } from '../model';
import {
	checkSettingsList,
	readDevice,
	readPeers,
	readState,
	readWithheld,
	type SecretSetting
} from './common';

const DEVICE_KEYS = [
	'homeCardNames',
	'accountGroups.collapsed',
	'netWorth.period',
	'expensesCard.periodType',
	'expensesCard.rollingDays',
	'prices.skippedProviders',
	'webdav-settings',
	'peerName',
	'peerAutoReload',
	'peerIceServers',
	'importAutoReload',
	'ledgerCacheEnabled',
	'notifications.enabled',
	'notifications.time',
	'webdav-auto-backup',
	's3-settings',
	's3-auto-backup',
	'sync.webdav.enabled',
	'sync.s3.enabled',
	'sync.peer.enabled',
	'sync.stale-days',
	'sync.upload-delay-minutes',
	'proxy',
	'speech.engine',
	'speech.language',
	'speech.voice-mode',
	'speech.mistral.model',
	'securityKeyHash'
];

const SECRET_SETTINGS: SecretSetting[] = [
	{ label: 'webdav', store: 'device', key: 'webdav-settings' },
	{ label: 's3', store: 'device', key: 's3-settings' },
	{ label: 'ice', store: 'device', key: 'peerIceServers' },
	{ label: 'proxy', store: 'device', key: 'proxy' },
	{ label: 'mistral', store: 'device', key: 'speech.mistral.api-key' },
	{ label: 'aware', store: 'device', key: 'prices.aware.api-key' },
	{ label: 'scalable', store: 'device', key: 'importer.scalable.tokens' },
	{ label: 'enableBanking', store: 'device', key: 'importer.enablebanking.credentials' },
	{ label: 'enableBankingSessions', store: 'device', key: 'importer.enablebanking.sessions' },
	{ label: 'securityKey', store: 'device', key: 'securityKey' }
];

/** The map of the shared settings' document that holds them, each as { key, value }. */
const SETTINGS_MAP = 'settings';

/** The settings that a saved state of the shared settings holds, sorted by key. */
function settingsIn(state: Uint8Array): StoredSetting[] {
	const doc = new Y.Doc();
	try {
		Y.applyUpdate(doc, state);
		const records = [...doc.getMap<unknown>(SETTINGS_MAP)];
		const list = checkSettingsList(records.map(([, record]) => record));
		if (list.some((setting, i) => setting.key !== records[i][0])) {
			throw new Error('The settings data has an invalid entry');
		}
		return list.sort((a, b) => a.key.localeCompare(b.key));
	} finally {
		doc.destroy();
	}
}

function readCredentials(value: unknown): { labels: string[]; list: Credential[] } | undefined {
	if (value === undefined) return undefined;
	const damaged = () => new Error('Not a valid Cashier backup: the credentials are damaged');
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw damaged();
	const entries = value as Record<string, unknown>;
	const labels: string[] = [];
	const list = SECRET_SETTINGS.flatMap(({ label, store, key }): Credential[] => {
		const entry = entries[`${store}:${key}`];
		if (entry === undefined) return [];
		if (typeof entry !== 'string') throw damaged();
		labels.push(label);
		return [{ store, key, value: entry }];
	});
	return { labels, list };
}

export function readV3(file: Record<string, unknown>): BackupData {
	const settings = readState(file.settings, 'the shared settings');
	const scx = readState(file.scx, 'the scheduled transactions');
	const credentials = readCredentials(file.credentials);
	return {
		version: 3,
		settings: settings && settingsIn(settings),
		settingsState: settings,
		scx: scx && { state: scx },
		workingSet: readState(file.workingSet, 'the working set'),
		device: readDevice(file.device, DEVICE_KEYS),
		peers: readPeers(file.peers),
		withheld: readWithheld(file.withheld, SECRET_SETTINGS),
		credentials: credentials?.labels,
		fileCredentials: credentials?.list
	};
}
