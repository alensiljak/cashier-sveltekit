/*
	The ledger status indicator in the Home toolbar: a dot while loading, the ready check once per
	session. When it has nothing to show, its slot must take no width — a slot kept at full width
	is the empty gap that stayed between the bell and the help button after the check had faded.

	The check plays once per session, in module state that a test cannot reset: the first test
	below uses the one play, and the last one asserts the later case either way.
*/
import { cleanup, render } from '@testing-library/svelte';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Indicator from '#lib/components/LedgerStatusIndicator.svelte';

const DOT_DELAY_MS = 300;
const CHECK_LIFETIME_MS = 400 + 500 + 300;

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
});

async function advance(ms: number) {
	await vi.advanceTimersByTimeAsync(ms);
	await tick();
}

function slot(container: HTMLElement) {
	const element = container.querySelector('.status-slot');
	expect(element).not.toBeNull();
	return element as HTMLElement;
}

/** Svelte leaves a comment where a block rendered nothing. */
function expectNothingShown(container: HTMLElement) {
	const element = slot(container);
	expect(element.childElementCount).toBe(0);
	expect(element.textContent).toBe('');
	expect(element.classList.contains('shown')).toBe(false);
}

describe('the ledger status indicator', () => {
	it('reserves space only while the dot and then the check are shown', async () => {
		const { container, rerender } = render(Indicator, { validated: false, hasErrors: false });

		// A fast load leaves no gap in the toolbar.
		expectNothingShown(container);

		await advance(DOT_DELAY_MS);
		expect(slot(container).classList.contains('shown')).toBe(true);
		expect(slot(container).querySelector('.dot')).not.toBeNull();

		await rerender({ validated: true, hasErrors: false });
		expect(slot(container).querySelector('.check')).not.toBeNull();
		expect(slot(container).classList.contains('shown')).toBe(true);

		await advance(CHECK_LIFETIME_MS);
		expectNothingShown(container);
	});

	it('takes no space when validation errors take over', () => {
		const { container } = render(Indicator, { validated: true, hasErrors: true });

		expectNothingShown(container);
	});

	it('shows nothing on a later load in the same session', async () => {
		render(Indicator, { validated: true, hasErrors: false });
		await advance(CHECK_LIFETIME_MS);
		cleanup();

		const { container } = render(Indicator, { validated: true, hasErrors: false });
		await advance(DOT_DELAY_MS);

		expectNothingShown(container);
	});
});
