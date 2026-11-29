/*
    user-flows "device transactions" (e2e: tests/e2e/user-flows.spec.ts), as
    Vitest page-flow tests: from /xact-actions, Edit saves an in-place update
    through /tx, Delete removes the record; both verified against the real
    CrdtXactStore and by rendering the /journal page.
*/
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('#lib/services/ledgerWorkerClient', async () =>
	(await import('../helpers/renderRoute')).ledgerWorkerModule()
);
vi.mock('#lib/services/ledgerReload', async () =>
	(await import('../helpers/renderRoute')).ledgerReloadModule()
);
vi.mock('#lib/services/uploadQueue', () => ({ scheduleUpload: vi.fn() }));
vi.mock('#lib/utils/notifier', () => ({
	default: { init: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));
// Real WASM for the store's parse round-trips; skip only the debounced live validation.
vi.mock('#lib/services/rustledger', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/rustledger')>();
	return { ...actual, validateSource: vi.fn(() => ({ errors: [] })) };
});

import XactActionsPage from '../../src/routes/xact-actions/+page.svelte';
import TxPage from '../../src/routes/tx/+page.svelte';
import JournalPage from '../../src/routes/journal/+page.svelte';
import { xact, xactId } from '#lib/data/mainStore';
import type { CrdtXactStore, StoredXact } from '#lib/storage/crdtXactStore';
import { seedDemoData } from '../helpers/seedDemo';
import {
	ledgerReloadMock,
	navigationMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	stubBrowserGaps
} from '../helpers/renderRoute';

let store: CrdtXactStore;
let backSpy: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
	stubBrowserGaps();
	resetAppMocks();
	resetLedgerWorkerMock();
	({ store } = await seedDemoData());
	// seeding itself fires a reload; clear afterwards so waits see only test-time calls
	ledgerReloadMock.reloadLedgerFromOpfs.mockClear();
	backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	backSpy.mockRestore();
});

/** Seeds the action page's stores with the journal entry of `payee`. */
async function openActions(payee: string): Promise<StoredXact> {
	const entry = (await store.list()).find((s) => s.xact.payee === payee)!;
	xact.set(entry.xact);
	xactId.set(entry.id);
	return entry;
}

const journalRows = (container: HTMLElement) =>
	Array.from(container.querySelectorAll('section article'));

describe('device transactions (xact-actions flows)', () => {
	it('editing a transaction updates the journal in place, not duplicated', async () => {
		const entry = await openActions('Corner Cafe');

		const actions = render(XactActionsPage);
		await fireEvent.click(actions.getByRole('button', { name: 'Edit' }));
		expect(navigationMock.goto).toHaveBeenCalledWith('/tx');
		actions.unmount();

		// on /tx, change the note and save via the FAB
		const editor = render(TxPage);
		await fireEvent.input(editor.getByTitle('Note', { exact: true }), {
			target: { value: 'Espresso' }
		});
		await fireEvent.click(editor.container.querySelector('button.btn-circle.btn-xl')!);
		await waitFor(() => {
			expect(ledgerReloadMock.reloadLedgerFromOpfs).toHaveBeenCalled();
		});
		editor.unmount();

		// still exactly one Corner Cafe record, now with the new note; Supermarket untouched
		const list = await store.list();
		const cornerCafe = list.filter((s) => s.xact.payee === 'Corner Cafe');
		expect(cornerCafe).toHaveLength(1);
		expect(cornerCafe[0].id).toBe(entry.id);
		expect(cornerCafe[0].xact.note).toBe('Espresso');
		expect(list.filter((s) => s.xact.payee === 'Supermarket')).toHaveLength(1);

		const journal = render(JournalPage);
		await waitFor(() => {
			const row = journalRows(journal.container).find((a) =>
				a.textContent?.includes('Corner Cafe')
			);
			expect(row?.textContent).toContain('Espresso');
		});
		const row = journalRows(journal.container).find((a) => a.textContent?.includes('Corner Cafe'))!;
		expect(row.textContent).not.toContain('Coffee');
		expect(
			journalRows(journal.container).filter((a) => a.textContent?.includes('Corner Cafe'))
		).toHaveLength(1);
		expect(
			journalRows(journal.container).filter((a) => a.textContent?.includes('Supermarket'))
		).toHaveLength(1);
	});

	it('deleting a transaction removes it from the journal', async () => {
		await openActions('Corner Cafe');

		const actions = render(XactActionsPage);
		await fireEvent.click(actions.getByRole('button', { name: 'Delete' }));
		// the confirm dialog is CSS-opened (modal-toggle); jsdom keeps it display:none
		await fireEvent.click(actions.getByRole('button', { name: 'OK', hidden: true }));
		await waitFor(() => {
			expect(ledgerReloadMock.reloadLedgerFromOpfs).toHaveBeenCalled();
		});

		const list = await store.list();
		expect(list.some((s) => s.xact.payee === 'Corner Cafe')).toBe(false);
		expect(list.some((s) => s.xact.payee === 'Supermarket')).toBe(true);
		expect(get(xactId)).toBeUndefined();
		expect(backSpy).toHaveBeenCalled();
		actions.unmount();

		const journal = render(JournalPage);
		await waitFor(() => {
			expect(
				journalRows(journal.container).some((a) => a.textContent?.includes('Supermarket'))
			).toBe(true);
		});
		expect(journalRows(journal.container).some((a) => a.textContent?.includes('Corner Cafe'))).toBe(
			false
		);
	});
});
