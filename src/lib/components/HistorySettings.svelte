<script lang="ts">
	/** When snapshots are made, and how many are kept. The devices share these settings. */
	import { onMount } from 'svelte';
	import {
		DEFAULT_HISTORY_OPTIONS,
		loadHistoryOptions,
		setHistoryOption,
		type HistoryOptions
	} from '#lib/services/history/options';
	import Notifier from '#lib/utils/notifier';

	let options = $state<HistoryOptions>({ ...DEFAULT_HISTORY_OPTIONS });
	let loaded = $state(false);

	const switches = [
		{ key: 'automatic', label: 'Automatic snapshots' },
		{ key: 'safety', label: 'Safety snapshots, before data is removed or replaced' }
	] as const;

	const numbers = [
		{ key: 'changes', label: 'Changed records for an automatic snapshot' },
		{ key: 'days', label: 'Days after which any change makes one' },
		{ key: 'limit', label: 'Snapshots each device keeps' }
	] as const;

	onMount(async () => {
		options = await loadHistoryOptions();
		loaded = true;
	});

	async function save<K extends keyof HistoryOptions>(key: K, value: HistoryOptions[K]) {
		try {
			await setHistoryOption(key, value);
		} catch (e) {
			Notifier.error(`Could not save the setting: ${e instanceof Error ? e.message : e}`);
		}
		options = await loadHistoryOptions();
	}

	function saveNumber(key: 'changes' | 'days' | 'limit', input: HTMLInputElement) {
		const value = Number(input.value);
		if (Number.isInteger(value) && value >= 1) void save(key, value);
		else input.value = String(options[key]);
	}
</script>

<div class="card bg-base-200 shadow-sm">
	<div class="card-body gap-3 p-4">
		<h2 class="card-title text-sm">Settings, shared by your devices</h2>
		{#each switches as item (item.key)}
			<label class="flex cursor-pointer items-center gap-3 text-sm">
				<span class="flex-1">{item.label}</span>
				<input
					type="checkbox"
					class="toggle toggle-primary bg-transparent bg-none"
					checked={options[item.key]}
					disabled={!loaded}
					onchange={(e) => save(item.key, e.currentTarget.checked)}
				/>
			</label>
		{/each}
		{#each numbers as item (item.key)}
			<label class="flex items-center gap-3 text-sm">
				<span class="flex-1">{item.label}</span>
				<input
					type="number"
					min="1"
					step="1"
					class="input input-sm w-24"
					value={options[item.key]}
					disabled={!loaded}
					onchange={(e) => saveNumber(item.key, e.currentTarget)}
				/>
			</label>
		{/each}
	</div>
</div>
