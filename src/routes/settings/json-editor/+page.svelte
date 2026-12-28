<script lang="ts">
	import { onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import Fab from '#lib/components/FAB.svelte';
	import { isSharedSettingKey, settings, type SettingKey } from '#lib/settings';
	import Notifier from '#lib/utils/notifier';
	import Check from '@lucide/svelte/icons/check';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import CircleCheck from '@lucide/svelte/icons/circle-check';

	Notifier.init();

	let jsonText = $state('');
	let isValid = $derived(isJsonValid(jsonText));

	function isJsonValid(text: string): boolean {
		if (!text.trim()) return false;
		try {
			JSON.parse(text);
			return true;
		} catch {
			return false;
		}
	}

	onMount(async () => {
		// The stored values as they are: this is where the settings are edited.
		const rows = await settings.getAllWithSecrets();
		const obj: Record<string, unknown> = {};
		for (const row of rows) {
			try {
				obj[row.key] = JSON.parse(row.value);
			} catch {
				obj[row.key] = row.value;
			}
		}
		jsonText = JSON.stringify(obj, null, 2);
	});

	async function save() {
		if (!isValid) return;
		const obj = JSON.parse(jsonText) as Record<string, unknown>;
		// A key that is already stored can be edited, also when this version does not declare it.
		const stored = new Set((await settings.getAllWithSecrets()).map((row) => row.key));
		const unknown = Object.keys(obj).filter((key) => !stored.has(key) && !isSharedSettingKey(key));
		if (unknown.length > 0) {
			Notifier.error(`Nothing was saved. Unknown setting: ${unknown.join(', ')}`);
			return;
		}
		for (const [key, value] of Object.entries(obj)) {
			await settings.set(key as SettingKey, value);
		}
		Notifier.success('Settings saved');
	}
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="Settings JSON Editor" />

	<div class="flex items-center gap-2 px-3 py-2">
		{#if isValid}
			<CircleCheck size={20} class="text-success" />
			<span class="text-success text-sm">Valid JSON</span>
		{:else}
			<CircleAlert size={20} class="text-error" />
			<span class="text-error text-sm">Invalid JSON</span>
		{/if}
	</div>

	<textarea
		class="bg-base-100 text-base-content w-full flex-1 resize-none p-3 font-mono text-sm outline-none"
		spellcheck="false"
		bind:value={jsonText}
	></textarea>

	<Fab Icon={Check} onclick={save} />
</main>
