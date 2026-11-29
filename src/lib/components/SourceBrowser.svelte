<script lang="ts">
	/**
	 * The browser (doc/backup.md#the-browser): opens a source and shows its three sections' content
	 * and how it differs from this device. Initialize, Partial restore and Full restore all start
	 * here. Device, peers and credentials (file and snapshot sources only) are not handled here: see
	 * `/sync/backup-file` for those, unchanged.
	 */
	import { onMount } from 'svelte';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import RecordChangeRow from '#lib/components/RecordChangeRow.svelte';
	import DestroyStoreDialog from '#lib/components/DestroyStoreDialog.svelte';
	import type { DataSection } from '#lib/services/backup/write';
	import {
		applyFullRestore,
		applyInitialize,
		applyPartialRestore,
		sourceChanges
	} from '#lib/services/restore';
	import type { SourceInfo } from '#lib/services/source';
	import { getReadyScxStore } from '#lib/services/scxService';
	import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
	import type { RecordChange } from '#lib/storage/crdtDocStore';
	import { getXactStore } from '#lib/storage/xactStoreRegistry';
	import type { DocKind } from '#lib/sync/ydocDevices';
	import Notifier from '#lib/utils/notifier';

	let { source, onclose }: { source: SourceInfo; onclose: () => void } = $props();

	const SECTIONS: { key: DataSection; label: string; kind: DocKind }[] = [
		{ key: 'settings', label: 'Shared settings', kind: 'settings' },
		{ key: 'workingSet', label: 'Working set', kind: 'xacts' },
		{ key: 'scx', label: 'Scheduled transactions', kind: 'scx' }
	];

	let section = $state<DataSection>('workingSet');
	let changes = $state<RecordChange<unknown>[]>();
	let selected = $state(new Set<string>());
	let localEmpty = $state(false);
	let loading = $state(false);
	let busy = $state(false);
	let destroyTarget = $state<DocKind | null>(null);

	const hasSection = (s: DataSection) =>
		source.states[s] !== undefined || (s === 'scx' && !!source.scxList);

	const storeOf = (s: DataSection) =>
		s === 'settings' ? getSettingsStore() : s === 'workingSet' ? getXactStore() : getReadyScxStore();

	async function select(next: DataSection) {
		section = next;
		selected = new Set();
		changes = undefined;
		loading = true;
		try {
			[changes, localEmpty] = await Promise.all([
				sourceChanges(next, source),
				(async () => !(await (await storeOf(next)).hasHistory()))()
			]);
		} catch (e) {
			Notifier.error(`Could not compare: ${e instanceof Error ? e.message : e}`);
			changes = [];
		} finally {
			loading = false;
		}
	}

	function toggle(id: string, checked: boolean) {
		const next = new Set(selected);
		if (checked) next.add(id);
		else next.delete(id);
		selected = next;
	}

	async function bringBackSelected() {
		busy = true;
		try {
			const outcome = await applyPartialRestore(section, source, selected);
			Notifier.success(
				`Brought back ${outcome.added} added, ${outcome.changed} changed, ${outcome.deleted} deleted.`
			);
			await select(section);
		} catch (e) {
			Notifier.error(`Could not bring back the selected records: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}

	async function initializeSection() {
		busy = true;
		try {
			await applyInitialize(section, source);
			Notifier.success('Initialized');
			await select(section);
		} catch (e) {
			Notifier.error(`Could not initialize: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}

	async function onDestroyClosed(destroyed: boolean) {
		const target = destroyTarget;
		destroyTarget = null;
		if (!destroyed || !target) return;
		busy = true;
		try {
			await applyFullRestore(section, source);
			Notifier.success('Destroyed, then loaded this source');
			await select(section);
		} catch (e) {
			Notifier.error(`Could not load the source: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}

	onMount(() => void select(section));
</script>

<main class="flex h-screen flex-col">
	<div class="navbar bg-base-200">
		<div class="min-w-0 flex-1">
			<h2 class="truncate text-lg font-semibold">{source.label}</h2>
			{#if source.origin}
				<p class="truncate text-xs opacity-70">
					{#if source.origin.kind === 'unsigned'}
						Not signed: where this comes from is not known.
					{:else if source.origin.kind === 'own'}
						Signed by this device.
					{:else if source.origin.kind === 'trusted'}
						Signed by {source.origin.name ?? 'a trusted device'} ({source.origin.fingerprint}).
					{:else if source.origin.kind === 'read-only'}
						Signed by {source.origin.name ?? 'a device'} ({source.origin.fingerprint}), set to read-only.
					{:else}
						Signed by an unknown device ({source.origin.fingerprint}).
					{/if}
				</p>
			{/if}
		</div>
		<button type="button" class="btn btn-ghost btn-sm" onclick={onclose}>Close</button>
	</div>
	<section class="flex-1 space-y-3 overflow-y-auto touch-pan-y p-4">
		<div class="mx-auto max-w-2xl space-y-3">
			<div role="tablist" class="tabs tabs-box">
				{#each SECTIONS as s (s.key)}
					<button
						role="tab"
						class="tab {section === s.key ? 'tab-active' : ''}"
						class:opacity-50={!hasSection(s.key)}
						onclick={() => select(s.key)}
					>
						{s.label}
					</button>
				{/each}
			</div>

			{#if !hasSection(section)}
				<p class="text-sm opacity-60">This source does not hold this section.</p>
			{:else if section === 'scx' && source.scxList && !source.states.scx}
				<div class="alert alert-warning text-sm">
					<TriangleAlert size={18} />
					<span>
						This is an older list, without history. Bringing back entries is safe. Destroying and
						loading it is not reliable with sync: deleted entries can return and old versions can
						replace newer edits, also on other devices.
					</span>
				</div>
			{/if}

			{#if loading}
				<span class="loading loading-spinner"></span>
			{:else if changes}
				{#if changes.length === 0}
					<p class="text-sm opacity-60">Nothing differs from this device.</p>
				{:else}
					<ul class="space-y-2">
						{#each changes as c (c.id)}
							<RecordChangeRow
								change={c}
								checked={selected.has(c.id)}
								onToggle={(checked) => toggle(c.id, checked)}
							/>
						{/each}
					</ul>
				{/if}

				<div class="flex flex-wrap justify-end gap-2 pt-2">
					{#if localEmpty}
						<button
							type="button"
							class="btn btn-primary btn-sm"
							disabled={busy || changes.length === 0}
							onclick={initializeSection}
						>
							Initialize
						</button>
					{:else}
						<button
							type="button"
							class="btn btn-primary btn-sm"
							disabled={busy || selected.size === 0}
							onclick={bringBackSelected}
						>
							Bring back selected
						</button>
						<button
							type="button"
							class="btn btn-error btn-outline btn-sm"
							disabled={busy}
							onclick={() => (destroyTarget = SECTIONS.find((s) => s.key === section)!.kind)}
						>
							<TriangleAlert size={16} />
							Destroy and load this instead…
						</button>
					{/if}
				</div>
			{/if}
		</div>
	</section>
</main>

{#if destroyTarget}
	<DestroyStoreDialog target={destroyTarget} onclose={onDestroyClosed} />
{/if}
