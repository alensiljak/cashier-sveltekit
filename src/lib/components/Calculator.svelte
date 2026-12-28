<script module lang="ts">
	/** Instance handle for bind:this — the functions Calculator exports. */
	export type CalculatorHandle = {
		inputNumber: (num: string) => void;
		inputDecimal: () => void;
		clear: () => void;
		backspace: () => void;
		inputParenthesis: (paren: string) => void;
		inputOperator: (op: string) => void;
		toggleSign: () => void;
		inputPercent: () => void;
		handleEquals: () => void;
		confirm: () => void;
		cancel: () => void;
	};
</script>

<script lang="ts">
	/**
	 * Shared expression calculator: display, keypad and the expression state
	 * machine. Extracted from the /calculator page so the page and the
	 * AmountKeypad overlay reuse a single implementation.
	 *
	 * Parents observe the entry through the bindable `displayValue` /
	 * `currentExpression` props, and finish it by calling the exported
	 * `confirm()` / `cancel()` (e.g. via bind:this) or by wiring the
	 * `onconfirm` / `oncancel` / `oninvalid` callbacks.
	 *
	 * Evaluation uses big.js decimal arithmetic (the same library the ledger
	 * code uses) via a small recursive-descent parser — no `new Function`, no
	 * floating-point noise, no legacy octal surprises. Division results are
	 * rounded to DIVISION_DP decimal places; +, - and × are exact.
	 */
	import { Big } from 'big.js';
	import DeleteIcon from '@lucide/svelte/icons/delete';

	/** Decimal places kept for division results (10÷3 → 3.333333). */
	const DIVISION_DP = 6;

	type Props = {
		/** Prefill the display with this value when provided. */
		initialValue?: number;
		/** Big-display text (bindable). */
		displayValue?: string;
		/** Full expression shown in the small display (bindable). */
		currentExpression?: string;
		/**
		 * Called with the committed number when the entry is confirmed, or
		 * null when the entry is empty (blank amount = auto-balance).
		 */
		onconfirm?: (value: number | null) => void;
		/** Called when the entry is canceled. */
		oncancel?: () => void;
		/** Called when the current entry cannot be evaluated to a finite number. */
		oninvalid?: () => void;
	};

	let {
		initialValue,
		displayValue = $bindable('0'),
		currentExpression = $bindable(''),
		onconfirm,
		oncancel,
		oninvalid
	}: Props = $props();

	let lastExpression = $state('');

	// Initialize the display from the initial value when one is provided.
	// The prefill counts as a completed result (see "result state" below), so
	// the first digit typed replaces it while an operator continues from it.
	$effect(() => {
		if (initialValue !== undefined) {
			const text = initialValue.toString();
			displayValue = text;
			currentExpression = text;
			lastExpression = text;
		}
	});

	// Helper function to find the last operator index in an expression.
	// A leading '-' is a sign, not an operator.
	const getLastOperatorIndex = (expression: string): number => {
		const idx = Math.max(
			expression.lastIndexOf('+'),
			expression.lastIndexOf('-'),
			expression.lastIndexOf('×'),
			expression.lastIndexOf('÷'),
			expression.lastIndexOf('('),
			expression.lastIndexOf(')')
		);
		return idx === 0 && expression.startsWith('-') ? -1 : idx;
	};

	// Helper function to get the current number being built (after the last operator)
	const getCurrentNumber = (expression: string): string => {
		const lastOpIndex = getLastOperatorIndex(expression);
		if (lastOpIndex === -1) {
			// No operators in the expression yet
			return expression;
		} else {
			// Return the number after the last operator
			return expression.substring(lastOpIndex + 1);
		}
	};

	// Helper function to update current number in the expression
	const updateCurrentNumber = (expression: string, newNumber: string): string => {
		const lastOpIndex = getLastOperatorIndex(expression);
		if (lastOpIndex === -1) {
			// No operators in the expression yet
			return newNumber;
		} else {
			// Replace the number after the last operator
			return expression.substring(0, lastOpIndex + 1) + newNumber;
		}
	};

	/**
	 * "Result state" (lastExpression !== '') means the display shows a
	 * completed calculation or a prefilled value: the first digit or decimal
	 * starts a fresh entry, an operator continues from the displayed result,
	 * +/- or % act on the displayed result, and backspace edits the displayed
	 * entry one character at a time.
	 */
	export const inputNumber = (num: string) => {
		if (lastExpression !== '') {
			// Result state: start a new expression with this digit
			currentExpression = num;
			displayValue = num;
			lastExpression = '';
		} else if (currentExpression === '' || currentExpression === '0') {
			currentExpression = num;
			displayValue = num;
		} else {
			// Find the last operator in the current expression to determine the current number being built
			const lastOpIndex = getLastOperatorIndex(currentExpression);

			if (lastOpIndex === -1) {
				// There are no operators in the expression yet, just building the first number
				currentExpression += num;
				displayValue = currentExpression;
			} else {
				// There are operators, we're adding to the number after the last operator
				currentExpression += num;
				const currentNumber = getCurrentNumber(currentExpression);
				displayValue = currentNumber;
			}
		}
	};

	export const inputDecimal = () => {
		if (lastExpression !== '') {
			// Result state: start a fresh entry with a decimal point
			currentExpression = '0.';
			displayValue = '0.';
			lastExpression = '';
			return;
		}
		// Only add decimal if the current number doesn't already have one
		const currentNumber = getCurrentNumber(currentExpression);

		if (!currentNumber.includes('.')) {
			currentExpression += '.';
			displayValue = getCurrentNumber(currentExpression);
		}
	};

	export const clear = () => {
		currentExpression = '';
		lastExpression = '';
		displayValue = '0';
	};

	export const backspace = () => {
		if (lastExpression !== '') {
			// Result state (completed calculation or prefill): edit the displayed
			// entry as text, one character at a time.
			const edited = displayValue === 'Error' ? '' : displayValue.slice(0, -1);
			lastExpression = '';
			currentExpression = edited;
			displayValue = edited === '' ? '0' : edited;
			return;
		}
		if (currentExpression.length > 0) {
			currentExpression = currentExpression.slice(0, -1);
			// Update display to show the last number in the expression
			if (currentExpression === '') {
				displayValue = '0';
			} else {
				displayValue = getCurrentNumber(currentExpression) || '0';
			}
		}
	};

	export const inputParenthesis = (paren: string) => {
		if (lastExpression !== '') {
			// Result state: start a fresh entry with the parenthesis
			currentExpression = paren;
			displayValue = paren;
			lastExpression = '';
			return;
		}
		currentExpression += paren;
		displayValue = paren; // Show the parenthesis that was just entered
	};

	export const inputOperator = (op: string) => {
		if (lastExpression !== '' && displayValue !== 'Error') {
			// Result state: continue calculating from the displayed result
			currentExpression = displayValue + op;
			displayValue = op; // Show the operator that was just entered
			lastExpression = '';
		} else if (currentExpression === '' && op === '-') {
			// A leading minus on an empty entry starts a negative number
			currentExpression = '-';
			displayValue = '-';
		} else if (currentExpression && !['+', '-', '×', '÷'].includes(currentExpression.slice(-1))) {
			currentExpression += op;
			displayValue = op; // Show the operator that was just entered
		}
	};

	export const toggleSign = () => {
		if (lastExpression !== '' && displayValue !== 'Error') {
			// Result state: toggle the sign of the displayed result, staying in
			// result state so a following digit still starts a fresh entry.
			try {
				const toggledNum = new Big(displayValue).neg().toString();
				currentExpression = toggledNum;
				displayValue = toggledNum;
			} catch {
				// Display does not hold a number; nothing to toggle.
			}
		} else if (
			currentExpression === '' ||
			['+', '-', '×', '÷', '(', ')'].includes(currentExpression.slice(-1))
		) {
			currentExpression += '-';
			displayValue = '-'; // Show the minus sign that was just entered
		} else {
			// Toggle the sign of the current number (the number being built after the last operator)
			const currentNumber = getCurrentNumber(currentExpression);
			if (currentNumber) {
				try {
					const newNum = new Big(currentNumber).neg().toString();
					currentExpression = updateCurrentNumber(currentExpression, newNum);
					displayValue = newNum;
				} catch {
					// Current number is not parseable yet; nothing to toggle.
				}
			}
		}
	};

	export const inputPercent = () => {
		if (lastExpression !== '' && displayValue !== 'Error') {
			// Result state: convert the displayed result to a percentage
			try {
				const percentNum = new Big(displayValue).div(100).toString();
				currentExpression = percentNum;
				displayValue = percentNum;
			} catch {
				// Display does not hold a number; nothing to convert.
			}
		} else {
			// Convert the current number (the number being built after the last operator) to percentage
			const currentNumber = getCurrentNumber(currentExpression);
			if (currentNumber) {
				try {
					// Dividing by 100 is exact in decimal arithmetic.
					const newNum = new Big(currentNumber).div(100).toString();
					currentExpression = updateCurrentNumber(currentExpression, newNum);
					displayValue = newNum;
				} catch {
					// Current number is not parseable yet; nothing to convert.
				}
			}
		}
	};

	/**
	 * Exact decimal evaluator for the keypad expression language, using
	 * big.js. Grammar (recursive descent):
	 *   expr   := term (('+' | '-') term)*
	 *   term   := factor (('×' | '÷' | '*' | '/') factor)*
	 *   factor := ('-' | '+') factor | number | '(' expr ')'
	 *   number := digits ('.' digits?)? (exponent)?   — exponent only appears
	 *             when a previous result was displayed in exponential notation
	 * Throws on any malformed input (unbalanced parentheses, trailing
	 * operator, invalid number, division by zero).
	 */
	const evaluateExpression = (expr: string): Big => {
		const s = expr.replace(/\s+/g, '');
		let pos = 0;

		const peek = (): string => s[pos] ?? '';

		const parseExpr = (): Big => {
			let left = parseTerm();
			while (peek() === '+' || peek() === '-') {
				const op = s[pos++];
				const right = parseTerm();
				left = op === '+' ? left.plus(right) : left.minus(right);
			}
			return left;
		};

		const parseTerm = (): Big => {
			let left = parseFactor();
			while (peek() === '×' || peek() === '÷' || peek() === '*' || peek() === '/') {
				const op = s[pos++];
				const right = parseFactor();
				// big.js takes division precision from the global Big.DP, which we
				// must not mutate (other ledger code divides too) — so divide at the
				// default precision and round the result locally instead.
				left = op === '×' || op === '*' ? left.times(right) : left.div(right).round(DIVISION_DP);
			}
			return left;
		};

		const parseFactor = (): Big => {
			if (peek() === '-') {
				pos++;
				return parseFactor().neg();
			}
			if (peek() === '+') {
				pos++;
				return parseFactor();
			}
			if (peek() === '(') {
				pos++;
				const value = parseExpr();
				if (peek() !== ')') throw new Error('Unbalanced parentheses');
				pos++;
				return value;
			}
			return parseNumber();
		};

		const parseNumber = (): Big => {
			const start = pos;
			while (/[0-9.]/.test(peek())) pos++;
			if (peek() === 'e' || peek() === 'E') {
				pos++;
				if (peek() === '+' || peek() === '-') pos++;
				while (/[0-9]/.test(peek())) pos++;
			}
			const text = s.slice(start, pos);
			if (text === '' || text === '.') throw new Error('Invalid number');
			return new Big(text); // Throws on malformed numbers.
		};

		const result = parseExpr();
		if (pos < s.length) throw new Error('Unexpected character in expression');
		return result;
	};

	export const handleEquals = () => {
		if (currentExpression) {
			try {
				const result = evaluateExpression(currentExpression);
				displayValue = result.toString();
				// Result state: the formula stays visible in the small display
				lastExpression = currentExpression;
			} catch (e) {
				displayValue = 'Error';
				lastExpression = '';
				console.error('Calculation error:', e);
			}
		}
	};

	/**
	 * Confirm the current entry: an empty entry commits null (blank amount =
	 * auto-balance); otherwise evaluate any pending expression first so
	 * confirming without pressing '=' still commits the computed result, then
	 * emit onconfirm with the parsed number (or oninvalid if the display does
	 * not hold a finite number).
	 */
	export const confirm = () => {
		if (currentExpression === '') {
			onconfirm?.(null);
			return;
		}
		if (currentExpression !== displayValue) {
			handleEquals();
		}
		const amount = parseFloat(displayValue);
		if (!Number.isFinite(amount)) {
			oninvalid?.();
			return;
		}
		onconfirm?.(amount);
	};

	export const cancel = () => {
		oncancel?.();
	};
