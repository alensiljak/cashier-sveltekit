<script lang="ts">
	// Calculator page: renders the shared Calculator component and keeps the
	// selectionMetadata round-trip contract for callers (initialValue in,
	// result to selectedId, FAB confirm, history.back()).
	import Fab from '#lib/components/FAB.svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import Calculator, { type CalculatorHandle } from '#lib/components/Calculator.svelte';
	import Check from '@lucide/svelte/icons/check';
	import { selectionMetadata } from '#lib/data/mainStore';
	import Notifier from '#lib/utils/notifier';

	let calculator: CalculatorHandle | undefined;

	let isInSelectionMode = $derived($selectionMetadata !== undefined);

	/**
	 * Function to execute when the FAB is clicked
	 */
	async function onFabClicked() {
		if (isInSelectionMode) {
			calculator?.confirm();
		} else {
			Notifier.info('Not in selection mode?');
		}
	}

	function onConfirmed(amount: number | null) {
		if (amount === null) {
			// An empty entry is meaningless outside the posting editors
			// (e.g. balance adjustment needs a number).
			Notifier.error('The value is not a number!');
			return;
		}
		if ($selectionMetadata) {
			// Store the calculated value in the selection metadata
			$selectionMetadata.selectedId = amount;
		}

		// Go back to the caller
		history.back();
	}
</script>

<main class="bg-base-300 flex h-screen flex-col">
	<Toolbar title="Calculator">
		{#snippet actions()}
			<HelpButton topic="calculator" />
		{/snippet}
	</Toolbar>
	<div class="flex flex-1 flex-col items-center justify-center p-4">
		<div
			class="w-full max-w-xs rounded-2xl border-2 border-gray-500 bg-gradient-to-b from-gray-400 to-gray-600 p-5 shadow-2xl"
		>
			<Calculator
				bind:this={calculator}
				initialValue={$selectionMetadata?.initialValue}
				onconfirm={onConfirmed}
				oninvalid={() => Notifier.error('The value is not a number!')}
			/>
		</div>
	</div>
	<Fab Icon={Check} onclick={onFabClicked} />
</main>
