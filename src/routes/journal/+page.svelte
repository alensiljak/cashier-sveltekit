<script lang="ts">
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import Fab from '#lib/components/FAB.svelte';
	import JournalXactRowAdaptive from '#lib/components/JournalXactRowAdaptive.svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import ToolbarMenuItem from '#lib/components/ToolbarMenuItem.svelte';
	import { Xact } from '#lib/data/model';
	import db from '#lib/data/db';
	import { getDeviceId } from '#lib/sync/ydocDevices';
	import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
	import { xact, xactId } from '#lib/data/mainStore';
	import type { StoredXact, XactId } from '#lib/storage/crdtXactStore';
	import { getXactStore, subscribeXactStore } from '#lib/storage/xactStoreRegistry';
	import Notifier from '#lib/utils/notifier';
	import FileDownIcon from '@lucide/svelte/icons/file-down';
	import ImportIcon from '@lucide/svelte/icons/import';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import TrashIcon from '@lucide/svelte/icons/trash';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';

	Notifier.init();

	let isDeleteAllConfirmationOpen = $state(false);
	let listContainer = $state<HTMLElement | null>(null);

	let storedXacts: StoredXact[] = $state([]);
	/** This device's ID, and the legacy one it had before its ID was derived from its key. */
	let ownDeviceIds = $state<string[]>([]);
	let peerNames = $state<Record<string, string>>({});

	/** Name of the device that created a record, or null for records made here (or without an origin). */
	function foreignOrigin(origin?: string): string | null {
		if (!origin || ownDeviceIds.includes(origin)) return null;
		return peerNames[origin] ?? `Device ${origin.slice(0, 6)}`;
	}

	async function loadXacts() {
		const result = await (await getXactStore()).list();
		if (result.some((r) => r.origin)) {
			const previous = await deviceSettings.get<string>(DeviceSettingKeys.previousDeviceId);
			ownDeviceIds = [await getDeviceId(), ...(previous ? [previous] : [])];
			// What a device created under a legacy ID is still shown under its name.
			peerNames = Object.fromEntries(
				(await db.peers.toArray()).flatMap((p) =>
					[p.id, ...(p.legacyIds ?? [])].map((id) => [id, p.name])
				)
			);
		}
		storedXacts = result;
		// A single tick() can fire before the browser has reflowed newly-mounted rows
		// (e.g. wrapped account names), leaving scrollHeight stale and the last xact's
		// postings cut off — wait an extra frame for layout to actually settle.
		tick().then(() => {
			requestAnimationFrame(() => {
				if (listContainer) listContainer.scrollTop = listContainer.scrollHeight;
			});
		});
	}

	$effect(() => {
		void loadXacts();
		return subscribeXactStore(() => void loadXacts());
	});

	function closeModal() {
		isDeleteAllConfirmationOpen = false;
	}

	async function onDeleteAllClicked() {
		isDeleteAllConfirmationOpen = true;
	}

	async function onDeleteAllConfirmed() {
		closeModal();
		try {
			await (await getXactStore()).clear();
		} catch (e) {
			Notifier.error(e instanceof Error ? e.message : 'Failed to delete the transactions');
			return;
		}
		// Re-parse the full book in the background — keeps the fullLedgerService
		// cache and the "modified" change indicator in sync (same pattern as
		// every other working-set mutation; see doc/architecture.md).
		void reloadLedgerFromOpfs();
		Notifier.success('All transactions in the working set deleted.');
	}

	async function onExportClick() {
		await goto('/export/journal');
	}

	async function onFab() {
		const tx = Xact.create();
		xact.set(tx);
		xactId.set(undefined);
		await goto('/tx');
	}

	async function onRowClick(tx: Xact, id: XactId) {
		xact.set(tx);
		xactId.set(id);
		goto('/xact-actions');
	}
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="Device Journal">
		{#snippet menuItems()}
			<!-- Export -->
			<ToolbarMenuItem text="Export" Icon={FileDownIcon} onclick={onExportClick} />
			<!-- Delete All -->
			<ToolbarMenuItem text="Delete All" onclick={onDeleteAllClicked} Icon={TrashIcon} />
			<ToolbarMenuItem
				text="Import Ledger item"
				Icon={ImportIcon}
				targetNav="/import-ledger-xact"
			/>
			<HelpButton topic="journal" variant="menu-item" />
		{/snippet}
	</Toolbar>

	<section
		class="mx-auto w-full max-w-2xl grow touch-pan-y space-y-2 overflow-y-auto p-1 pb-28"
		bind:this={listContainer}
	>
		{#if storedXacts.length === 0}
			<p>The device journal is empty</p>
		{:else}
			{#each storedXacts as item, i (item.id)}
				{const from = $derived(foreignOrigin(item.origin))}
				<div class="px-1 py-1 {i % 2 === 1 ? 'bg-base-200' : ''}">
					<JournalXactRowAdaptive
						xact={item.xact}
						badge={from}
						badgeTitle="Created on another device"
						onclick={() => onRowClick(item.xact, item.id)}
					/>
				</div>
			{/each}
		{/if}
	</section>

	<Fab onclick={onFab} Icon={PlusIcon} />
</main>

<!-- "Delete All" dialog -->
<input
	type="checkbox"
	id="delete-all-journal-confirmation-modal"
	class="modal-toggle"
	bind:checked={isDeleteAllConfirmationOpen}
/>
<dialog class="modal">
	<div class="modal-box">
		<header class="flex justify-between">
			<h2 class="text-lg font-bold">Confirm Delete</h2>
		</header>
		<article>
			<p class="py-4 opacity-60">Do you want to delete all transactions?</p>
		</article>
		<footer class="flex justify-end gap-4">
			<button type="button" class="btn btn-ghost" onclick={closeModal}>Cancel</button>
			<button
				type="button"
				class="btn btn-primary text-primary-content"
				onclick={onDeleteAllConfirmed}
			>
				OK
			</button>
		</footer>
	</div>
</dialog>
