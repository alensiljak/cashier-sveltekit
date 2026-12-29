/*
	JournalXactRowAdaptive: clean single-currency one-to-one rows keep the header flow
	amount with account-only lines; multi-currency or annotated rows render split-style
	(no header, every line shows its signed amount with any cost/price annotation inline
	in gray); split and mirror rows list every posting's amount.
*/
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import JournalXactRowAdaptive from '#lib/components/JournalXactRowAdaptive.svelte';
import { makeXact } from '../helpers/factories';

afterEach(cleanup);

// The header flow amount is the only <data> carrying ml-auto; line amounts sit inside
// a wrapper div and annotations carry font-mono.
function headerFlow(): { text: string; className: string } | null {
	const el = document.querySelector('data.ml-auto');
	return el ? { text: el.textContent!.replace(/\s+/g, ' ').trim(), className: el.className } : null;
}

function lines(): { account: string; annotations: string[]; amount: string | null }[] {
	return Array.from(document.querySelectorAll('div.flex.items-baseline.gap-4.opacity-85')).map(
		(line) => ({
			account: line.querySelector('span')?.textContent?.trim() ?? '',
			annotations: Array.from(line.querySelectorAll('data.font-mono')).map((d) =>
				d.textContent!.trim()
			),
			amount:
				line.querySelector('data:not(.font-mono)')?.textContent?.replace(/\s+/g, ' ').trim() ?? null
		})
	);
}

describe('JournalXactRowAdaptive', () => {
	it('clean single-currency one-to-one: header flow amount, account-only lines', () => {
		render(JournalXactRowAdaptive, {
			xact: makeXact({
				date: '2026-12-29',
				payee: 'Spar',
				postings: [
					{ account: 'Assets:Bank:Checking', amount: -4.5, currency: 'USD' },
					{ account: 'Expenses:Groceries:Milk', amount: 4.5, currency: 'USD' }
				]
			})
		});

		const flow = headerFlow();
		expect(flow?.text).toBe('-4.50 USD');
		expect(flow?.className).toContain('text-red-400');
		expect(lines()).toEqual([
			{ account: 'Groceries:Milk', annotations: [], amount: null },
			{ account: 'Bank:Checking', annotations: [], amount: null }
		]);
	});

	it('multi-currency one-to-one: no header, both lines with amounts, price inline', () => {
		render(JournalXactRowAdaptive, {
			xact: makeXact({
				date: '2026-12-29',
				payee: 'Card payment',
				postings: [
					{
						account: 'Liabilities:Card',
						amount: -100,
						currency: 'USD',
						priceAmount: 92.55,
						priceCurrency: 'EUR',
						totalPrice: true
					},
					{ account: 'Expenses:Travel', amount: 92.55, currency: 'EUR' }
				]
			})
		});

		expect(headerFlow()).toBeNull();
		expect(lines()).toEqual([
			{ account: 'Travel', annotations: [], amount: '92.55 EUR' },
			{ account: 'Card', annotations: ['@@ 92.55 EUR'], amount: '-100.00 USD' }
		]);
	});

	it('single-currency annotated one-to-one: no header, gray cost on both lines', () => {
		render(JournalXactRowAdaptive, {
			xact: makeXact({
				date: '2026-12-29',
				payee: 'Broker transfer',
				postings: [
					{
						account: 'Assets:Investments:BrokerA:VTI',
						amount: -10,
						currency: 'VTI',
						costAmount: 170,
						costCurrency: 'EUR'
					},
					{
						account: 'Assets:Investments:BrokerB:VTI',
						amount: 10,
						currency: 'VTI',
						costAmount: 170,
						costCurrency: 'EUR'
					}
				]
			})
		});

		expect(headerFlow()).toBeNull();
		expect(lines()).toEqual([
			{
				account: 'Investments:BrokerB:VTI',
				annotations: ['{170 EUR}'],
				amount: '10.00 VTI'
			},
			{
				account: 'Investments:BrokerA:VTI',
				annotations: ['{170 EUR}'],
				amount: '-10.00 VTI'
			}
		]);
	});

	it('costed buy: no header, amount and cost exactly as the formatters render them', () => {
		render(JournalXactRowAdaptive, {
			xact: makeXact({
				date: '2026-12-29',
				payee: 'Brokerage',
				postings: [
					{
						account: 'Assets:Investments:BND',
						amount: 4,
						currency: 'BND',
						costAmount: 71.45,
						costCurrency: 'EUR'
					},
					{ account: 'Assets:Bank:Cash', amount: -285.8, currency: 'EUR' }
				]
			})
		});

		expect(headerFlow()).toBeNull();
		expect(lines()).toEqual([
			{ account: 'Investments:BND', annotations: ['{71.45 EUR}'], amount: '4.00 BND' },
			{ account: 'Bank:Cash', annotations: [], amount: '-285.80 EUR' }
		]);
	});

	it('multi-currency split with a @@-priced source: annotation inline, no header total', () => {
		render(JournalXactRowAdaptive, {
			xact: makeXact({
				date: '2026-12-29',
				payee: 'Trade Republic',
				postings: [
					{ account: 'Assets:Savings:Trade-Republic', amount: 1.83, currency: 'EUR' },
					{ account: 'Expenses:Tax:Withholding:EUR', amount: 0.69, currency: 'EUR' },
					{
						account: 'Income:Distributions:Trade-Republic:VGEM-DE',
						amount: -2.69,
						currency: 'USD',
						priceAmount: 2.52,
						priceCurrency: 'EUR',
						totalPrice: true
					}
				]
			})
		});

		expect(headerFlow()).toBeNull();
		expect(lines()).toEqual([
			{ account: 'Savings:Trade-Republic', annotations: [], amount: '1.83 EUR' },
			{ account: 'Tax:Withholding:EUR', annotations: [], amount: '0.69 EUR' },
			{
				account: 'Distributions:Trade-Republic:VGEM-DE',
				annotations: ['@@ 2.52 EUR'],
				amount: '-2.69 USD'
			}
		]);
	});

	it('mirrored many-to-one with mixed currencies: destination first, sources after', () => {
		render(JournalXactRowAdaptive, {
			xact: makeXact({
				date: '2026-12-29',
				payee: 'Cash Consolidation',
				postings: [
					{ account: 'Assets:Cash:Wallet', amount: -50, currency: 'EUR' },
					{ account: 'Assets:Bank:Checking', amount: -20, currency: 'USD' },
					{ account: 'Assets:Bank:Savings', amount: 70, currency: 'EUR' }
				]
			})
		});

		expect(headerFlow()).toBeNull();
		expect(lines()).toEqual([
			{ account: 'Bank:Savings', annotations: [], amount: '70.00 EUR' },
			{ account: 'Cash:Wallet', annotations: [], amount: '-50.00 EUR' },
			{ account: 'Bank:Checking', annotations: [], amount: '-20.00 USD' }
		]);
	});
});
