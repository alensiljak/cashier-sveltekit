/*
    price-download e2e (tests/e2e/price-download.spec.ts), as Vitest page-flow
    tests over the demo book: the /prices/download layout driven by the book
    (2 tagged prices, 1 provider, collapsible sections remembered), choosing
    the destination through /opfs/file-picker and the append mode (both
    remembered), and the proxy URL/key set on /settings (remembered). The
    /api/proxy HTTP wiring (key + host allowlist) needs the real server and
    stays in E2E as tests/e2e/api-proxy.spec.ts.

    The worker boundary is backed by the real WASM engine over the demo book,
    so loadBookPlan/planBookDownload compute the same plan as in the app.
    "Reload" in the e2e is a remount here; navigation between pages is asserted
    on the navigation mock's goto calls.
*/
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readable } from 'svelte/store';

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
// Real WASM (bookPriceService plans through it); skip only live validation.
vi.mock('#lib/services/rustledger', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/rustledger')>();
	return { ...actual, validateSource: vi.fn(() => ({ errors: [] })) };
});

import { createLedger, ensureInitialized } from '#lib/services/rustledger';
import DownloadPage from '../../src/routes/prices/download/+page.svelte';
import FilePickerPage from '../../src/routes/opfs/file-picker/+page.svelte';
import SettingsPage from '../../src/routes/settings/+page.svelte';
import { SettingKeys, settings } from '#lib/settings';
import { saveFile } from '#lib/utils/opfslib';
import Notifier from '#lib/utils/notifier';
import { demoLedgerFiles } from '../helpers/demoLedger';
import { seedDemoData, type SeededDemo } from '../helpers/seedDemo';
import {
	ledgerReloadMock,
	ledgerWorkerMock,
	navigationMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	setRoute,
	stubBrowserGaps
} from '../helpers/renderRoute';

let seeded: SeededDemo;

beforeEach(async () => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	await ensureInitialized();
	seeded = await seedDemoData();
	ledgerReloadMock.reloadLedgerFromOpfs.mockClear();

	// the worker boundary serves the demo book through the real WASM engine
	const { files, entry } = demoLedgerFiles(await seeded.store.toBeancount());
	const ledger = createLedger(files, entry);
	ledgerWorkerMock.query.mockImplementation(async (bql: string) => {
		try {
			return ledger.query(bql);
		} catch (e) {
			return { columns: [], rows: [], errors: [String(e)] };
		}
	});
	ledgerWorkerMock.getDirectives.mockImplementation(async () => ledger.getDirectives());
	ledgerWorkerMock.getCommodityDirectives.mockImplementation(async () =>
		(ledger.getDirectives() as { type: string; currency: string; meta: unknown }[])
			.filter((d) => d.type === 'commodity')
			.map((d) => ({ currency: d.currency, meta: d.meta }))
	);
	ledgerWorkerMock.getErrors.mockImplementation(async () => ledger.getErrors());
	ledgerWorkerMock.isLoaded = true;
	ledgerWorkerMock.loaded = readable(true);
	ledgerWorkerMock.version = readable(1);

	setRoute('/prices/download', {}, '/prices/download');
});

afterEach(() => {
	cleanup();
});

/** The collapsible section with the given title, e.g. 'Untagged'. */
function sectionWithTitle(container: HTMLElement, title: string): HTMLDetailsElement {
	const details = [...container.querySelectorAll('details')].find((d) =>
		d.textContent?.includes(title)
	);
	if (!details) throw new Error(`no <details> with title ${title}`);
	return details;
}

