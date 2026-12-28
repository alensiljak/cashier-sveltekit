<script lang="ts">
	import { debounceAttachment } from '#lib/utils/debounce';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { onMount } from 'svelte';

	interface Props {
		focus?: boolean;
		onSearch?: (arg0: string) => void;
		/** Debounce delay in ms before a keystroke triggers onSearch. */
		delay?: number;
		/** Initial input value, set once on mount (not reactively bound). */
		value?: string;
	}
	let { focus = false, onSearch, delay = 400, value = '' }: Props = $props();

	let searchField = $state<HTMLInputElement | null>(null);

	onMount(() => {
		if (searchField && value) {
			searchField.value = value;
		}
		if (focus) {
			searchField?.focus();
		}
	});

	/**
	 * Triggered when a (debounced) typing has been performed in the input field.
	 * @param value
	 */
	function handleSearch(value: string) {
		if (onSearch) {
			onSearch(value);
		}
	}
</script>

<div class="bg-primary p-0.5">
	<div class="relative mx-auto w-5/6 lg:w-2/5">
		<div class="pointer-events-none absolute inset-y-0 left-0 z-10 flex items-center pl-3">
			<SearchIcon class="h-4 w-4 text-gray-400" />
		</div>
		<input
			type="search"
			placeholder="Search..."
			bind:this={searchField}
			{@attach debounceAttachment({ callback: handleSearch, delay })}
			class="bg-base-200 focus:ring-primary w-full rounded-full border-0 py-2 pr-4 pl-10 text-base focus:border-transparent focus:ring-2 focus:outline-none"
		/>
	</div>
</div>
