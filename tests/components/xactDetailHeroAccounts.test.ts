/*
	XactDetailHero (Transaction Actions) postings follow the Account Groups
	convention via the shared AccountNameLines control: parent account small and
	muted above, main account (last segments) larger on the same line as the
	amount, which is anchored to the bottom of the row (items-end).
*/
import { cleanup, fireEvent, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import XactDetailHero from '#lib/components/XactDetailHero.svelte';
import AccountRow from '#lib/components/AccountRow.svelte';
import { makeAccount, makeXact } from '../helpers/factories';

afterEach(cleanup);

const xact = () =>
	makeXact({
		date: '2026-10-09',
		payee: 'Corner Cafe',
		postings: [
			{ account: 'Expenses:Tax:Income', amount: 1773, currency: 'AUD' },
			{ account: 'Assets:Investments:SunCorp:EOptions', amount: -1234567.5, currency: 'AUD' },
			{ account: 'Assets:Bank', amount: -538.5, currency: 'AUD' },
			{ account: 'Equity', amount: 0, currency: 'AUD' }
		]
	});

const smalls = (container: HTMLElement) =>
	Array.from(container.querySelectorAll('small')).map((s) => s.textContent?.trim());

const leaves = (container: HTMLElement) =>
	Array.from(container.querySelectorAll('span.truncate')).map((s) => s.textContent?.trim());

const amounts = (container: HTMLElement) =>
	Array.from(container.querySelectorAll('data.text-base')).map((d) =>
		d.textContent?.replace(/\s+/g, ' ').trim()
	);

describe('XactDetailHero posting account display', () => {
	it('shows the parent account small above the main account', () => {
		const { container } = render(XactDetailHero, { xact: xact() });
		expect(smalls(container)).toEqual(['Expenses:Tax', 'Assets:Investments', 'Assets']);
		expect(leaves(container)).toEqual(['Income', 'SunCorp:EOptions', 'Bank', 'Equity']);
	});

	it('keeps the last two segments large for deep accounts', () => {
		const { container } = render(XactDetailHero, {
			xact: makeXact({ date: '2026-10-09', postings: ['Assets:Investments:SunCorp:EOptions'] })
		});
		expect(smalls(container)).toEqual(['Assets:Investments']);
		expect(leaves(container)).toEqual(['SunCorp:EOptions']);
	});

	it('shows no parent line for single-segment accounts', () => {
		const { container } = render(XactDetailHero, {
			xact: makeXact({ date: '2026-10-09', postings: ['Equity'] })
		});
		expect(smalls(container)).toEqual([]);
		expect(leaves(container)).toEqual(['Equity']);
		// no indent without a parent line
		expect(container.querySelector('span.truncate')?.className).not.toContain('ml-2');
	});

	it('places the amount on the same row, anchored to the bottom (items-end)', () => {
		const { container } = render(XactDetailHero, { xact: xact() });
		const rows = Array.from(container.querySelectorAll('button.items-end'));
		expect(rows).toHaveLength(4);
		// each row contains both the main account and its amount
		expect(rows[0].textContent).toContain('Income');
		expect(rows[0].textContent).toContain('1773 AUD');
		expect(amounts(container)).toEqual(['1773 AUD', '-1234567.5 AUD', '-538.5 AUD', '0 AUD']);
	});

	it('makes the whole posting row tappable for account filtering', async () => {
		const onAccountClick = vi.fn();
		const { container } = render(XactDetailHero, { xact: xact(), onAccountClick });
		const row = container.querySelector('button.items-end')!;
		await fireEvent.click(row);
		expect(onAccountClick).toHaveBeenCalledWith(
			expect.objectContaining({ account: 'Expenses:Tax:Income' })
		);
	});
});

describe('AccountRow via the shared AccountNameLines control', () => {
	it('renders the same parent-above / main-account-below split as before', () => {
		const { container } = render(AccountRow, {
			account: makeAccount('Assets:Bank:Checking', { quantity: 100, currency: 'AUD' }),
			balancesLoaded: true,
			maxBalance: 200
		});
		expect(smalls(container)).toEqual(['Assets:Bank']);
		expect(leaves(container)).toEqual(['Checking']);
		expect(container.querySelector('span.truncate')?.className).toContain('ml-2');
	});

	it('hides the parent line in compact mode', () => {
		const { container } = render(AccountRow, {
			account: makeAccount('Assets:Bank:Checking', { quantity: 100, currency: 'AUD' }),
			balancesLoaded: true,
			maxBalance: 200,
			compact: true
		});
		expect(smalls(container)).toEqual([]);
		expect(leaves(container)).toEqual(['Checking']);
		expect(container.querySelector('span.truncate')?.className).not.toContain('ml-2');
	});
});
