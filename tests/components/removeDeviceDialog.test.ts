/*
    The dialog that confirms removing a device: what it warns about, and that nothing is removed
    before the security key was given. The removal itself is tested in tests/unit/removal.test.ts.
*/
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RemovalCheck } from '#lib/services/removal';

const mocks = vi.hoisted(() => ({
	checkRemoval: vi.fn(),
	removeDevice: vi.fn(),
	verifySecurityKey: vi.fn()
}));
vi.mock('#lib/services/removal', () => ({
	checkRemoval: mocks.checkRemoval,
	removeDevice: mocks.removeDevice
}));
vi.mock('#lib/services/securityKey', () => ({
	MIN_SECURITY_KEY_LENGTH: 12,
	hasSecurityKey: async () => true,
	verifySecurityKey: mocks.verifySecurityKey,
	setSecurityKey: vi.fn()
}));
vi.mock('#lib/utils/notifier', () => ({
	default: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));

import RemoveDeviceDialog from '#lib/components/RemoveDeviceDialog.svelte';

const checked = (over: Partial<RemovalCheck> = {}): RemovalCheck => ({
	unmerged: { settings: 0, xacts: 0, scx: 0 },
	snapshots: 0,
	unchecked: [],
	storage: true,
	...over
});

const show = () => {
	const onclose = vi.fn();
	const view = render(RemoveDeviceDialog, {
		deviceId: 'x',
		ids: ['x', 'x-old'],
		name: 'Old phone',
		onclose
	});
	return { ...view, onclose };
};

beforeEach(() => {
	mocks.checkRemoval.mockReset().mockResolvedValue(checked());
	mocks.removeDevice.mockReset().mockResolvedValue([]);
	mocks.verifySecurityKey.mockReset().mockResolvedValue(true);
});

afterEach(cleanup);

describe('removing a device', () => {
	it('warns about records that are not merged, and about its snapshots', async () => {
		mocks.checkRemoval.mockResolvedValue(
			checked({ unmerged: { settings: 0, xacts: 3, scx: 0 }, snapshots: 2 })
		);

		const view = show();

		await waitFor(() => view.getByTestId('unmerged'));
		expect(view.getByTestId('unmerged').textContent).toContain('Working set: 3');
		expect(view.container.textContent).toContain('history snapshots are deleted too: 2');
		expect(view.queryByTestId('unchecked')).toBeNull();
	});

	it('says when it could not check, and still allows removing', async () => {
		mocks.checkRemoval.mockResolvedValue(
			checked({ unchecked: [{ channel: 's3', message: 'Offline' }] })
		);

		const view = show();

		await waitFor(() => view.getByTestId('unchecked'));
		expect(view.getByTestId('unchecked').textContent).toContain('S3: Offline');
		expect(view.container.textContent).not.toContain('Everything it uploaded is merged');
		expect((view.getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(
			false
		);
	});

	it('removes only after the security key was given', async () => {
		const view = show();
		await waitFor(() => view.getByText('Everything it uploaded is merged here.'));

		await fireEvent.click(view.getByRole('button', { name: 'Remove' }));
		const input = await waitFor(() => view.getByPlaceholderText('Security key'));
		expect(mocks.removeDevice).not.toHaveBeenCalled();
		await fireEvent.input(input, { target: { value: 'a long security key' } });
		await fireEvent.click(view.getByRole('button', { name: 'Continue' }));

		await waitFor(() => expect(view.onclose).toHaveBeenCalledWith(true));
		expect(mocks.removeDevice).toHaveBeenCalledWith('x', ['x', 'x-old']);
	});

	it('removes nothing when the security key is not given', async () => {
		const view = show();
		await waitFor(() => view.getByText('Everything it uploaded is merged here.'));
		await fireEvent.click(view.getByRole('button', { name: 'Remove' }));
		await waitFor(() => view.getByPlaceholderText('Security key'));

		// The second Cancel is the one of the security key.
		await fireEvent.click(view.getAllByRole('button', { name: 'Cancel' })[1]);

		expect(mocks.removeDevice).not.toHaveBeenCalled();
		expect(view.onclose).not.toHaveBeenCalled();
	});
});
