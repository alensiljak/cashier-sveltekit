<script lang="ts">
	/**
	 * What a device that just joined can load its data from (doc/backup.md#joining-a-device): remote
	 * storage it was sent a connection to, or the device that approved it. Either opens in the
	 * browser, which writes nothing until the user says so.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { configuredFolders } from '#lib/services/folder/folders';
	import type { Folder } from '#lib/services/folder/storage';
	import { pendingSource } from '#lib/services/pendingSource';
	import { openPeerSource, openRemoteSource, type SourceInfo } from '#lib/services/source';
	import { heldSections } from '#lib/services/sourceInfo';
	import { peerConnection } from '#lib/sync/peerConnection.svelte';
	import Notifier from '#lib/utils/notifier';

	let { inviterId, inviterName }: { inviterId: string; inviterName: string } = $props();

	const presence = peerConnection.presence;
	let folders = $state.raw<Folder[]>([]);
	/** What is being opened. */
	let opening = $state('');

	const inviterOnline = $derived(presence.onlineTrysteroId(inviterId));

	onMount(async () => {
		try {
			folders = await configuredFolders();
		} catch (e) {
			Notifier.error(`Could not read the connections: ${e instanceof Error ? e.message : e}`);
		}
	});

	async function open(name: string, load: () => Promise<SourceInfo>) {
		opening = name;
		try {
			const source = await load();
			if (heldSections(source).length === 0) {
				Notifier.error(`There is no data to load from ${name}.`);
				return;
			}
			pendingSource.set(source);
			await goto('/sync/restore');
		} catch (e) {
			Notifier.error(`Could not open ${name}: ${e instanceof Error ? e.message : e}`);
		} finally {
			opening = '';
		}
	}
</script>

<div class="flex flex-col gap-2" role="group" aria-label="Load your data">
	<h3 class="text-sm font-semibold">Load your data</h3>
	<p class="text-xs opacity-60">
		You see what is there first. On a new device, choose <strong>Initialize all</strong>.
	</p>
	{#each folders as folder (folder.id)}
		<button
			type="button"
			class="btn btn-primary btn-sm"
			disabled={!!opening}
			onclick={() => open(folder.label, () => openRemoteSource(folder))}
		>
			{#if opening === folder.label}<span class="loading loading-spinner loading-xs"></span>{/if}
			From {folder.label}
		</button>
	{/each}
	<button
		type="button"
		class="btn btn-outline btn-sm"
		disabled={!!opening || !inviterOnline}
		onclick={() => open(inviterName, () => openPeerSource(inviterOnline!, inviterName))}
	>
		{#if opening === inviterName}<span class="loading loading-spinner loading-xs"></span>{/if}
		From "{inviterName}"
	</button>
	{#if !inviterOnline}
		<p class="text-xs opacity-60">
			Waiting for "{inviterName}" to be online. Keep the app open on it.
		</p>
	{/if}
</div>
