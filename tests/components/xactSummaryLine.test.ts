/*
	XactSummaryLine description separator: payee, narration and the extra account are
	joined with " · " — a space on both sides of the dot, so the dot never hugs the
	preceding text ("Payee · narration", not "Payee· narration").
*/
import { cleanup, render } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import XactSummaryLine from '#lib/components/XactSummaryLine.svelte';

afterEach(cleanup);

const props = {
	date: '2026-10-09',
	amount: '10.00',
	currency: 'EUR'
};

const description = () =>
	document
		.querySelector('.min-w-0.pl-6')
		?.textContent?.replace(/\s+/g, ' ')
		.trim();

describe('XactSummaryLine description separator', () => {
	it('separates payee and narration with a spaced dot', () => {
		render(XactSummaryLine, { ...props, payee: 'Supermarket', note: 'Weekly groceries' });
		expect(description()).toContain('Supermarket · Weekly groceries');
	});

	it('separates the extra account with a spaced dot', () => {
		render(XactSummaryLine, { ...props, payee: 'Supermarket', extra: 'Assets:Cash' });
		expect(description()).toContain('Supermarket · Assets:Cash');
	});

	it('shows the narration alone when there is no payee', () => {
		render(XactSummaryLine, { ...props, note: 'Weekly groceries' });
		expect(description()).toContain('Weekly groceries');
		expect(description()).not.toContain('·');
	});
});
