/*
    PostingEditor component tests.

    PostingEditor has no props for its data — it reads/writes the posting at
    `$xact.postings[index]` directly via the shared `xact` store, and drives
    navigation (`goto`) for the advanced-editor button. Tests seed the store
    before each render and assert on both the DOM and the resulting store
    state.
*/
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import PostingEditor from '#lib/components/PostingEditor.svelte';
import { xact, postingEditorIndex } from '#lib/data/mainStore';
import type { Posting, Xact } from '#lib/data/model';
import { makeXact as buildXact } from '../helpers/factories';

const { gotoMock } = vi.hoisted(() => ({ gotoMock: vi.fn() }));
vi.mock('$app/navigation', () => ({ goto: gotoMock }));

const makeXact = (postings: Array<Partial<Posting>>): Xact => buildXact({ postings });

beforeEach(() => {
	gotoMock.mockClear();
	xact.set(makeXact([{ account: 'Assets:Cash', amount: 20, currency: 'EUR' }]));
});

afterEach(() => {
	cleanup();
});

describe('PostingEditor', () => {
	it('renders the posting fields from the store', () => {
		const { getByTitle } = render(PostingEditor, { props: { index: 0 } });

		expect((getByTitle('Account') as HTMLInputElement).value).toBe('Assets:Cash');
		const amount = getByTitle('Amount') as HTMLInputElement;
		expect(amount.value).toBe('20');
		// Read-only is what guarantees the system keyboard never appears.
		expect(amount.readOnly).toBe(true);
		expect((getByTitle('Currency') as HTMLInputElement).value).toBe('EUR');
	});

	it('flips the amount sign and notifies onAmountChanged', async () => {
		const onAmountChanged = vi.fn();
		const { getByTitle } = render(PostingEditor, {
			props: { index: 0, onAmountChanged }
		});

		await fireEvent.click(getByTitle('Flip amount sign'));

		expect(get(xact).postings[0].amount).toBe(-20);
		expect(onAmountChanged).toHaveBeenCalledOnce();
	});

	it('uppercases the currency as the user types', async () => {
		const { getByTitle } = render(PostingEditor, { props: { index: 0 } });

		const currencyInput = getByTitle('Currency') as HTMLInputElement;
		await fireEvent.input(currencyInput, { target: { value: 'usd' } });

		expect(get(xact).postings[0].currency).toBe('USD');
	});

	it('calls onAccountClicked when the account field is clicked', async () => {
		const onAccountClicked = vi.fn();
		const { getByTitle } = render(PostingEditor, {
			props: { index: 0, onAccountClicked }
		});

		await fireEvent.click(getByTitle('Account'));

		expect(onAccountClicked).toHaveBeenCalledOnce();
	});

	it('navigates to the advanced posting editor with the posting index', async () => {
		xact.set(
			makeXact([
				{ account: 'Assets:Cash', amount: 20, currency: 'EUR' },
				{ account: 'Expenses:Food', amount: -20, currency: 'EUR' }
			])
		);
		const { getByTitle } = render(PostingEditor, { props: { index: 1 } });

		await fireEvent.click(getByTitle('Advanced posting editor'));

		expect(gotoMock).toHaveBeenCalledWith('/postings/editor');
		expect(get(postingEditorIndex)).toBe(1);
	});

	it('colors the amount field by sign', () => {
		xact.set(
			makeXact([
				{ account: 'A', amount: -5, currency: 'EUR' },
				{ account: 'B', amount: 5, currency: 'EUR' }
			])
		);
		const negative = render(PostingEditor, { props: { index: 0 } });
		expect((negative.getByTitle('Amount') as HTMLInputElement).className).toContain(
			'bg-secondary/20'
		);
		negative.unmount();

		const positive = render(PostingEditor, { props: { index: 1 } });
		expect((positive.getByTitle('Amount') as HTMLInputElement).className).toContain(
			'bg-primary/20'
		);
	});

	it('opens the keypad when the amount field is tapped, without changing the amount', async () => {
		const utils = render(PostingEditor, { props: { index: 0 } });

		await fireEvent.click(utils.getByTitle('Amount'));

		expect(utils.getByRole('dialog', { name: 'Amount keypad' })).toBeTruthy();
		expect(get(xact).postings[0].amount).toBe(20);
	});

	it('commits the keypad entry only on confirm', async () => {
		const onAmountChanged = vi.fn();
		const utils = render(PostingEditor, { props: { index: 0, onAmountChanged } });

		await fireEvent.click(utils.getByTitle('Amount'));
		await fireEvent.click(utils.getByRole('button', { name: '4' }));
		await fireEvent.click(utils.getByRole('button', { name: '2' }));

		// typing alone must not touch the store
		expect(get(xact).postings[0].amount).toBe(20);
		expect(onAmountChanged).not.toHaveBeenCalled();

		await fireEvent.click(utils.getByRole('button', { name: 'OK' }));

		expect(get(xact).postings[0].amount).toBe(42);
		expect(onAmountChanged).toHaveBeenCalledOnce();
		expect(utils.queryByRole('dialog')).toBeNull();
	});

	it('leaves the amount unchanged when the keypad is canceled', async () => {
		const utils = render(PostingEditor, { props: { index: 0 } });

		await fireEvent.click(utils.getByTitle('Amount'));
		await fireEvent.click(utils.getByRole('button', { name: '9' }));
		await fireEvent.click(utils.getByRole('button', { name: 'Cancel' }));

		expect(get(xact).postings[0].amount).toBe(20);
		expect(utils.queryByRole('dialog')).toBeNull();
	});

	it('prefills the keypad with the current amount', async () => {
		const utils = render(PostingEditor, { props: { index: 0 } });

		await fireEvent.click(utils.getByTitle('Amount'));

		await vi.waitFor(() => {
			const display = utils.container.querySelector('[aria-live="polite"]');
			expect(display?.textContent).toBe('20');
		});
	});

	it('opens the keypad from the keyboard (Enter on the focused amount field)', async () => {
		const utils = render(PostingEditor, { props: { index: 0 } });

		await fireEvent.keyDown(utils.getByTitle('Amount'), { key: 'Enter' });

		expect(utils.getByRole('dialog', { name: 'Amount keypad' })).toBeTruthy();
		expect(get(xact).postings[0].amount).toBe(20);
	});

	it('clears the amount to blank when an empty entry is confirmed', async () => {
		const onAmountChanged = vi.fn();
		const utils = render(PostingEditor, { props: { index: 0, onAmountChanged } });

		await fireEvent.click(utils.getByTitle('Amount'));
		await fireEvent.click(utils.getByRole('button', { name: 'Clear' }));
		await fireEvent.click(utils.getByRole('button', { name: 'OK' }));

		// Blank (undefined) restores auto-balance semantics; not zero.
		expect(get(xact).postings[0].amount).toBeUndefined();
		expect(onAmountChanged).toHaveBeenCalledOnce();
	});

	it('does not flip the sign of a blank amount', async () => {
		xact.set(makeXact([{ account: 'Assets:Cash', currency: 'EUR' }]));
		const onAmountChanged = vi.fn();
		const utils = render(PostingEditor, { props: { index: 0, onAmountChanged } });

		await fireEvent.click(utils.getByTitle('Flip amount sign'));

		expect(get(xact).postings[0].amount).toBeUndefined();
		expect(onAmountChanged).not.toHaveBeenCalled();
	});
});
