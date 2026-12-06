import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';

const goto = vi.hoisted(() => vi.fn());
vi.mock('$app/navigation', () => ({ goto }));
const run = vi.hoisted(() => ({
	downloadAndReview: vi.fn(),
	listSavedReports: vi.fn(async () => []),
	reviewSavedReport: vi.fn()
}));
vi.mock('#lib/downloaders/ibkr/run', () => run);

import IbkrDownload from '../../src/lib/downloaders/ibkr/IbkrDownload.svelte';
import { DownloadError } from '../../src/lib/downloaders/types';
import { loadFlexCredentials } from '../../src/lib/downloaders/ibkr/credentials';

afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

async function fillAndStart() {
	await fireEvent.click(screen.getByText('Download'));
	const tokenInput = document.querySelector('input[type=password]') as HTMLInputElement;
	await fireEvent.input(tokenInput, { target: { value: 'TOKEN-12345' } });
	const queryInput = document.querySelector('input[inputmode=numeric]') as HTMLInputElement;
	await fireEvent.input(queryInput, { target: { value: '42' } });
	await fireEvent.click(screen.getByText('Download and review'));
}

describe('IbkrDownload', () => {
	it('saves the credentials, downloads and goes to the review', async () => {
		run.downloadAndReview.mockResolvedValue({});
		render(IbkrDownload);
		await fillAndStart();
		await waitFor(() => expect(goto).toHaveBeenCalledWith('/importers/review'));
		expect(run.downloadAndReview.mock.calls[0][0]).toEqual({ token: 'TOKEN-12345', queryId: '42' });
		expect(await loadFlexCredentials()).toEqual({ token: 'TOKEN-12345', queryId: '42' });
	});

	it('shows the error from IBKR and stays on the page', async () => {
		run.downloadAndReview.mockRejectedValue(new DownloadError('Token is invalid. (code 1015)'));
		render(IbkrDownload);
		await fillAndStart();
		await screen.findByText(/Token is invalid/);
		expect(goto).not.toHaveBeenCalled();
	});

	it('does not send a request without credentials', async () => {
		render(IbkrDownload);
		await fireEvent.click(screen.getByText('Download'));
		expect((screen.getByText('Download and review') as HTMLButtonElement).disabled).toBe(true);
		expect(run.downloadAndReview).not.toHaveBeenCalled();
	});
});
