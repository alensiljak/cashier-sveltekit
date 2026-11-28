/*
    Data access layer, using Dexie.
*/
import Dexie, { type Table } from 'dexie';
import {
	// Account,
	// Xact,
	// Payee,
	// Posting,
	Setting,
	TrustedPeer,
	PendingIntroduction,
	Revocation,
	PeerSyncBaseline
} from '#lib/data/model';

// Define the schema

interface CashierDatabase extends Dexie {
	// accounts: Table;
	// payees: Table;
	settings: Table;
	deviceSettings: Table;
	peers: Table;
	peerSyncBaseline: Table;
	deviceKeys: Table;
	introductions: Table;
	revocations: Table;
	// xacts: Table;
}

const db = new Dexie('Cashier') as CashierDatabase;

// Schema

db.version(1).stores({
	lastXact: 'payee',
	scheduled: '++id, nextDate',
	settings: 'key'
});

db.version(2).stores({
	lastXact: 'payee',
	scheduled: '++id, nextDate',
	settings: 'key',
	peers: 'id'
});

db.version(3).stores({
	lastXact: null,
	scheduled: '++id, nextDate',
	settings: 'key',
	peers: 'id'
});

// Keys that moved from settings → deviceSettings in v4 (mirrors DeviceSettingKeys values)
const DEVICE_KEYS_V4 = [
	'peerId',
	'peerName',
	'importBookDirectory',
	'importBookFileSpec',
	'ledgerCacheEnabled',
	'ledger.metaSnapshot'
];

// Keys that moved back from deviceSettings → settings in v5
const USER_KEYS_V5 = ['importBookFileSpec'];

db.version(4)
	.stores({
		scheduled: '++id, nextDate',
		settings: 'key',
		deviceSettings: 'key',
		peers: 'id'
	})
	.upgrade(async (tx) => {
		for (const key of DEVICE_KEYS_V4) {
			const record = await tx.table('settings').get(key);
			if (record) {
				await tx.table('deviceSettings').put(record);
				await tx.table('settings').delete(key);
			}
		}
	});

db.version(5)
	.stores({
		scheduled: '++id, nextDate',
		settings: 'key',
		deviceSettings: 'key',
		peers: 'id'
	})
	.upgrade(async (tx) => {
		for (const key of USER_KEYS_V5) {
			const record = await tx.table('deviceSettings').get(key);
			if (record) {
				await tx.table('settings').put(record);
				await tx.table('deviceSettings').delete(key);
			}
		}
	});

db.version(6).stores({
	scheduled: '++id, nextDate',
	settings: 'key',
	deviceSettings: 'key',
	peers: 'id',
	peerSyncBaseline: '[endpointId+path]'
});

// The scheduled transactions live in the CRDT store (`CrdtScxStore`); drop the legacy table.
db.version(7).stores({
	scheduled: null,
	settings: 'key',
	deviceSettings: 'key',
	peers: 'id',
	peerSyncBaseline: '[endpointId+path]'
});

// The device's signing key pair (see sync/deviceKey.ts). Holds a non-extractable CryptoKey.
db.version(8).stores({
	scheduled: null,
	settings: 'key',
	deviceSettings: 'key',
	peers: 'id',
	peerSyncBaseline: '[endpointId+path]',
	deviceKeys: 'id'
});

// Introductions of devices by trusted devices, waiting for approval (see sync/introductions.ts).
db.version(9).stores({
	scheduled: null,
	settings: 'key',
	deviceSettings: 'key',
	peers: 'id',
	peerSyncBaseline: '[endpointId+path]',
	deviceKeys: 'id',
	introductions: 'id'
});

// Tombstones of evicted devices (see sync/revocations.ts).
db.version(10).stores({
	scheduled: null,
	settings: 'key',
	deviceSettings: 'key',
	peers: 'id',
	peerSyncBaseline: '[endpointId+path]',
	deviceKeys: 'id',
	introductions: 'id',
	revocations: 'id'
});

// The proxy URL and key became one setting (`DeviceSettingKeys.proxy`).
db.version(11)
	.stores({
		scheduled: null,
		settings: 'key',
		deviceSettings: 'key',
		peers: 'id',
		peerSyncBaseline: '[endpointId+path]',
		deviceKeys: 'id',
		introductions: 'id',
		revocations: 'id'
	})
	.upgrade(async (tx) => {
		const table = tx.table('deviceSettings');
		const read = async (key: string): Promise<string> => {
			const record = await table.get(key);
			try {
				const value: unknown = record && JSON.parse(record.value);
				return typeof value === 'string' ? value : '';
			} catch {
				return '';
			}
		};
		const url = await read('proxy.url');
		const key = await read('proxy.key');
		if (url || key) await table.put({ key: 'proxy', value: JSON.stringify({ url, key }) });
		await table.bulkDelete(['proxy.url', 'proxy.key']);
	});

// The WebDAV connection and some view preferences became device settings, under the same keys.
// So did which account groups are collapsed, which was a field of each group.
const DEVICE_KEYS_V12 = [
	'webdav-settings',
	'netWorth.period',
	'expensesCard.periodType',
	'expensesCard.rollingDays',
	'prices.skippedProviders'
];

db.version(12)
	.stores({
		scheduled: null,
		settings: 'key',
		deviceSettings: 'key',
		peers: 'id',
		peerSyncBaseline: '[endpointId+path]',
		deviceKeys: 'id',
		introductions: 'id',
		revocations: 'id'
	})
	.upgrade(async (tx) => {
		const shared = tx.table('settings');
		const device = tx.table('deviceSettings');
		for (const key of DEVICE_KEYS_V12) {
			const record = await shared.get(key);
			if (!record) continue;
			await device.put({ key, value: record.value });
			await shared.delete(key);
		}

		const record = await shared.get('accountGroups');
		let groups: unknown;
		try {
			groups = record && JSON.parse(record.value);
		} catch {
			return;
		}
		if (!Array.isArray(groups) || !groups.some((g) => g && 'collapsed' in g)) return;
		const collapsed = groups.filter((g) => g?.collapsed).map((g) => g.title);
		await device.put({ key: 'accountGroups.collapsed', value: JSON.stringify(collapsed) });
		const stripped = groups.map((g) => {
			const { collapsed: _, ...rest } = g ?? {};
			return rest;
		});
		await shared.put({ key: 'accountGroups', value: JSON.stringify(stripped) });
	});

// Mappings

db.settings.mapToClass(Setting);
db.deviceSettings.mapToClass(Setting);
db.peers.mapToClass(TrustedPeer);
db.introductions.mapToClass(PendingIntroduction);
db.revocations.mapToClass(Revocation);
db.peerSyncBaseline.mapToClass(PeerSyncBaseline);

export default db;
