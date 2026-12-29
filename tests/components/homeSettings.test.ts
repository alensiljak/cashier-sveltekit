/*
	Home Settings — Assets card: the card is listed with a visibility checkbox like the
	other home cards, and it is hidden by default — the default visible-cards list in
	appService.getVisibleCards does not include it, so a fresh install shows the card
	only after the user enables it here (same precedent as NetWorthCard).
*/
import { cleanup, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/state', async () => (await import('../helpers/renderRoute')).appStateModule());
vi.mock('$app/navigation', async () => (await import('../helpers/renderRoute')).navigationModule());
vi.mock('$app/paths', async () => (await import('../helpers/renderRoute')).pathsModule());
// Keep the worker-backed reload out of the import graph; getVisibleCards never reloads.
vi.mock('#lib/services/ledgerReload', () => ({ reloadLedgerFromOpfs: vi.fn() }));
// Fresh install: no stored settings on this device, so every read comes back empty.
// The mocks keep the class prototypes so any other method still resolves.
vi.mock('#lib/settings', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/settings')>();
	const emptyGet = vi.fn(async () => null);
	const withOwnProps = (instance: object, props: Record<string, unknown>) =>
		Object.assign(Object.create(Object.getPrototypeOf(instance)), props);
	return {
		...actual,
		settings: withOwnProps(actual.settings, { get: emptyGet }),
		deviceSettings: withOwnProps(actual.deviceSettings, {
			get: emptyGet,
			set: vi.fn(async () => {})
		})
	};
});

import { HomeCardNames } from '#lib/enums';
import appService from '#lib/services/appService';
import HomeSettingsPage from '../../src/routes/home-settings/+page.svelte';
import { resetAppMocks, stubBrowserGaps } from '../helpers/renderRoute';

beforeEach(() => {
	stubBrowserGaps();
	resetAppMocks();
});

afterEach(cleanup);

describe('Home Settings — Assets card', () => {
	it('is hidden by default: the default visible-cards list excludes it', async () => {
		const visible = await appService.getVisibleCards();
		expect(visible).not.toContain(HomeCardNames.ASSETS);
		expect(visible).toContain(HomeCardNames.JOURNAL);
		expect(visible).toContain(HomeCardNames.EXPENSES);
	});

	it('is listed with an unchecked visibility checkbox', async () => {
		render(HomeSettingsPage);
		await waitFor(() => expect(screen.getByText('Assets')).toBeTruthy());

		const assetsCheckbox = screen.getByLabelText('Show Assets') as HTMLInputElement;
		expect(assetsCheckbox.checked).toBe(false);
		// A default-visible card for contrast.
		const journalCheckbox = screen.getByLabelText('Show Journal') as HTMLInputElement;
		expect(journalCheckbox.checked).toBe(true);
	});
});
