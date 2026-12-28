<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import { listImporters } from '#lib/importers';
	import IbkrConfigForm from '#lib/importers/ibkr/IbkrConfigForm.svelte';
	import type { IbkrConfig } from '#lib/importers/ibkr/config';
	import {
		loadImporterConfig,
		resetImporterConfig,
		saveImporterConfig
	} from '#lib/importers/config';

	const importer = listImporters().find((i) => i.id === 'ibkr')!;

	let editorText = $state(JSON.stringify(importer.defaultConfig, null, 2));
	let configured = $state(false);
	let loaded = $state(false);
	let jsonMode = $state(false);
	/** Bumped to remount the form after the text changed from outside it (defaults, JSON). */
	let formKey = $state(0);
	let error = $state('');
	let confirmReset = $state(false);

	onMount(async () => {
		const config = await loadImporterConfig<IbkrConfig>('ibkr');
		if (config !== null) {
			editorText = JSON.stringify(config, null, 2);
			configured = true;
		}
		loaded = true;
	});

	function draftConfig(): IbkrConfig | undefined {
		try {
			return JSON.parse(editorText) as IbkrConfig;
		} catch {
			return undefined;
		}
	}

	function showForm() {
		if (draftConfig() === undefined) {
			error = 'The JSON is not valid; fix it before switching to the form.';
			return;
		}
		error = '';
		formKey++;
		jsonMode = false;
	}

	async function save() {
		try {
			await saveImporterConfig('ibkr', JSON.parse(editorText));
			await goto('/importers');
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}

	function loadDefaults() {
		editorText = JSON.stringify(importer.defaultConfig, null, 2);
		formKey++;
	}

	async function reset() {
		await resetImporterConfig('ibkr');
		await goto('/importers');
	}
</script>

<main class="flex h-screen flex-col overflow-hidden">
	<Toolbar title="Interactive Brokers">
		{#snippet actions()}
			<HelpButton topic="importers" />
		{/snippet}
	</Toolbar>

	<div class="flex flex-1 touch-pan-y flex-col gap-4 overflow-y-auto p-4">
		{#if loaded}
			<div class="flex items-center justify-between gap-2">
				<span class="font-medium">Configuration</span>
				<div class="join">
					<button class={['btn btn-xs join-item', { 'btn-active': !jsonMode }]} onclick={showForm}>
						Form
					</button>
					<button
						class={['btn btn-xs join-item', { 'btn-active': jsonMode }]}
						onclick={() => (jsonMode = true)}
					>
						JSON
					</button>
				</div>
			</div>

			{#if jsonMode}
				<textarea
					class="textarea textarea-bordered h-96 w-full font-mono text-xs"
					bind:value={editorText}
					spellcheck="false"
				></textarea>
			{:else}
				{#key formKey}
					<IbkrConfigForm
						value={draftConfig() ?? importer.defaultConfig}
						onchange={(c) => (editorText = JSON.stringify(c, null, 2))}
					/>
				{/key}
			{/if}

			{#if error}<p class="text-error text-sm">{error}</p>{/if}
			<div class="flex flex-wrap gap-2">
				<button class="btn btn-primary btn-sm" onclick={save}>Save</button>
				<button class="btn btn-sm" onclick={() => goto('/importers')}>Cancel</button>
				<button class="btn btn-ghost btn-sm" onclick={loadDefaults}>Load defaults</button>
				{#if configured}
					<button
						class="btn btn-ghost btn-sm text-error ml-auto"
						onclick={() => (confirmReset = true)}
					>
						Reset
					</button>
				{/if}
			</div>
		{/if}
	</div>
</main>

<ConfirmDialog
	bind:open={confirmReset}
	title="Confirm Reset"
	message="Do you want to reset {importer.name}? Its saved configuration, including its rules, will be deleted."
	onconfirm={reset}
/>
