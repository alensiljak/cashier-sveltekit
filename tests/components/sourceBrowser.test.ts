/*
    The browser's guards: the security warning of a source whose origin is not verified, and what
    "select all" takes. The operations themselves are tested in tests/unit/restore.test.ts.
*/
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourceInfo } from '#lib/services/sourceInfo';

const mocks = vi.hoisted(() => ({
	sourceChanges: vi.fn(),
	applyPartialRestore: vi.fn(),
	applyInitializeAll: vi.fn(),
	deviceHasNoData: vi.fn(),
	hasHistory: vi.fn()
}));
vi.mock('#lib/services/restore', () => ({
	sourceChanges: mocks.sourceChanges,
	applyPartialRestore: mocks.applyPartialRestore,
	applyFullRestore: vi.fn(),
	applyInitialize: vi.fn(),
	applyInitializeAll: mocks.applyInitializeAll,
	applyDeviceRestore: vi.fn(),
	deviceHasNoData: mocks.deviceHasNoData,
	previewRestoredPeers: async () => 0
}));
vi.mock('#lib/services/restoredDevice', () => ({ getRestoredDevice: async () => null }));
vi.mock('#lib/services/scxService', () => ({ getReadyScxStore: async () => mocks }));
vi.mock('#lib/storage/xactStoreRegistry', () => ({ getXactStore: async () => mocks }));
vi.mock('#lib/storage/settingsStoreRegistry', () => ({ getSettingsStore: async () => mocks }));
vi.mock('#lib/components/DestroyStoreDialog.svelte', () => ({ default: () => {} }));
vi.mock('#lib/utils/notifier', () => ({
	default: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));

import SourceBrowser from '#lib/components/SourceBrowser.svelte';

const source = (over: Partial<SourceInfo> = {}): SourceInfo => ({
	kind: 'file',
	label: 'a file',
	states: { workingSet: new Uint8Array() },
	...over
});

const show = (info: SourceInfo) => render(SourceBrowser, { source: info, onclose: vi.fn() });
const button = (view: ReturnType<typeof show>, name: string | RegExp) =>
	view.getByRole('button', { name }) as HTMLButtonElement;

beforeEach(() => {
	mocks.deviceHasNoData.mockReset().mockResolvedValue(false);
	mocks.applyInitializeAll
		.mockReset()
		.mockResolvedValue({ restored: ['workingSet'], secrets: 'none', missing: [], stores: {} });
	mocks.hasHistory.mockReset().mockResolvedValue(true);
	mocks.applyPartialRestore.mockReset().mockResolvedValue({ added: 1, changed: 1, deleted: 0 });
	mocks.sourceChanges.mockReset().mockResolvedValue([
		{ id: 'new', action: 'add', after: {} },
		{ id: 'edited', action: 'update', before: {}, after: {} },
		{ id: 'only-here', action: 'delete', before: {} }
	]);
});

afterEach(cleanup);

describe('the source browser', () => {
	it('writes nothing from an unsigned source before its warning is accepted', async () => {
		const view = show(source({ origin: { kind: 'unsigned' } }));
		await waitFor(() => view.getByText('only-here'));
		await fireEvent.click(view.getByLabelText('Select all added and changed'));

		expect(view.container.textContent).toContain('Security warning.');
		expect(button(view, 'Bring back selected').disabled).toBe(true);
		expect(button(view, /Destroy and load/).disabled).toBe(true);

		await fireEvent.click(view.getByLabelText(/Restore it anyway/));

		expect(button(view, 'Bring back selected').disabled).toBe(false);
		expect(button(view, /Destroy and load/).disabled).toBe(false);
	});

	it('holds Initialize back the same way', async () => {
		mocks.hasHistory.mockResolvedValue(false);
		const view = show(source({ origin: { kind: 'unsigned' } }));
		await waitFor(() => view.getByText('only-here'));
		expect(button(view, 'Initialize').disabled).toBe(true);
	});

	it('selects all that is added or changed, and nothing that only this device has', async () => {
		const view = show(source());
		await waitFor(() => view.getByText('only-here'));

		await fireEvent.click(view.getByLabelText('Select all added and changed'));
		await fireEvent.click(button(view, 'Bring back selected'));

		await waitFor(() => expect(mocks.applyPartialRestore).toHaveBeenCalled());
		expect([...mocks.applyPartialRestore.mock.calls[0][2]]).toEqual(['new', 'edited']);
	});

	it('offers nothing for a section the source does not hold', async () => {
		const view = show(source({ states: {} }));
		await waitFor(() => view.getByText('This source does not hold this section.'));
		expect(
			view.queryByRole('button', { name: /Destroy and load|Initialize|Bring back/ })
		).toBeNull();
	});
});

describe('Initialize all', () => {
	const group = (view: ReturnType<typeof show>) =>
		view.queryByRole('group', { name: 'Initialize all' });

	it('is not offered on a device with data', async () => {
		const view = show(source());
		await waitFor(() => view.getByText('only-here'));
		expect(group(view)).toBeNull();
	});

	it('loads everything the source holds, all ticked at first', async () => {
		mocks.deviceHasNoData.mockResolvedValue(true);
		const view = show(source({ kind: 'remote' }));
		await waitFor(() => expect(group(view)).not.toBeNull());

		await fireEvent.click(button(view, 'Initialize all'));

		await waitFor(() => view.getByTestId('restore-report'));
		expect(mocks.applyInitializeAll.mock.calls[0][1]).toEqual(['workingSet']);
		expect(view.getByTestId('restore-report').textContent).toContain('Restored: working set.');
	});

	it('waits for the security warning to be accepted', async () => {
		mocks.deviceHasNoData.mockResolvedValue(true);
		const view = show(source({ kind: 'remote', origin: { kind: 'unsigned' } }));
		await waitFor(() => expect(group(view)).not.toBeNull());
		expect(button(view, 'Initialize all').disabled).toBe(true);

		await fireEvent.click(view.getByLabelText(/Restore it anyway/));

		expect(button(view, 'Initialize all').disabled).toBe(false);
	});
});
