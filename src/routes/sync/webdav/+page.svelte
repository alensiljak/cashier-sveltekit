<script lang="ts">
	// The earlier layout is kept in WebDavCheckboxSync.svelte.
	import FolderSyncPage from '#lib/components/FolderSyncPage.svelte';
	import YdocDevices from '#lib/components/YdocDevices.svelte';
	import { loadWebDavSettings, type WebDavSettings } from '#lib/services/folder/folders';
	import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';

	let connection = $state<WebDavSettings | null>(null);
	let ydocDevices: YdocDevices | undefined = $state();

	/** The first time, this shows the list, which then reads the folder itself. */
	async function refreshDevices() {
		if (connection) await ydocDevices?.refresh();
		else connection = await loadWebDavSettings();
	}
</script>

<FolderSyncPage channel="webdav" onrefresh={refreshDevices}>
	{#snippet devices()}
		{#if connection}
			<div class="card bg-base-200 shadow-sm">
				<div class="card-body p-4">
					<YdocDevices
						bind:this={ydocDevices}
						url={connection.url}
						username={connection.username}
						password={connection.password}
						onmerged={() => void reloadLedgerFromOpfs()}
					/>
				</div>
			</div>
		{/if}
	{/snippet}
</FolderSyncPage>
