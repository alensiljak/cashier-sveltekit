/*
    The check of a listed device's unmerged records (doc/backup.md#looking-at-a-listed-device):
    what it shows, and that it says when it cannot tell. The check itself is tested in
    tests/unit/removal.test.ts.
*/
import { cleanup, render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ checkRemoval: vi.fn() }));
vi.mock('#lib/services/removal', () => ({ checkRemoval: mocks.checkRemoval }));

import CheckDeviceDialog from '#lib/components/CheckDeviceDialog.svelte';

const checked = (changes: object = {}) => ({
	unmerged: { settings: 0, xacts: 0, scx: 0 },
	snapshots: 0,
	unchecked: [],
	storage: true,
	...changes
});

const open = () =>
	render(CheckDeviceDialog, {
		props: { ids: ['x'], name: 'Old phone', trusted: false, onclose: () => {} }
	});

beforeEach(() => {
	mocks.checkRemoval.mockReset();
});
afterEach(cleanup);

describe('checking a listed device', () => {
	it('shows the count for each of the three stores', async () => {
		mocks.checkRemoval.mockResolvedValue(checked({ unmerged: { settings: 1, xacts: 3, scx: 0 } }));
		open();

		const result = await screen.findByTestId('unmerged');

		expect(result.textContent).toContain('Shared settings: 1');
		expect(result.textContent).toContain('Working set: 3');
		expect(result.textContent).toContain('Scheduled transactions: 0');
		expect(screen.queryByTestId('cannot-tell')).toBeNull();
		expect(mocks.checkRemoval).toHaveBeenCalledWith(['x']);
	});

	it('says that it cannot tell, and shows no zeros, when nothing could be checked', async () => {
		mocks.checkRemoval.mockResolvedValue(
			checked({ unchecked: [{ channel: 's3', message: 'Some of its files are missing' }] })
		);
		open();

		const warning = await screen.findByTestId('cannot-tell');

		expect(warning.textContent).toContain('S3: Some of its files are missing');
		expect(screen.queryByTestId('unmerged')).toBeNull();
	});

	it('says that it cannot tell when the check fails', async () => {
		mocks.checkRemoval.mockRejectedValue(new Error('Offline'));
		open();

		expect((await screen.findByTestId('cannot-tell')).textContent).toContain('Offline');
	});
});
