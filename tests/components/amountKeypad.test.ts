/*
    AmountKeypad component tests.

    The overlay wraps the shared Calculator; tests cover mounting with an
    initial value, accept/cancel semantics (button, backdrop, Escape), the
    hardware keyboard mapping, and the accessibility basics.
*/
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AmountKeypad from '#lib/components/AmountKeypad.svelte';

afterEach(() => {
	cleanup();
});

const display = (container: HTMLElement): HTMLElement =>
	container.querySelector('[aria-live="polite"]') as HTMLElement;

const key = async (name: string) => {
	await fireEvent.keyDown(document.body, { key: name });
};

describe('AmountKeypad', () => {
	it('mounts with the initial value prefilled', async () => {
		const onConfirm = vi.fn();
		const utils = render(AmountKeypad, {
			props: { initialValue: 20, onConfirm, onCancel: vi.fn() }
		});
		await waitFor(() => {
			expect(display(utils.container).textContent).toBe('20');
		});
	});

	it('confirms the entered value via the OK button', async () => {
		const onConfirm = vi.fn();
		const utils = render(AmountKeypad, { props: { onConfirm, onCancel: vi.fn() } });

		await fireEvent.click(utils.getByRole('button', { name: '4' }));
		await fireEvent.click(utils.getByRole('button', { name: '2' }));
		await fireEvent.click(utils.getByRole('button', { name: 'OK' }));

		expect(onConfirm).toHaveBeenCalledOnce();
		expect(onConfirm).toHaveBeenCalledWith(42);
	});

	it('cancels via the Cancel button without confirming', async () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		const utils = render(AmountKeypad, { props: { onConfirm, onCancel } });

		await fireEvent.click(utils.getByRole('button', { name: '7' }));
		await fireEvent.click(utils.getByRole('button', { name: 'Cancel' }));

		expect(onCancel).toHaveBeenCalledOnce();
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('cancels when the backdrop is tapped', async () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		const utils = render(AmountKeypad, { props: { onConfirm, onCancel } });

		await fireEvent.click(utils.container.querySelector('[role="presentation"]')!);

		expect(onCancel).toHaveBeenCalledOnce();
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('maps hardware digit and operator keys and confirms with Enter', async () => {
		const onConfirm = vi.fn();
		render(AmountKeypad, { props: { onConfirm, onCancel: vi.fn() } });

		await key('1');
		await key('2');
		await key('*');
		await key('3');
		await key('Enter');

		expect(onConfirm).toHaveBeenCalledOnce();
		// 12 * 3, evaluated on confirm even without pressing equals
		expect(onConfirm).toHaveBeenCalledWith(36);
	});

	it('maps the comma key to the decimal point', async () => {
		const onConfirm = vi.fn();
		const utils = render(AmountKeypad, { props: { onConfirm, onCancel: vi.fn() } });

		await key('1');
		await key(',');
		await key('5');
		expect(display(utils.container).textContent).toBe('1.5');
	});

	it('deletes with the Backspace key', async () => {
		const utils = render(AmountKeypad, {
			props: { onConfirm: vi.fn(), onCancel: vi.fn() }
		});

		await key('1');
		await key('2');
		await key('3');
		await key('Backspace');
		expect(display(utils.container).textContent).toBe('12');
	});

	it('cancels with Escape and leaves the value untouched', async () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		render(AmountKeypad, { props: { initialValue: 20, onConfirm, onCancel } });

		await key('9');
		await key('Escape');

		expect(onCancel).toHaveBeenCalledOnce();
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('exposes dialog semantics and labelled controls', () => {
		const utils = render(AmountKeypad, {
			props: { onConfirm: vi.fn(), onCancel: vi.fn() }
		});

		expect(utils.getByRole('dialog', { name: 'Amount keypad' })).toBeTruthy();
		expect(utils.container.querySelector('[aria-live="polite"]')).toBeTruthy();
		for (const name of [
			'Clear',
			'Add',
			'Subtract',
			'Multiply',
			'Divide',
			'Equals',
			'OK',
			'Cancel'
		]) {
			expect(utils.getByRole('button', { name })).toBeTruthy();
		}
	});

	it('confirms with Enter even when a digit button has focus', async () => {
		const onConfirm = vi.fn();
		const utils = render(AmountKeypad, { props: { onConfirm, onCancel: vi.fn() } });

		const digit = utils.getByRole('button', { name: '4' });
		await fireEvent.click(digit); // entry is now 4
		digit.focus(); // a mouse click focuses the button in real browsers
		await fireEvent.keyDown(digit, { key: 'Enter' });

		// Enter confirms the entry; it must not re-activate the focused button
		expect(onConfirm).toHaveBeenCalledOnce();
		expect(onConfirm).toHaveBeenCalledWith(4);
		expect(display(utils.container).textContent).toBe('4');
	});

	it('cancels with Enter when the Cancel button has focus', async () => {
		const onConfirm = vi.fn();
		const onCancel = vi.fn();
		const utils = render(AmountKeypad, { props: { onConfirm, onCancel } });

		const cancel = utils.getByRole('button', { name: 'Cancel' });
		cancel.focus();
		await fireEvent.keyDown(cancel, { key: 'Enter' });

		expect(onCancel).toHaveBeenCalledOnce();
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('ignores key presses combined with Ctrl/Meta/Alt', async () => {
		const utils = render(AmountKeypad, {
			props: { onConfirm: vi.fn(), onCancel: vi.fn() }
		});

		await fireEvent.keyDown(document.body, { key: '5', ctrlKey: true });
		await fireEvent.keyDown(document.body, { key: '+', metaKey: true });
		expect(display(utils.container).textContent).toBe('0');
	});

	it('confirms an empty entry as null (blank amount)', async () => {
		const onConfirm = vi.fn();
		const utils = render(AmountKeypad, { props: { onConfirm, onCancel: vi.fn() } });

		await fireEvent.click(utils.getByRole('button', { name: 'OK' }));

		expect(onConfirm).toHaveBeenCalledOnce();
		expect(onConfirm).toHaveBeenCalledWith(null);
	});

	it('starts a negative entry from a leading hardware minus', async () => {
		const onConfirm = vi.fn();
		const utils = render(AmountKeypad, { props: { onConfirm, onCancel: vi.fn() } });

		await key('-');
		expect(display(utils.container).textContent).toBe('-');
		await key('4');
		await key('2');
		expect(display(utils.container).textContent).toBe('-42');
		await key('Enter');
		expect(onConfirm).toHaveBeenCalledWith(-42);
	});

	it('traps Tab focus within the overlay', async () => {
		const utils = render(AmountKeypad, {
			props: { onConfirm: vi.fn(), onCancel: vi.fn() }
		});

		const ok = utils.getByRole('button', { name: 'OK' });
		ok.focus();
		expect(document.activeElement).toBe(ok);

		// Tab on the last control wraps to the first control in the sheet
		await fireEvent.keyDown(ok, { key: 'Tab' });
		const first = utils.getByRole('button', { name: 'Clear' });
		expect(document.activeElement).toBe(first);

		// Shift+Tab on the first control wraps to the last
		await fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
		expect(document.activeElement).toBe(ok);
	});
});