</script>

<!-- Calculator Display -->
<div class="mb-4 rounded-lg border border-gray-700 bg-black p-4 shadow-inner">
	<div
		class="min-h-6 overflow-x-auto text-right font-mono text-sm whitespace-nowrap text-green-400"
	>
		{currentExpression}
	</div>
	<div
		class="mt-1 overflow-x-auto text-right font-mono text-3xl font-bold whitespace-nowrap text-green-400"
		aria-live="polite"
	>
		{displayValue}
	</div>
</div>

<!-- Calculator Buttons -->
<div class="grid grid-cols-4 gap-2">
	<button
		class="btn h-14 rounded-lg border border-gray-500 bg-gray-300 text-lg font-bold text-gray-800 shadow-md hover:bg-gray-400"
		onclick={clear}
		aria-label="Clear"
	>
		AC
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-500 bg-gray-300 text-lg font-bold text-gray-800 shadow-md hover:bg-gray-400"
		onclick={() => inputParenthesis('(')}
		aria-label="Left parenthesis"
	>
		(
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-500 bg-gray-300 text-lg font-bold text-gray-800 shadow-md hover:bg-gray-400"
		onclick={() => inputParenthesis(')')}
		aria-label="Right parenthesis"
	>
		)
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-500 bg-gray-300 text-lg font-bold text-gray-800 shadow-md hover:bg-gray-400"
		onclick={backspace}
		aria-label="Backspace"
	>
		<DeleteIcon class="h-6 w-6" />
	</button>

	<!-- Branding only — deliberately not a button: it has no action, so it must
	     not look tappable, take focus, or join the keyboard focus trap. -->
	<div
		class="bg-primary flex h-14 items-center justify-center rounded-lg border border-gray-900 shadow-md"
		aria-hidden="true"
	>
		<img src="/icons/cashier-logo.svg" alt="" width="32" height="32" />
	</div>
	<button
		class="btn h-14 rounded-lg border border-gray-500 bg-gray-300 text-lg font-bold text-gray-800 shadow-md hover:bg-gray-400"
		onclick={toggleSign}
		aria-label="Toggle sign"
	>
		+/-
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-500 bg-gray-300 text-lg font-bold text-gray-800 shadow-md hover:bg-gray-400"
		onclick={inputPercent}
		aria-label="Percent"
	>
		%
	</button>
	<button
		class="btn h-14 rounded-lg border border-orange-600 bg-orange-500 text-xl font-bold text-white shadow-md hover:bg-orange-600"
		onclick={() => inputOperator('÷')}
		aria-label="Divide"
	>
		÷
	</button>

	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('7')}
	>
		7
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('8')}
	>
		8
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('9')}
	>
		9
	</button>
	<button
		class="btn h-14 rounded-lg border border-orange-600 bg-orange-500 text-xl font-bold text-white shadow-md hover:bg-orange-600"
		onclick={() => inputOperator('×')}
		aria-label="Multiply"
	>
		×
	</button>

	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('4')}
	>
		4
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('5')}
	>
		5
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('6')}
	>
		6
	</button>
	<button
		class="btn h-14 rounded-lg border border-orange-600 bg-orange-500 text-xl font-bold text-white shadow-md hover:bg-orange-600"
		onclick={() => inputOperator('+')}
		aria-label="Add"
	>
		+
	</button>

	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('1')}
	>
		1
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('2')}
	>
		2
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('3')}
	>
		3
	</button>
	<button
		class="btn h-14 rounded-lg border border-orange-600 bg-orange-500 text-xl font-bold text-white shadow-md hover:bg-orange-600"
		onclick={() => inputOperator('-')}
		aria-label="Subtract"
	>
		-
	</button>

	<button
		class="btn h-14 col-span-2 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={() => inputNumber('0')}
	>
		0
	</button>

	<button
		class="btn h-14 rounded-lg border border-gray-400 bg-gray-200 text-xl font-bold text-gray-800 shadow-md hover:bg-gray-300"
		onclick={inputDecimal}
		aria-label="Decimal point"
	>
		.
	</button>
	<button
		class="btn h-14 rounded-lg border border-gray-900 bg-gray-900 text-xl font-bold text-gray-200 shadow-md hover:bg-gray-700"
		onclick={handleEquals}
		aria-label="Equals"
	>
		=
	</button>
</div>
