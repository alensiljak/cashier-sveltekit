/*
    Tests for the settings-backed common defaults (lib/accountResolution/defaults.ts):
    the middle layer of account resolution, stored as a shared setting.
*/
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { get, set } = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));

vi.mock('#lib/settings', () => ({
	settings: { get, set },
	SettingKeys: { accountResolutionDefaults: 'accountResolution.defaults' }
}));

import { loadCommonDefaults, saveCommonDefaults } from '#lib/accountResolution/defaults';

describe('common defaults', () => {
	beforeEach(() => {
		get.mockReset();
		set.mockReset();
	});

	it('loads empty when nothing was saved', async () => {
		get.mockResolvedValue(null);
		await expect(loadCommonDefaults()).resolves.toEqual({});
		expect(get).toHaveBeenCalledWith('accountResolution.defaults');
	});

	it('loads the saved templates', async () => {
		const saved = { cash: 'Assets:Investments:{broker}:Cash-{currency}' };
		get.mockResolvedValue(saved);
		await expect(loadCommonDefaults()).resolves.toEqual(saved);
	});

	it('saves under the shared setting key', async () => {
		await saveCommonDefaults({ cash: 'Assets:Investments:{broker}:Cash-{currency}' });
		expect(set).toHaveBeenCalledWith('accountResolution.defaults', {
			cash: 'Assets:Investments:{broker}:Cash-{currency}'
		});
	});
});
