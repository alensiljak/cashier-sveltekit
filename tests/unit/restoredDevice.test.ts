import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import db from '#lib/data/db';
import { releaseRestoredDevice } from '#lib/services/restoredDevice';
import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
import type { DeltaSync } from '#lib/sync/deltaSync';
import { afterSync } from '#lib/sync/deltaSyncRegistry';

const previousId = () => deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId);

const sync = () => ({
	publishAck: vi.fn(),
	retire: vi.fn(),
	compactIfDue: vi.fn(),
	cleanLegacy: vi.fn(),
	resetIfDue: vi.fn()
});

beforeEach(() => db.deviceSettings.clear());

/** As an earlier version left it after a restore, with the question not answered yet. */
async function held() {
	await deviceSettings.set(DeviceSettingKeys.previousDeviceId, 'old-device');
	await deviceSettings.set(DeviceSettingKeys.previousDeviceHeld, true);
}

describe('a restored device that an earlier version recorded', () => {
	it('is released while it was held', async () => {
		await held();

		await releaseRestoredDevice();

		expect(await previousId()).toBeFalsy();
		expect(await deviceSettings.get(DeviceSettingKeys.previousDeviceHeld)).toBe(false);
	});

	it('is not retired by a sync that comes first', async () => {
		await held();
		const s = sync();

		await afterSync(s as unknown as DeltaSync, { compact: true });

		expect(s.retire).not.toHaveBeenCalled();
		// The rest of the clean-up still runs.
		expect(s.resetIfDue).toHaveBeenCalled();
	});

	it('leaves the ID this device had before, which a sync still retires', async () => {
		await deviceSettings.set(DeviceSettingKeys.previousDeviceId, 'own-uuid');
		const s = sync();

		await afterSync(s as unknown as DeltaSync, { compact: true });

		expect(s.retire).toHaveBeenCalledWith('own-uuid');
		expect(await previousId()).toBe('own-uuid');
	});
});
