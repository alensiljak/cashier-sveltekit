/*
    sync-hub e2e (tests/e2e/sync-hub.spec.ts), as a Vitest page-flow test over
    the demo book: /sync with no sync option enabled shows the empty state and
    no channel rows, links to the backup file page and the sync options, and
    the stale-period select is persisted across a remount ("reload").

    The e2e clicked the links and asserted the URL; here the links are plain
    anchors, so we assert their href — actual navigation stays an E2E concern.
*/
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('$app/paths', async () => (await import('../helpers/renderRoute')).pathsModule());
vi.mock('#lib/services/ledgerWorkerClient', async () =>
	(await import('../helpers/renderRoute')).ledgerWorkerModule()
);
vi.mock('#lib/services/ledgerReload', async () =>
	(await import('../helpers/renderRoute')).ledgerReloadModule()
);
vi.mock('#lib/services/uploadQueue', async (importOriginal) => ({
	...(await importOriginal<typeof import('#lib/services/uploadQueue')>()),
	scheduleUpload: vi.fn()
}));
vi.mock('#lib/utils/notifier', () => ({
	default: { init: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));
// Real WASM for the xact store's parse; skip only the debounced live validation.
vi.mock('#lib/services/rustledger', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/rustledger')>();
	return { ...actual, validateSource: vi.fn(() => ({ errors: [] })) };
});

import SyncPage from '../../src/routes/sync/+page.svelte';
import { DeviceSettingKeys, deviceSettings } from '#lib/settings';
import { seedDemoData } from '../helpers/seedDemo';
import {
	ledgerReloadMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	setRoute,
	stubBrowserGaps
} from '../helpers/renderRoute';

beforeEach(async () => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	await seedDemoData();
	ledgerReloadMock.reloadLedgerFromOpfs.mockClear();
	setRoute('/sync', {}, '/sync');
});

afterEach(() => {
	cleanup();
});

describe('sync hub (/sync, no sync option selected)', () => {
	it('says so and lists no channels', async () => {
		const page = render(SyncPage);

		await waitFor(() => {
			expect(page.getByRole('heading', { name: 'More' })).toBeTruthy();
			expect(page.getByText('No sync options selected', { exact: false })).toBeTruthy();
		});
		expect(page.container.querySelectorAll('[data-testid^="channel-"]')).toHaveLength(0);
	});

	it('links to the backup file page and to the sync options', async () => {
		const page = render(SyncPage);

		await waitFor(() => {
			expect(page.getByRole('link', { name: /Backup file/ })).toBeTruthy();
		});
		expect(page.getByRole('link', { name: /Backup file/ }).getAttribute('href')).toBe(
			'/sync/backup-file'
		);
		expect(page.getByRole('link', { name: /^Restore/ }).getAttribute('href')).toBe('/sync/restore');
		expect(page.getByRole('link', { name: /Sync settings/ }).getAttribute('href')).toBe(
			'/settings#sync-options'
		);
	});

	it('remembers the stale period across a remount', async () => {
		const first = render(SyncPage);
		const select = first.getByTestId('stale-days') as HTMLSelectElement;
		await waitFor(() => {
			expect(select.value).toBe('7');
		});

		await fireEvent.change(select, { target: { value: '14' } });
		await waitFor(() => {
			expect(select.value).toBe('14');
		});
		expect(await deviceSettings.get(DeviceSettingKeys.syncStaleDays)).toBe(14);
		first.unmount();

		// a remount is the component-test equivalent of the e2e's page.reload()
		const second = render(SyncPage);
		await waitFor(() => {
			expect((second.getByTestId('stale-days') as HTMLSelectElement).value).toBe('14');
		});
	});
});
