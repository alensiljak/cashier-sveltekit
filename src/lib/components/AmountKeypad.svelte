<script lang="ts">
	/**
	 * AmountKeypad: fixed bottom-sheet overlay wrapping the shared Calculator.
	 * Opened by tapping a read-only amount field; commits only via the OK
	 * button or Enter, cancels via Cancel, Escape or tapping the backdrop.
	 * While open it maps hardware keyboard keys onto the calculator inputs.
	 */
	import Calculator, { type CalculatorHandle } from '#lib/components/Calculator.svelte';
	import CheckIcon from '@lucide/svelte/icons/check';
	import XIcon from '@lucide/svelte/icons/x';
	import Notifier from '#lib/utils/notifier';
	import { onMount } from 'svelte';

	type Props = {
		/** Prefill the keypad with the posting's current amount. */
		initialValue?: number;
		/** Called with the committed number, or null for an empty entry (blank = auto-balance). */
		onConfirm: (value: number | null) => void;
		/** Called when the user cancels without changes. */
		onCancel: () => void;
	};

	let { initialValue, onConfirm, onCancel }: Props = $props();

	let calculator: CalculatorHandle | undefined;
	let sheetEl: HTMLDivElement;
	let cancelBtn: HTMLButtonElement;
	let previouslyFocused: HTMLElement | null = null;

	onMount(() => {
		previouslyFocused = document.activeElement as HTMLElement | null;
		sheetEl?.focus();
		window.addEventListener('keydown', onKeydown);
		return () => {
			window.removeEventListener('keydown', onKeydown);
			previouslyFocused?.focus?.();
		};
	});

	/** Focusable controls inside the sheet, for the focus trap. */
	function focusableControls(): HTMLElement[] {
		if (!sheetEl) return [];
		return Array.from(
			sheetEl.querySelectorAll<HTMLElement>(
				'button:not([disabled]), [href], input, [tabindex]:not([tabindex="-1"])'
			)
		);
	}

	function onKeydown(event: KeyboardEvent) {
		// Let browser/OS shortcuts (Ctrl/Meta/Alt combos) through untouched.
		if (event.ctrlKey || event.metaKey || event.altKey) return;

		const key = event.key;

		// Focus trap: Tab cycles within the overlay.
		if (key === 'Tab') {
			const controls = focusableControls();
			if (controls.length === 0) return;
			const first = controls[0];
			const last = controls[controls.length - 1];
			const active = document.activeElement;
			if (event.shiftKey && (active === first || !sheetEl.contains(active))) {
				event.preventDefault();
				last.focus();
			} else if (!event.shiftKey && (active === last || !sheetEl.contains(active))) {
				event.preventDefault();
				first.focus();
			}
			return;
		}

		// Enter always confirms — except on the Cancel button, where it cancels.
		// preventDefault stops the focused button's native activation, so a
		// mouse-clicked digit button cannot re-trigger itself on Enter.
		if (key === 'Enter') {
			event.preventDefault();
			if (event.target === cancelBtn) {
				onCancel();
			} else {
				calculator?.confirm();
			}
			return;
		}

		// Space activates a focused button natively; otherwise swallow it so
		// the page behind the overlay does not scroll.
		if (key === ' ') {
			if (event.target instanceof HTMLButtonElement) return;
			event.preventDefault();
			return;
		}

		let handled = true;

		if (/^[0-9]$/.test(key)) {
			calculator?.inputNumber(key);
		} else if (key === '.' || key === ',') {
			calculator?.inputDecimal();
		} else if (key === '+') {
			calculator?.inputOperator('+');
		} else if (key === '-') {
			calculator?.inputOperator('-');
		} else if (key === '*') {
			calculator?.inputOperator('×');
		} else if (key === '/') {
			calculator?.inputOperator('÷');
		} else if (key === '(' || key === ')') {
			calculator?.inputParenthesis(key);
		} else if (key === '%') {
			calculator?.inputPercent();
		} else if (key === 'Backspace') {
			calculator?.backspace();
		} else if (key === 'Escape') {
			onCancel();
		} else {
			handled = false;
		}

		if (handled) {
			event.preventDefault();
		}
	}
</script>

<!-- z-[60]: above the page FABs (z-50) regardless of DOM order — this modal
     must cover them; toasts (z-[1000]) still stack on top. -->
<div
	class="fixed inset-0 z-[60] flex items-end justify-center"
	role="dialog"
	aria-modal="true"
	aria-label="Amount keypad"
>
	<!-- Backdrop: tapping outside cancels -->
	<div class="absolute inset-0 bg-black/40" onclick={onCancel} role="presentation"></div>

	<div
		bind:this={sheetEl}
		tabindex="-1"
		class="bg-base-100 relative max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-2xl p-4 shadow-2xl outline-none"
	>
		<Calculator
			bind:this={calculator}
			{initialValue}
			onconfirm={onConfirm}
			oninvalid={() => Notifier.error('The value is not a number!')}
		/>
		<div class="mt-5 mb-1 flex gap-2">
			<button type="button" bind:this={cancelBtn} class="btn btn-outline flex-1" onclick={onCancel}>
				<XIcon class="h-4 w-4" />
				Cancel
			</button>
			<button type="button" class="btn btn-primary flex-1" onclick={() => calculator?.confirm()}>
				<CheckIcon class="h-4 w-4" />
				OK
			</button>
		</div>
	</div>
</div>
