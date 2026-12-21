<script lang="ts">
	/**
	 * Chooses which of a source's sections to load at once, and runs it: **Initialize all** on a
	 * device without data, and the restore of This device and the credentials.
	 */
	import { untrack } from 'svelte';
	import { previewRestoredPeers } from '#lib/services/restore';
	import { CREDENTIAL_NAMES, SECTION_LABELS } from '#lib/services/restoreReport';
	import type { BackupSection } from '#lib/services/backup';
	import { heldSections, type SourceInfo } from '#lib/services/sourceInfo';

	let {
		source,
		sections,
		label,
		action,
		disabled = false,
		onrun
	}: {
		source: SourceInfo;
		/** The sections to offer; those the source does not hold are greyed out. */
		sections: BackupSection[];
		/** What the group is called. */
		label: string;
		/** The text of the button. */
		action: string;
		disabled?: boolean;
		onrun: (sections: BackupSection[], secretsPassphrase?: string) => void;
	} = $props();

	const held = $derived(heldSections(source).filter((s) => sections.includes(s)));
	/** Everything the source holds is chosen at first. */
	let chosen = $state<BackupSection[]>(untrack(() => held));
	let passphrase = $state('');
	let peersToAdd = $state<number>();

	const peersInFile = $derived(source.full?.peers?.peers.length ?? 0);
	/** Format 2 encrypts the credentials by themselves. */
	const needsPassphrase = $derived(chosen.includes('credentials') && !!source.full?.openSecrets);
	const credentials = $derived(source.full?.credentials ?? []);

	$effect(() => {
		if (held.includes('device') && peersInFile > 0) {
			void previewRestoredPeers(source).then((count) => (peersToAdd = count));
		}
	});
</script>

<div class="card border-base-300 space-y-3 border p-3" role="group" aria-label={label}>
	<ul class="space-y-1">
		{#each sections as section (section)}
			{const present = $derived(held.includes(section))}
			<li>
				<label class={['flex cursor-pointer items-start gap-2', { 'opacity-50': !present }]}>
					<input
						type="checkbox"
						class="checkbox checkbox-sm mt-1"
						value={section}
						disabled={disabled || !present}
						bind:group={chosen}
					/>
					<span>
						{SECTION_LABELS[section].title}
						{#if !present}
							<span class="block text-xs">not in this source</span>
						{:else if section === 'device' && peersInFile > 0}
							<span class="block text-xs opacity-60">
								trusted devices: {peersInFile} in this file, {peersToAdd ?? '…'} to add. Only restore
								a file you trust
							</span>
						{:else if section === 'credentials' && credentials.length > 0}
							<span class="block text-xs opacity-60">
								{credentials.map((id) => CREDENTIAL_NAMES[id] ?? id).join(', ')}
							</span>
						{:else if SECTION_LABELS[section].hint}
							<span class="block text-xs opacity-60">{SECTION_LABELS[section].hint}</span>
						{/if}
						{#if section === 'scx' && present && source.scxList}
							<span class="text-warning block text-xs">
								This older file has no history. After a sync, deleted entries can return and old
								versions can replace newer edits, also on other devices. If sync has your current
								data, leave this out.
							</span>
						{/if}
					</span>
				</label>
			</li>
		{/each}
	</ul>
	{#if needsPassphrase}
		<label class="block text-sm">
			Passphrase for the credentials in this file
			<input
				type="password"
				autocomplete="off"
				class="input input-bordered mt-1 w-full font-mono"
				bind:value={passphrase}
			/>
			<span class="mt-1 block text-xs opacity-60">
				Leave it empty to restore without the credentials.
			</span>
		</label>
	{/if}
	<div class="flex justify-end">
		<button
			type="button"
			class="btn btn-primary btn-sm"
			disabled={disabled || chosen.length === 0}
			onclick={() => onrun([...chosen], passphrase || undefined)}
		>
			{action}
		</button>
	</div>
</div>
