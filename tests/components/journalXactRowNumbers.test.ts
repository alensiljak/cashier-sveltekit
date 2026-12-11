/*
	JournalXactRow amounts: shown as stored by default (journal etc. unchanged); with
	formatNumbers (Transaction Search) in the app number format, with thousand separators.
*/
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import JournalXactRow from '#lib/components/JournalXactRow.svelte';
import { makeXact } from '../helpers/factories';

afterEach(cleanup);

const xact = () =>
	makeXact({
		date: '2026-10-09',
		payee: 'Australian Tax Office',
		postings: [
			{ account: 'Expenses:Tax:Income', amount: 1773, currency: 'AUD' },
			{ account: 'Assets:Investments:SunCorp:EOptions', amount: -1234567.5, currency: 'AUD' }
		]
	});

const amounts = () =>
	Array.from(document.querySelectorAll('data.text-success, data.text-error, data[class*="text-"]'))
		.map((d) => d.textContent?.replace(/\s+/g, ' ').trim())
		.filter((t) => t?.endsWith('AUD'));

describe('JournalXactRow amounts', () => {
	it('shows amounts as stored by default', () => {
		render(JournalXactRow, { xact: xact() });
		expect(amounts()).toEqual(['1773 AUD', '-1234567.5 AUD']);
	});

	it('formats numbers with thousand separators and two decimals when asked', () => {
		render(JournalXactRow, { xact: xact(), formatNumbers: true });
		expect(amounts()).toEqual(['1,773.00 AUD', '-1,234,567.50 AUD']);
	});
});
