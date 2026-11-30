/*
	The notification bell and its list: hidden without entries, the badge, and that an entry goes
	away once resolved. What makes the entries is tested in tests/unit/notices.test.ts.
*/
import { cleanup, fireEvent, render, waitFor } from '@testing-library/svelte';
import { get, writable } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptySavedState } from '#lib/services/notices';

const mocks = vi.hoisted(() => ({
	loadSavedState: vi.fn(),
	markSignedOutSeen: vi.fn()
}));

vi.mock('$app/navigation', () => ({ afterNavigate: vi.fn() }));
vi.mock('#lib/services/noticeSources', () => ({ loadSavedState: mocks.loadSavedState }));
vi.mock('#lib/services/ledgerWorkerClient', () => ({
	default: { loaded: writable(false), getErrors: vi.fn() }
}));
vi.mock('#lib/services/ledgerReload', () => ({ reloadLedgerFromOpfs: vi.fn() }));
vi.mock('#lib/services/missingChanges', () => ({ dismissMissingChanges: vi.fn() }));
vi.mock('#lib/services/pwaUpdate', () => ({ needRefresh: writable(false), updateApp: vi.fn() }));
vi.mock('#lib/services/signOut', () => ({
	markSignedOutSeen: mocks.markSignedOutSeen,
	onSignedOut: () => () => {}
}));
vi.mock('#lib/services/syncOptions.svelte', () => ({
	syncOptions: { loaded: true, load: vi.fn() }
}));
vi.mock('#lib/services/uploadQueue', () => {
	const empty = { waiting: [], snapshots: [], uploading: false, lastUpload: null };
	return {
		UPLOAD_CHANNELS: ['webdav', 's3'],
		uploadQueue: writable({ s3: empty, webdav: empty }),
		waitingCount: () => 0,
		waitingText: () => '',
		flush: vi.fn(),
		refreshAllWaiting: vi.fn()
	};
});
vi.mock('#lib/sync/hub', () => ({
	syncHub: { enabled: [], loaded: false, load: vi.fn() }
}));
vi.mock('#lib/sync/peerConnection.svelte', () => ({
	peerConnection: { presence: { introductions: [] } }
}));
vi.mock('#lib/sync/revocations', () => ({ onRevocationsApplied: () => () => {} }));
vi.mock('#lib/utils/notifier', () => ({
	default: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }
}));

import NotificationBell from '#lib/components/NotificationBell.svelte';
import NotificationCenter from '#lib/components/NotificationCenter.svelte';
import { noticesOpen, noticeSummary } from '#lib/services/noticeStore';

const signedOut = { byName: 'Laptop', byFingerprint: '', seen: false };

beforeEach(() => {
	noticesOpen.set(false);
	mocks.loadSavedState.mockReset().mockResolvedValue(emptySavedState());
	mocks.markSignedOutSeen.mockReset();
});

afterEach(cleanup);

describe('notifications', () => {
	it('hides the bell when there is nothing to show', async () => {
		render(NotificationCenter);
		const bell = render(NotificationBell);

		await waitFor(() => expect(mocks.loadSavedState).toHaveBeenCalled());
		expect(bell.queryByRole('button')).toBeNull();
	});

	it('opens the list, and drops an entry and the bell once it is dismissed', async () => {
		mocks.loadSavedState.mockResolvedValue({ ...emptySavedState(), signedOut });
		mocks.markSignedOutSeen.mockImplementation(async () => {
			mocks.loadSavedState.mockResolvedValue(emptySavedState());
		});
		const center = render(NotificationCenter);
		const bell = render(NotificationBell);

		await waitFor(() => expect(bell.getByTestId('notice-count').textContent?.trim()).toBe('1'));
		await fireEvent.click(bell.getByRole('button', { name: /Notifications/ }));
		await waitFor(() => center.getByText('This device was removed'));
		await fireEvent.click(center.getByRole('button', { name: 'Dismiss' }));

		await waitFor(() => expect(get(noticeSummary).total).toBe(0));
		expect(center.queryByText('This device was removed')).toBeNull();
		expect(get(noticesOpen)).toBe(false);
		expect(bell.queryByRole('button', { name: /Notifications/ })).toBeNull();
	});

	it('reads the saved state a limited number of times', async () => {
		render(NotificationCenter);

		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(mocks.loadSavedState.mock.calls.length).toBeLessThanOrEqual(2);
	});
});