describe('price download page (/prices/download, demo book)', () => {
	it('shows the book-driven layout; untagged commodities start collapsed', async () => {
		const page = render(DownloadPage);

		// USD and AUD are tagged `EUR:ecbrates/…`, so the ECB provider is selected.
		await waitFor(() => {
			expect(page.getByRole('heading', { name: 'Providers' })).toBeTruthy();
		});
		await waitFor(() => {
			expect(page.getByRole('button', { name: /Download 2 prices/ })).toBeTruthy();
		});
		const download = page.getByRole('button', { name: /Download 2 prices/ }) as HTMLButtonElement;
		expect(download.disabled).toBe(false);
		expect(download.textContent).toContain('1 provider');

		// Sections are collapsed by default and the open state is remembered.
		const untagged = sectionWithTitle(page.container, 'Untagged');
		expect(untagged.open).toBe(false);
		// jsdom doesn't run the summary-click activation behavior, so open the
		// details and fire the toggle event the page's ontoggle listens for
		untagged.open = true;
		await fireEvent(untagged, new Event('toggle'));
		expect(untagged.open).toBe(true);
		page.unmount();

		// a remount is the component-test equivalent of the e2e's page.reload()
		const reloaded = render(DownloadPage);
		await waitFor(() => {
			expect(sectionWithTitle(reloaded.container, 'Untagged').open).toBe(true);
		});
	});

	it('destination and append mode are chosen on the page and remembered', async () => {
		const page = render(DownloadPage);

		// Select hands over to the OPFS file picker, which returns via the URL
		await waitFor(() => {
			expect(page.getByRole('button', { name: 'Select' })).toBeTruthy();
		});
		await fireEvent.click(page.getByRole('button', { name: 'Select' }));
		expect(navigationMock.goto).toHaveBeenCalledWith(expect.stringContaining('/opfs/file-picker?'));
		const pickerUrl = vi.mocked(navigationMock.goto).mock.calls.at(-1)![0] as string;
		expect(pickerUrl).toContain(`returnSetting=${SettingKeys.priceTargetFile}`);
		expect(pickerUrl).toContain(`returnTo=${encodeURIComponent('/prices/download')}`);
		page.unmount();

		// on the picker, type a new file path and confirm with the FAB
		setRoute(pickerUrl, {}, '/opfs/file-picker');
		const picker = render(FilePickerPage);
		await fireEvent.input(picker.container.querySelector('#new-file-path')!, {
			target: { value: 'prices/e2e-test.bean' }
		});
		await fireEvent.click(picker.container.querySelector('button.btn-circle.btn-xl')!);
		const backUrl = vi.mocked(navigationMock.goto).mock.calls.at(-1)![0] as string;
		expect(backUrl).toContain('/prices/download?');
		expect(backUrl).toContain(`settingKey=${encodeURIComponent(SettingKeys.priceTargetFile)}`);
		expect(backUrl).toContain(`settingValue=${encodeURIComponent('prices/e2e-test.bean')}`);
		picker.unmount();

		// back on the download page, the picker's return in the URL is applied
		setRoute(backUrl, {}, '/prices/download');
		const back = render(DownloadPage);
		await waitFor(() => {
			const dest = back.container.querySelector('p.truncate');
			expect(dest?.textContent).toContain('prices/e2e-test.bean');
		});
		// the picker return is persisted asynchronously — wait for the write
		await waitFor(async () => {
			expect(await settings.get(SettingKeys.priceTargetFile)).toBe('prices/e2e-test.bean');
		});

		// append mode is chosen on the page…
		const append = () =>
			back.container.querySelector('input[aria-label="Append history"]') as HTMLInputElement;
		await fireEvent.change(append(), { target: { checked: true } });
		await waitFor(() => {
			expect(append().checked).toBe(true);
		});
		await waitFor(async () => {
			expect(await settings.get(SettingKeys.priceWriteMode)).toBe('append');
		});
		back.unmount();

		// …and both are remembered after a remount
		setRoute('/prices/download', {}, '/prices/download');
		const reloaded = render(DownloadPage);
		await waitFor(() => {
			expect(reloaded.container.querySelector('p.truncate')?.textContent).toContain(
				'prices/e2e-test.bean'
			);
			expect(
				(reloaded.container.querySelector('input[aria-label="Append history"]') as HTMLInputElement)
					.checked
			).toBe(true);
		});
	});

	it('proxy URL and key are set in Settings and remembered', async () => {
		setRoute('/settings', {}, '/settings');
		const page = render(SettingsPage);

		// the form stays disabled until the initial load has populated the fields
		const urlInput = page.container.querySelector('#proxy-url') as HTMLInputElement;
		await waitFor(() => {
			expect(urlInput.disabled).toBe(false);
		});
		await fireEvent.input(urlInput, {
			target: { value: 'https://proxy.example.com/api/proxy' }
		});
		await fireEvent.input(page.container.querySelector('#proxy-api-key')!, {
			target: { value: 'e2e-proxy-key' }
		});
		await fireEvent.click(page.container.querySelector('button.btn-circle.btn-xl')!);
		// saving leaves the settings page for home
		await waitFor(() => {
			expect(navigationMock.goto).toHaveBeenCalledWith('/', { replace: true });
		});
		page.unmount();

		// reopening shows the saved values, not empty fields
		setRoute('/settings', {}, '/settings');
		const reopened = render(SettingsPage);
		await waitFor(() => {
			expect((reopened.container.querySelector('#proxy-url') as HTMLInputElement).value).toBe(
				'https://proxy.example.com/api/proxy'
			);
			expect((reopened.container.querySelector('#proxy-api-key') as HTMLInputElement).value).toBe(
				'e2e-proxy-key'
			);
		});
	});

	it('the output file preview copies the file content to the clipboard', async () => {
		// a destination with prices already in it, as after an earlier download
		const content = '2026-01-05 price EUR 1.61 AUD\n2026-01-05 price EUR 1.04 USD\n';
		await saveFile('prices/preview.bean', content);
		await settings.set(SettingKeys.priceTargetFile, 'prices/preview.bean');
		vi.mocked(navigator.clipboard.writeText).mockClear();
		vi.mocked(Notifier.success).mockClear();

		const page = render(DownloadPage);

		const preview = await waitFor(() => {
			const button = page.getByRole('button', {
				name: /Preview output file/
			}) as HTMLButtonElement;
			expect(button).toBeTruthy();
			return button;
		});
		await fireEvent.click(preview);

		// jsdom's default stylesheet hides a <dialog> without `open`, so the
		// modal's buttons only resolve with `hidden: true`
		await fireEvent.click(await page.findByRole('button', { name: /Copy/, hidden: true }));

		expect(navigator.clipboard.writeText).toHaveBeenCalledWith(content);
		expect(Notifier.success).toHaveBeenCalled();
	});
});
