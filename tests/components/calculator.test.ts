/*
    Calculator component tests.

    The expression state machine lives inside Calculator.svelte, so tests
    drive it the way a user would: clicking keypad buttons and asserting on
    the display. The big display is the element with aria-live="polite".
*/
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import { afterEach, describe, expect, it } from 'vitest';
import Calculator from '#lib/components/Calculator.svelte';

afterEach(() => {
	cleanup();
});

const display = (container: HTMLElement): HTMLElement =>
	container.querySelector('[aria-live="polite"]') as HTMLElement;

const expressionDisplay = (container: HTMLElement): HTMLElement =>
	display(container).previousElementSibling as HTMLElement;

const click = async (
	utils: {
		getByRole: (role: string, options?: { name: string }) => HTMLElement;
		container: HTMLElement;
	},
	name: string
) => {
	await fireEvent.click(utils.getByRole('button', { name }));
};

describe('Calculator', () => {
	it('builds a number from digit presses', async () => {
		const utils = render(Calculator);
		await click(utils, '1');
		await click(utils, '2');
		expect(display(utils.container).textContent).toBe('12');
	});

	it('enters a decimal point only once per number', async () => {
		const utils = render(Calculator);
		await click(utils, '1');
		await click(utils, 'Decimal point');
		await click(utils, '5');
		await click(utils, 'Decimal point');
		expect(display(utils.container).textContent).toBe('1.5');
	});

	it('evaluates an addition and keeps the formula in the small display', async () => {
		const utils = render(Calculator);
		await click(utils, '1');
		await click(utils, '2');
		await click(utils, 'Add');
		await click(utils, '3');
		await click(utils, 'Equals');
		expect(display(utils.container).textContent).toBe('15');
		expect(expressionDisplay(utils.container).textContent).toBe('12+3');
	});

	it('evaluates 12.50*3 = 37.5', async () => {
		const utils = render(Calculator);
		for (const key of ['1', '2', 'Decimal point', '5', '0', 'Multiply', '3', 'Equals']) {
			await click(utils, key);
		}
		expect(display(utils.container).textContent).toBe('37.5');
	});

	it('respects parentheses', async () => {
		const utils = render(Calculator);
		for (const key of [
			'Left parenthesis',
			'2',
			'Add',
			'3',
			'Right parenthesis',
			'Multiply',
			'4',
			'Equals'
		]) {
			await click(utils, key);
		}
		expect(display(utils.container).textContent).toBe('20');
	});

	it('toggles the sign of the current number', async () => {
		const utils = render(Calculator);
		await click(utils, '5');
		await click(utils, 'Toggle sign');
		expect(display(utils.container).textContent).toBe('-5');
	});

	it('converts the current number to a percentage', async () => {
		const utils = render(Calculator);
		await click(utils, '5');
		await click(utils, '0');
		await click(utils, 'Percent');
		expect(display(utils.container).textContent).toBe('0.5');
	});

	it('deletes the last entry with backspace', async () => {
		const utils = render(Calculator);
		await click(utils, '1');
		await click(utils, '2');
		await click(utils, '3');
		await click(utils, 'Backspace');
		expect(display(utils.container).textContent).toBe('12');
	});

	it('resets with clear', async () => {
		const utils = render(Calculator);
		await click(utils, '1');
		await click(utils, '2');
		await click(utils, 'Clear');
		expect(display(utils.container).textContent).toBe('0');
		expect(expressionDisplay(utils.container).textContent).toBe('');
	});

	it('shows Error for an invalid expression', async () => {
		const utils = render(Calculator);
		await click(utils, '1');
		await click(utils, 'Add');
		await click(utils, 'Equals');
		expect(display(utils.container).textContent).toBe('Error');
	});

	it('initializes the display from initialValue', async () => {
		const utils = render(Calculator, { props: { initialValue: 20 } });
		await waitFor(() => {
			expect(display(utils.container).textContent).toBe('20');
		});
		expect(expressionDisplay(utils.container).textContent).toBe('20');
	});

	it('starts a new expression after a completed calculation', async () => {
		const utils = render(Calculator);
		await click(utils, '2');
		await click(utils, 'Add');
		await click(utils, '3');
		await click(utils, 'Equals');
		expect(display(utils.container).textContent).toBe('5');
		// typing a digit now starts fresh instead of appending to the formula
		await click(utils, '7');
		expect(display(utils.container).textContent).toBe('7');
		// and further digits append to the fresh entry
		await click(utils, '8');
		expect(display(utils.container).textContent).toBe('78');
	});

	it('continues calculating from the result when an operator follows equals', async () => {
		const utils = render(Calculator);
		await click(utils, '2');
		await click(utils, 'Add');
		await click(utils, '3');
		await click(utils, 'Equals');
		await click(utils, 'Multiply');
		await click(utils, '4');
		await click(utils, 'Equals');
		expect(display(utils.container).textContent).toBe('20');
	});

	it('negates the result when sign is toggled after equals', async () => {
		const utils = render(Calculator);
		await click(utils, '2');
		await click(utils, 'Add');
		await click(utils, '3');
		await click(utils, 'Equals');
		await click(utils, 'Toggle sign');
		expect(display(utils.container).textContent).toBe('-5');
		// still in result state: a following digit starts fresh
		await click(utils, '7');
		expect(display(utils.container).textContent).toBe('7');
	});

	it('keeps the sign when typing after a mid-entry sign toggle', async () => {
		const utils = render(Calculator);
		await click(utils, '5');
		await click(utils, 'Toggle sign');
		await click(utils, '3');
		expect(display(utils.container).textContent).toBe('-53');
	});

	it('replaces the prefill when a digit is typed', async () => {
		const utils = render(Calculator, { props: { initialValue: 20 } });
		await waitFor(() => {
			expect(display(utils.container).textContent).toBe('20');
		});
		await click(utils, '5');
		expect(display(utils.container).textContent).toBe('5');
	});

	it('continues from the prefill when an operator is pressed', async () => {
		const utils = render(Calculator, { props: { initialValue: 20 } });
		await waitFor(() => {
			expect(display(utils.container).textContent).toBe('20');
		});
		await click(utils, 'Add');
		await click(utils, '5');
		await click(utils, 'Equals');
		expect(display(utils.container).textContent).toBe('25');
	});

	it('resets to a fresh entry when backspace is pressed in result state', async () => {
		const utils = render(Calculator);
		await click(utils, '2');
		await click(utils, 'Add');
		await click(utils, '3');
		await click(utils, 'Equals');
		await click(utils, 'Backspace');
		expect(display(utils.container).textContent).toBe('0');
		await click(utils, '9');
		expect(display(utils.container).textContent).toBe('9');
	});

	it('has no floating-point noise: 0.1+0.2 = 0.3', async () => {
		const utils = render(Calculator);
		for (const key of ['0', 'Decimal point', '1', 'Add', '0', 'Decimal point', '2', 'Equals']) {
			await click(utils, key);
		}
		expect(display(utils.container).textContent).toBe('0.3');
	});

	it('rounds division to 6 decimal places: 10÷3 = 3.333333', async () => {
		const utils = render(Calculator);
		for (const key of ['1', '0', 'Divide', '3', 'Equals']) {
			await click(utils, key);
		}
		expect(display(utils.container).textContent).toBe('3.333333');
	});

	it('keeps exact divisions exact: 10÷2 = 5', async () => {
		const utils = render(Calculator);
		for (const key of ['1', '0', 'Divide', '2', 'Equals']) {
			await click(utils, key);
		}
		expect(display(utils.container).textContent).toBe('5');
	});

	it('shows Error for division by zero', async () => {
		const utils = render(Calculator);
		for (const key of ['5', 'Divide', '0', 'Equals']) {
			await click(utils, key);
		}
		expect(display(utils.container).textContent).toBe('Error');
	});

	it('parses leading zeros as decimal, not octal: 5+010 = 15', async () => {
		const utils = render(Calculator);
		for (const key of ['5', 'Add', '0', '1', '0', 'Equals']) {
			await click(utils, key);
		}
		expect(display(utils.container).textContent).toBe('15');
	});

	it('starts a negative entry when Subtract is pressed on an empty entry', async () => {
		const utils = render(Calculator);
		await click(utils, 'Subtract');
		expect(display(utils.container).textContent).toBe('-');
		await click(utils, '4');
		await click(utils, '2');
		expect(display(utils.container).textContent).toBe('-42');
		await click(utils, 'Equals');
		expect(display(utils.container).textContent).toBe('-42');
	});

	it('evaluates a double minus as unary negation: 5--3 = 8', async () => {
		const utils = render(Calculator);
		await click(utils, '5');
		await click(utils, 'Subtract');
		await click(utils, 'Toggle sign');
		await click(utils, '3');
		await click(utils, 'Equals');
		expect(display(utils.container).textContent).toBe('8');
	});

	it('edits a prefilled amount digit-by-digit with backspace', async () => {
		const utils = render(Calculator, { props: { initialValue: 1234.56 } });
		await waitFor(() => {
			expect(display(utils.container).textContent).toBe('1234.56');
		});
		await click(utils, 'Backspace');
		expect(display(utils.container).textContent).toBe('1234.5');
		await click(utils, 'Backspace');
		expect(display(utils.container).textContent).toBe('1234.');
	});

	it('edits a completed result digit-by-digit with backspace', async () => {
		const utils = render(Calculator);
		for (const key of ['1', '2', 'Add', '3', 'Equals']) {
			await click(utils, key);
		}
		expect(display(utils.container).textContent).toBe('15');
		await click(utils, 'Backspace');
		expect(display(utils.container).textContent).toBe('1');
	});
});
