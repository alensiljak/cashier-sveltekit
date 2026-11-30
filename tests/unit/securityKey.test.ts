/*
    The security key: the hash that checks what the user types, the gate on setting and replacing
    it, and erasing the device when it is forgotten (doc/backup.md#security-key).
*/
import { beforeEach, describe, expect, it } from 'vitest';

import db from '#lib/data/db';
import { Setting } from '#lib/data/model';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { eraseDevice } from '#lib/services/eraseDevice';
import {
	hasSecurityKey,
	hashSecurityKey,
	matchesHash,
	MIN_SECURITY_KEY_LENGTH,
	setSecurityKey,
	verifySecurityKey,
	WrongSecurityKeyError
} from '#lib/services/securityKey';

beforeEach(async () => {
	await db.deviceSettings.clear();
});

describe('hashSecurityKey / matchesHash', () => {
	it('matches the key it was made from, not another one', async () => {
		const hash = await hashSecurityKey('correct horse battery staple');

		expect(await matchesHash('correct horse battery staple', hash)).toBe(true);
		expect(await matchesHash('wrong horse battery staple', hash)).toBe(false);
	});

	it('salts the hash: the same key hashes differently each time', async () => {
		const a = await hashSecurityKey('correct horse battery staple');
		const b = await hashSecurityKey('correct horse battery staple');

		expect(a.salt).not.toBe(b.salt);
		expect(a.hash).not.toBe(b.hash);
	});
});

describe('setSecurityKey', () => {
	it('sets the first key: saves the credential and the hash', async () => {
		await setSecurityKey('correct horse battery staple');

		expect(await hasSecurityKey()).toBe(true);
		expect(await deviceSettings.get(DeviceSettingKeys.securityKey)).toBe(
			'correct horse battery staple'
		);
		expect(await verifySecurityKey('correct horse battery staple')).toBe(true);
	});

	it('rejects a key shorter than the minimum', async () => {
		const short = 'a'.repeat(MIN_SECURITY_KEY_LENGTH - 1);
		await expect(setSecurityKey(short)).rejects.toThrow(
			`at least ${MIN_SECURITY_KEY_LENGTH} characters`
		);
		expect(await hasSecurityKey()).toBe(false);
	});

	it('replacing an existing key needs the current one', async () => {
		await setSecurityKey('first security key!');

		await expect(setSecurityKey('second security key!')).rejects.toThrow(
			'current security key is required'
		);
		// The wrong current key is refused too.
		await expect(setSecurityKey('second security key!', 'not it, not at all')).rejects.toThrow(
			WrongSecurityKeyError
		);
		// The key was not changed by either failed attempt.
		expect(await verifySecurityKey('first security key!')).toBe(true);

		await setSecurityKey('second security key!', 'first security key!');
		expect(await verifySecurityKey('second security key!')).toBe(true);
		expect(await verifySecurityKey('first security key!')).toBe(false);
	});
});

describe('verifySecurityKey', () => {
	it('is false when no key is set yet', async () => {
		expect(await verifySecurityKey('anything at all!')).toBe(false);
	});
});

describe('eraseDevice', () => {
	it('removes the credentials and the security key, and keeps the rest', async () => {
		await setSecurityKey('correct horse battery staple');
		await deviceSettings.set(DeviceSettingKeys.proxy, { url: 'https://proxy.example', key: 'k' });
		await deviceSettings.set(DeviceSettingKeys.syncGroupSecret, 'group');
		await db.deviceSettings.put(new Setting('peerName', JSON.stringify('My phone')));

		await eraseDevice();

		expect(await deviceSettings.get(DeviceSettingKeys.proxy)).toEqual({
			url: 'https://proxy.example',
			key: ''
		});
		expect(await deviceSettings.get(DeviceSettingKeys.securityKey)).toBeNull();
		expect(await deviceSettings.get(DeviceSettingKeys.syncGroupSecret)).toBeNull();
		expect(await db.deviceSettings.get('peerName')).toBeDefined();
		expect(await hasSecurityKey()).toBe(false);
		// A new key can be set.
		await setSecurityKey('another long security key');
		expect(await verifySecurityKey('another long security key')).toBe(true);
	});
});
