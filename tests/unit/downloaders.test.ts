import { describe, expect, it } from 'vitest';
import { DeviceSettingKeys, deviceSettings } from '../../src/lib/settings';
import { PORTABLE_DEVICE_KEYS, DEVICE_RULES } from '../../src/lib/services/backup/rules';
import {
	clearFlexCredentials,
	loadFlexCredentials,
	saveFlexCredentials,
	validateFlexCredentials
} from '../../src/lib/downloaders/ibkr/credentials';
import { DownloadError } from '../../src/lib/downloaders/types';
import {
	KEEP_REPORTS,
	listStagedReports,
	readStagedReport,
	stageReport
} from '../../src/lib/downloaders/staging';
import { listFileTree } from '../../src/lib/utils/opfslib';
import { collectExportableFiles } from '../../src/lib/utils/opfsExport';

describe('IBKR Flex credentials', () => {
	it('are stored device-only and round-trip', async () => {
		expect(await loadFlexCredentials()).toBeNull();
		await saveFlexCredentials(' 12345678901234 ', ' 987 ');
		expect(await loadFlexCredentials()).toEqual({ token: '12345678901234', queryId: '987' });
		expect(await deviceSettings.get(DeviceSettingKeys.ibkrFlexCredentials)).toBeTruthy();
		await clearFlexCredentials();
		expect(await loadFlexCredentials()).toBeNull();
	});

	it('are a whole-secret backup rule, so they never travel in plain text', () => {
		expect(DEVICE_RULES[DeviceSettingKeys.ibkrFlexCredentials]).toEqual({
			wholeSecret: 'ibkrFlex'
		});
		expect(PORTABLE_DEVICE_KEYS).not.toContain(DeviceSettingKeys.ibkrFlexCredentials);
	});

	it('are validated', () => {
		expect(() => validateFlexCredentials('', '1')).toThrow(DownloadError);
		expect(() => validateFlexCredentials('abc def ghijkl', '1')).toThrow(/token/);
		expect(() => validateFlexCredentials('12345678901234', 'abc')).toThrow(/query ID/);
	});
});

describe('staged reports', () => {
	it('are saved under .cashier/downloads/ibkr and read back', async () => {
		const staged = await stageReport('ibkr', 'ibkr-flex-2026-12-06.xml', '<x/>');
		expect(staged.path).toBe('.cashier/downloads/ibkr/ibkr-flex-2026-12-06.xml');
		expect(await readStagedReport(staged)).toBe('<x/>');
		expect((await listStagedReports('ibkr')).map((r) => r.name)).toEqual([
			'ibkr-flex-2026-12-06.xml'
		]);
	});

	it('replace a same-named report', async () => {
		await stageReport('ibkr', 'a.xml', 'one');
		const again = await stageReport('ibkr', 'a.xml', 'two');
		expect(await readStagedReport(again)).toBe('two');
		expect(await listStagedReports('ibkr')).toHaveLength(1);
	});

	it('keep only the newest', async () => {
		for (let i = 1; i <= KEEP_REPORTS + 3; i++) {
			await stageReport('ibkr', `ibkr-flex-2026-12-${String(i).padStart(2, '0')}.xml`, `${i}`);
		}
		const names = (await listStagedReports('ibkr')).map((r) => r.name);
		expect(names).toHaveLength(KEEP_REPORTS);
		expect(names).toContain('ibkr-flex-2026-12-13.xml');
		expect(names).not.toContain('ibkr-flex-2026-12-01.xml');
	});

	it('reject unsafe names', async () => {
		await expect(stageReport('ibkr', '../x.xml', '')).rejects.toThrow(/Invalid/);
		await expect(stageReport('../ibkr', 'x.xml', '')).rejects.toThrow(/Invalid/);
	});

	it('stay out of the ledger export', async () => {
		await stageReport('ibkr', 'a.xml', 'x');
		const tree = await listFileTree();
		expect(tree.some((e) => e.path === '.cashier/downloads/ibkr/a.xml')).toBe(true);
		const exported = await collectExportableFiles();
		expect(exported.some((e) => e.path.startsWith('.cashier'))).toBe(false);
	});
});
