<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import type { Component } from 'svelte';
	import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import { listImporters } from '#lib/importers';
	import {
		loadImporterConfig,
		resetImporterConfig,
		saveImporterConfig
	} from '#lib/importers/config';

	interface Props {
		/** The importer id, used to look up the importer definition and saved config. */
		importerId: string;
		/** Page title shown in the toolbar. */
		title: string;
		/** Form editor component; when absent the page is JSON-only. */
		formComponent?: Component<{ value: any; onchange: (config: any) => void }>;
		/** Transforms the loaded config before display (e.g. migrateN26Config). */
		transformLoad?: (config: unknown) => unknown;
		/**
		 * Runs before the config reset; throwing aborts the reset with the error shown.
		 * Used by Enable Banking to revoke bank consents first.
		 */
		beforeReset?: () => Promise<void>;
		/**
		 * Runs after the config reset. Used by Scalable to clear device-only auth.
		 */
		afterReset?: () => Promise<void>;
	}

	let {
		importerId,
		title,
		formComponent: Form,
		transformLoad,
		beforeReset,
		afterReset
	}: Props = $props();

	const importer = listImporters().find((i) => i.id === importerId)!;

	let editorText = $state(JSON.stringify(importer.defaultConfig, null, 2));
	let configured = $state(false);
	let loaded = $state(false);
	let jsonMode = $state(false);
	/** Bumped to remount the form after the text changed from outside it (defaults, JSON). */
	let formKey = $state(0);
	let error = $state('');
	let confirmReset = $state(false);

	onMount(async () => {
		let config = await loadImporterConfig(importerId);
		if (config !== null) {
			if (transformLoad) config = transformLoad(config);
			editorText = JSON.stringify(config, null, 2);
			configured = true;
		}
		loaded = true;
	});

	/** The config in the editor, or undefined if the text is not valid JSON. */
	function draftConfig<T>(): T | undefined {
		try {
			return JSON.parse(editorText) as T;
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
			await saveImporterConfig(importerId, JSON.parse(editorText));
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
		error = '';
		try {
			// Provider-specific cleanup that must happen first (e.g. consent revocation);
			// a failure aborts the reset.
			if (beforeReset) await beforeReset();
			await resetImporterConfig(importerId);
			// Provider-specific cleanup that follows the config reset (e.g. clear auth).
			if (afterReset) await afterReset();
			await goto('/importers');
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		}
	}
</script>

<main class="flex h-screen flex-col overflow-hidden">
	<Toolbar {title}>
		{#snippet actions()}
			<HelpButton topic="importers" />
		{/snippet}
	</Toolbar>

	<div class="flex flex-1 touch-pan-y flex-col gap-4 overflow-y-auto p-4">
		{#if loaded}
			<div class="flex items-center justify-between gap-2">
				<span class="font-medium">Configuration</span>
				{#if Form}
					<div class="join">
						<button
							class={['btn btn-xs join-item', { 'btn-active': !jsonMode }]}
							onclick={showForm}
						>
							Form
						</button>
						<button
							class={['btn btn-xs join-item', { 'btn-active': jsonMode }]}
							onclick={() => (jsonMode = true)}
						>
							JSON
						</button>
					</div>
				{/if}
			</div>

			{#if jsonMode || !Form}
				<textarea
					class="textarea textarea-bordered h-96 w-full font-mono text-xs"
					bind:value={editorText}
					spellcheck="false"
				></textarea>
			{:else}
				{#key formKey}
					<Form
						value={draftConfig() ?? importer.defaultConfig}
						onchange={(c: unknown) => (editorText = JSON.stringify(c, null, 2))}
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
