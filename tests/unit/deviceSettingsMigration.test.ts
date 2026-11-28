/*
    The database upgrade that makes the WebDAV connection and some view preferences device
    settings. The old database is made first, so db.ts is imported only afterwards.
*/
import Dexie from 'dexie';
import { expect, it } from 'vitest';

const row = (key: string, value: unknown) => ({ key, value: JSON.stringify(value) });

const connection = { url: 'https://dav.example.com', username: 'alice', password: 'secret' };

async function createVersion11() {
	const old = new Dexie('Cashier');
	old.version(11).stores({
		settings: 'key',
		deviceSettings: 'key',
		peers: 'id',
		peerSyncBaseline: '[endpointId+path]',
		deviceKeys: 'id',
		introductions: 'id',
		revocations: 'id'
	});
	await old.table('settings').bulkAdd([
		row('currency', 'EUR'),
		row('webdav-settings', connection),
		row('netWorth.period', 'ytd'),
		row('expensesCard.periodType', 'rolling-days'),
		row('expensesCard.rollingDays', 14),
		row('prices.skippedProviders', ['yahoo']),
		row('accountGroups', [
			{ title: 'Cash', accounts: ['Assets:Cash'], collapsed: true },
			{ title: 'Bank', accounts: [], collapsed: false },
			{ title: 'Loans', accounts: [] }
		])
	]);
	await old.table('deviceSettings').add(row('peerName', 'Phone'));
	old.close();
}

it('moves the settings of this device out of the shared ones', async () => {
	await createVersion11();

	const { default: db } = await import('#lib/data/db');

	const read = async (table: typeof db.settings) =>
		Object.fromEntries(
			((await table.toArray()) as { key: string; value: string }[]).map((s) => [
				s.key,
				JSON.parse(s.value)
			])
		);
	expect(await read(db.settings)).toEqual({
		currency: 'EUR',
		accountGroups: [
			{ title: 'Cash', accounts: ['Assets:Cash'] },
			{ title: 'Bank', accounts: [] },
			{ title: 'Loans', accounts: [] }
		]
	});
	expect(await read(db.deviceSettings)).toEqual({
		peerName: 'Phone',
		'webdav-settings': connection,
		'netWorth.period': 'ytd',
		'expensesCard.periodType': 'rolling-days',
		'expensesCard.rollingDays': 14,
		'prices.skippedProviders': ['yahoo'],
		'accountGroups.collapsed': ['Cash']
	});
});
