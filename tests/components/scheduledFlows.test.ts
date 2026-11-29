/*
    user-flows "scheduled transactions" (e2e: tests/e2e/user-flows.spec.ts), as
    Vitest page-flow tests over the real CRDT stores: the /scheduled-xacts list,
    /scx-actions Enter/Delete, the /tx edit of an entered transaction, and
    scheduling a journal transaction from /xact-actions via /scx-editor.
*/
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('$app/paths', async () => (await import('../helpers/renderRoute')).pathsModule());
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
// Real WASM for the xact store's parse; skip only the debounced live validation.
vi.mock('#lib/services/rustledger', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/services/rustledger')>();
	return { ...actual, validateSource: vi.fn(() => ({ errors: [] })) };
});

import ScheduledXactsPage from '../../src/routes/scheduled-xacts/+page.svelte';
import ScxActionsPage from '../../src/routes/scx-actions/[id]/+page.svelte';
import ScxEditorPage from '../../src/routes/scx-editor/[[id]]/+page.svelte';
import XactActionsPage from '../../src/routes/xact-actions/+page.svelte';
import TxPage from '../../src/routes/tx/+page.svelte';
import { ScheduledXact, xact, xactId } from '#lib/data/mainStore';
import appService from '#lib/services/appService';
import { listScxWithRepayments } from '#lib/services/repaymentService';
import { listScx as listScxPlain } from '#lib/services/scxService';
import type { CrdtXactStore } from '#lib/storage/crdtXactStore';
import type { ScxId } from '#lib/data/model';
import { seedDemoData } from '../helpers/seedDemo';
import {
	ledgerReloadMock,
	navigationMock,
	resetAppMocks,
	resetLedgerWorkerMock,
	setRoute,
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

/** The OK button of the scx-actions confirm dialog with the given modal-toggle id. */
function dialogOk(container: HTMLElement, modalId: string): HTMLElement {
	return container.querySelector(`#${modalId} + dialog button.btn-primary`) as HTMLElement;
}

const scxIdOf = async (payee: string): Promise<ScxId> =>
	(await listScxPlain()).find((s) => s.transaction?.payee === payee)!.id!;

/** Renders /scx-actions/[id] the way /scheduled-xacts' row click leaves it. */
async function openScxActions(payee: string) {
	const id = await scxIdOf(payee);
	await appService.loadScheduledXact(id);
	setRoute(`/scx-actions/${id}`, { id }, '/scx-actions/[id]');
	return render(ScxActionsPage);
}

describe('scheduled transactions flows', () => {
	it('lists the demo schedules and opens their actions', async () => {
		const data = { sorted: await listScxWithRepayments() };
		const list = render(ScheduledXactsPage, { props: { data } });

		for (const payee of ['Landlord', 'Fitness Club', 'Savings Deposit']) {
			await waitFor(() => {
				expect(list.getByText(payee, { exact: false })).toBeTruthy();
			});
		}

		// clicking a row loads it into the stores and navigates to its actions page
		const id = await scxIdOf('Landlord');
		await fireEvent.click(list.getByText('Landlord', { exact: false }));
		await waitFor(() => {
			expect(navigationMock.goto).toHaveBeenCalledWith(`/scx-actions/${id}`);
		});
		expect(get(ScheduledXact)?.transaction?.payee).toBe('Landlord');
		list.unmount();

		setRoute(`/scx-actions/${id}`, { id }, '/scx-actions/[id]');
		const actions = render(ScxActionsPage);
		await waitFor(() => {
			expect(actions.container.textContent).toContain('Repeats every 1 months');
		});
		for (const action of ['Enter', 'Skip', 'Edit', 'Delete']) {
			expect(actions.getByRole('button', { name: action })).toBeTruthy();
		}
	});

	it('entering a scheduled transaction saves it to the journal and moves the schedule on', async () => {
		const before = (await listScxPlain()).find(
			(s) => s.transaction?.payee === 'Landlord'
		)!.nextDate;

		const actions = await openScxActions('Landlord');
		await fireEvent.click(actions.getByRole('button', { name: 'Enter' }));
		await fireEvent.click(dialogOk(actions.container, 'enter-confirmation-modal'));

		// ends on the /tx edit form for the just-created journal transaction
		await waitFor(() => {
			expect(navigationMock.goto).toHaveBeenCalledWith('/tx', { replace: true });
		});

		// the transaction is already in the journal (cancelling the edit keeps it)
		const journal = await store.list();
		const landlords = journal.filter((s) => s.xact.payee === 'Landlord');
		expect(landlords).toHaveLength(1);
		expect(landlords[0].xact.postings.map((p) => p.account)).toEqual([
			'Expenses:Rent',
			'Assets:Bank:Checking'
		]);
		// and the stores point at it, so saving on /tx updates instead of appending
		expect(get(xactId)).toBe(landlords[0].id);

		// ISO dates sort as text: the next due date is later than before
		const after = (await listScxPlain()).find((s) => s.transaction?.payee === 'Landlord')!.nextDate;
		expect(after > before).toBe(true);
	});

	it('editing the entered transaction updates it instead of adding another', async () => {
		const actions = await openScxActions('Landlord');
		await fireEvent.click(actions.getByRole('button', { name: 'Enter' }));
		await fireEvent.click(dialogOk(actions.container, 'enter-confirmation-modal'));
		await waitFor(() => {
			expect(navigationMock.goto).toHaveBeenCalledWith('/tx', { replace: true });
		});
		actions.unmount();

		const editor = render(TxPage);
		await fireEvent.input(editor.getByTitle('Note', { exact: true }), {
			target: { value: 'October rent' }
		});
		// the Enter above already fired a reload; clear so the wait sees this save
		ledgerReloadMock.reloadLedgerFromOpfs.mockClear();
		await fireEvent.click(editor.container.querySelector('button.btn-circle.btn-xl')!);
		await waitFor(() => {
			expect(ledgerReloadMock.reloadLedgerFromOpfs).toHaveBeenCalled();
		});
		editor.unmount();

		const landlords = (await store.list()).filter((s) => s.xact.payee === 'Landlord');
		expect(landlords).toHaveLength(1);
		expect(landlords[0].xact.note).toBe('October rent');
	});

	it('deleting a scheduled transaction removes it from the list', async () => {
		const actions = await openScxActions('Fitness Club');
		await fireEvent.click(actions.getByRole('button', { name: 'Delete' }));
		await fireEvent.click(dialogOk(actions.container, 'delete-scx-confirmation-modal'));

		// deletion is async and ends with history.back(); wait for that signal
		await waitFor(() => {
			expect(backSpy).toHaveBeenCalled();
		});
		const payees = (await listScxPlain()).map((s) => s.transaction?.payee);
		expect(payees).toContain('Landlord');
		expect(payees).not.toContain('Fitness Club');
	});

	it('a journal transaction can be scheduled to repeat', async () => {
		// open Supermarket's action page and click Schedule
		const entry = (await store.list()).find((s) => s.xact.payee === 'Supermarket')!;
		xact.set(entry.xact);
		xactId.set(entry.id);
		const actions = render(XactActionsPage);
		await fireEvent.click(actions.getByRole('button', { name: 'Schedule' }));
		expect(navigationMock.goto).toHaveBeenCalledWith('/scx-editor');
		expect(get(ScheduledXact)).toBeTruthy();
		expect(get(xact).id).toBeUndefined();
		actions.unmount();

		// on /scx-editor, set Repeats: Every 1 months and save via the FAB
		setRoute('/scx-editor/null', { id: 'null' }, '/scx-editor/[[id]]');
		const editor = render(ScxEditorPage);
		await waitFor(() => {
			expect(editor.container.querySelectorAll('input[type=radio]').length).toBeGreaterThanOrEqual(
				4
			);
		});
		const radios = editor.container.querySelectorAll('input[type=radio]');
		await fireEvent.click(radios[1]); // Repeats: Every ...
		const numberInputs = editor.container.querySelectorAll('main input[type=number]');
		await fireEvent.input(numberInputs[numberInputs.length - 1], { target: { value: '1' } });
		await fireEvent.change(editor.container.querySelector('main select')!, {
			target: { value: 'months' }
		});
		await fireEvent.click(editor.container.querySelector('button.btn-circle.btn-xl')!);

		// saving is async and ends with history.back(); wait for that signal
		await waitFor(() => {
			expect(backSpy).toHaveBeenCalled();
		});
		const payees = (await listScxPlain()).map((s) => s.transaction?.payee);
		expect(payees).toContain('Supermarket');
		expect(payees).toContain('Landlord');
		const scx = (await listScxPlain()).find((s) => s.transaction?.payee === 'Supermarket')!;
		expect(scx.count).toBe(1);
		expect(scx.period).toBe('months');
		expect(scx.nextDate).toBe(entry.xact.date);
	});
});
