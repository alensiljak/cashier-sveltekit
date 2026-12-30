<script lang="ts">
	import { onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import { goto } from '$app/navigation';
	import { allRules, type RuleConfig } from '#lib/importers/rules';
	import { listImporters } from '#lib/importers';
	import IbkrDownload from '#lib/downloaders/ibkr/IbkrDownload.svelte';
	import { migrateN26Config, type N26Config } from '#lib/importers/n26';
	import { savePendingImport } from '#lib/importers/pendingImport';
	import { loadImporterConfig } from '#lib/importers/config';

	const importers = listImporters();

	/** Saved config per importer id; absent means not configured. */
	let configs = $state<Record<string, unknown>>({});

	onMount(async () => {
		for (const importer of importers) {
			let config = await loadImporterConfig<unknown>(importer.id);
			if (config !== null) {
				// Legacy N26 fields are migrated on load for the rules count.
				if (importer.id === 'n26') config = migrateN26Config(config as N26Config);
				configs[importer.id] = config;
			}
		}
	});

	let fileInput: HTMLInputElement;
	let pickingFor: string | null = null;

	function pickFile(id: string) {
		pickingFor = id;
		fileInput.click();
	}

	async function onFileSelected() {
		const file = fileInput.files?.[0];
		const id = pickingFor;
		// Allow picking the same file again later.
		fileInput.value = '';
		if (!file || !id) return;
		savePendingImport({ importerId: id, fileName: file.name, text: await file.text() });
		await goto('/importers/review');
	}
</script>

<main class="flex h-screen flex-col overflow-hidden">
	<Toolbar title="Importers">
		{#snippet actions()}
			<HelpButton topic="importers" />
		{/snippet}
	</Toolbar>

	<input
		type="file"
		accept=".csv,text/csv,.xml,text/xml,application/xml"
		class="hidden"
		bind:this={fileInput}
		onchange={onFileSelected}
	/>

	<div class="flex flex-1 touch-pan-y flex-col gap-4 overflow-y-auto p-4">
		<p class="text-sm opacity-70">
			Bank statement formats Cashier can import — the format is recognised from the file's content —
			and live sources that are read through their API.
		</p>

		{#each importers as importer (importer.id)}
			{const configured = $derived(importer.id in configs)}
			<div class="card bg-base-200">
				<div class="card-body gap-3 p-4">
					<div class="flex items-center justify-between gap-3">
						<div class="flex min-w-0 flex-col gap-3">
							<span class="font-medium">{importer.name}</span>
							<div class="flex flex-wrap items-center gap-2">
								<a class="btn btn-sm" href="/importers/{importer.id}">
									{configured ? 'Edit' : 'Configure'}
								</a>
								{#if configured}
									{#if importer.id === 'ibkr'}
										<IbkrDownload />
									{/if}
									{#if importer.usesRules}
										<a class="btn btn-sm" href="/importers/rules?importer={importer.id}">
											Rules ({allRules(configs[importer.id] as RuleConfig).length})
										</a>
									{/if}
								{/if}
							</div>
						</div>
						{#if configured}
							{#if importer.source === 'api' && importer.viewRoute}
								<a class="btn btn-primary shrink-0" href={importer.viewRoute}>View data</a>
							{:else}
								<button class="btn btn-primary shrink-0" onclick={() => pickFile(importer.id)}>
									Import file
								</button>
							{/if}
						{/if}
					</div>
				</div>
			</div>
		{/each}
	</div>
</main>
