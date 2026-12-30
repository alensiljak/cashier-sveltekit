<script lang="ts">
	/**
	 * The browser (doc/backup.md#the-browser): opens a source and shows its three sections' content
	 * and how it differs from this device. Initialize, Partial restore and Full restore all start
	 * here, as does the restore of a file's This device and credentials. A device without data can
	 * load everything at once.
	 */
	import { onMount } from 'svelte';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import RecordChangeRow from '#lib/components/RecordChangeRow.svelte';
	import DestroyStoreDialog from '#lib/components/DestroyStoreDialog.svelte';
	import FileOriginNotice from '#lib/components/FileOriginNotice.svelte';
	import RestoreSelection from '#lib/components/RestoreSelection.svelte';
	import { ALL_SECTIONS, needsWarning, type BackupSection } from '#lib/services/backup';
	import type { RestoreResult } from '#lib/services/backup';
	import { describeRestore } from '#lib/services/restoreReport';
	import type { DataSection } from '#lib/services/backup/write';
	import {
		applyDeviceRestore,
		applyFullRestore,
		applyInitialize,
		applyInitializeAll,
		deviceHasNoData,
		applyPartialRestore,
		sourceChanges
	} from '#lib/services/restore';
	import { heldSections, holdsSection, type SourceInfo } from '#lib/services/sourceInfo';
	import { getReadyScxStore } from '#lib/services/scxService';
	import { getSettingsStore } from '#lib/storage/settingsStoreRegistry';
	import type { RecordChange } from '#lib/storage/crdtDocStore';
	import { getXactStore } from '#lib/storage/xactStoreRegistry';
	import type { DocKind } from '#lib/sync/ydocDevices';
	import Notifier from '#lib/utils/notifier';

	let { source, onclose }: { source: SourceInfo; onclose: () => void } = $props();

	/**
	 * A plain (non-reactive) copy of the source for restore operations. Svelte 5 wraps props in
	 * deep reactive proxies, and IndexedDB's structured clone cannot clone Proxy objects —
	 * passing the proxied source to a restore would fail with a DataCloneError on nested
	 * objects (e.g. a peer's legacyIds or a revocation's record).
	 */
	const plainSource = $derived($state.snapshot(source) as SourceInfo);

	const SECTIONS: { key: DataSection; label: string; kind: DocKind }[] = [
		{ key: 'settings', label: 'Shared settings', kind: 'settings' },
		{ key: 'workingSet', label: 'Working set', kind: 'xacts' },
		{ key: 'scx', label: 'Scheduled transactions', kind: 'scx' }
	];

	const DEVICE_SECTIONS: BackupSection[] = ['device', 'credentials'];
	/** A file has a tab for This device and the credentials, which no other source holds. */
	const hasDeviceTab = $derived(
		source.kind === 'file' || heldSections(source).some((s) => DEVICE_SECTIONS.includes(s))
	);

	let tab = $state<DataSection | 'device'>('workingSet');
	let section = $state<DataSection>('workingSet');
	/** Nothing was ever in any of the synced stores, so everything can be loaded at once. */
	let noData = $state(false);
	/** What was said after loading several sections at once. */
	let report = $state<string[]>([]);
	let changes = $state<RecordChange<unknown>[]>();
	let selected = $state(new Set<string>());
	let localEmpty = $state(false);
	let loading = $state(false);
	let busy = $state(false);
	let destroyTarget = $state<DocKind | null>(null);
	/** The user chose to restore from a source although its origin is not verified. */
	let originAccepted = $state(false);
	/** Nothing may be written before the warning of an unverified origin is accepted. */
	const blocked = $derived(!!source.origin && needsWarning(source.origin) && !originAccepted);
	/** A record that only this device has is not part of "all": records added since then stay. */
	const selectable = $derived((changes ?? []).filter((c) => c.action !== 'delete'));
	const allSelected = $derived(
		selectable.length > 0 && selectable.every((c) => selected.has(c.id))
	);

	function selectAll(checked: boolean) {
		const next = new Set(selected);
		for (const c of selectable) {
			if (checked) next.add(c.id);
			else next.delete(c.id);
		}
		selected = next;
	}

	const storeOf = (s: DataSection) =>
		s === 'settings'
			? getSettingsStore()
			: s === 'workingSet'
				? getXactStore()
				: getReadyScxStore();

	async function select(next: DataSection) {
		tab = section = next;
		selected = new Set();
		changes = undefined;
		loading = true;
		try {
			const [found, empty] = await Promise.all([
				sourceChanges(next, plainSource),
				(async () => !(await (await storeOf(next)).hasHistory()))()
			]);
			// Another tab may have been chosen meanwhile.
			if (section !== next) return;
			changes = found;
			localEmpty = empty;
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
			const outcome = await applyPartialRestore(section, plainSource, selected);
			Notifier.success(
				`Brought back ${outcome.added} added, ${outcome.changed} changed, ${outcome.deleted} deleted.`
			);
			await select(section);
		} catch (e) {
			Notifier.error(
				`Could not bring back the selected records: ${e instanceof Error ? e.message : e}`
			);
		} finally {
			busy = false;
		}
	}

	async function initializeSection() {
		busy = true;
		try {
			await applyInitialize(section, plainSource);
			Notifier.success('Initialized');
			await refresh();
		} catch (e) {
			Notifier.error(`Could not initialize: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}

	async function onDestroyClosed(destroyed: boolean) {
		destroyTarget = null;
		if (destroyed) await refresh();
	}

	/** Looks again at what is on this device, after something was written. */
	async function refresh() {
		noData = await deviceHasNoData();
		await select(section);
	}

	/** Loads several sections at once, and says what that did. */
	async function runSelection(load: () => Promise<RestoreResult>) {
		busy = true;
		report = [];
		try {
			const result = await load();
			report = describeRestore(result, plainSource.full?.peers?.peers.length);
			if (result.restored.length === 0) Notifier.error('Nothing was restored');
			else Notifier.success('Restored');
		} catch (e) {
			Notifier.error(`Could not restore: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
			const shown = tab;
			await refresh();
			tab = shown;
		}
	}

	onMount(() => void refresh());
</script>

<main class="flex h-screen flex-col">
	<div class="navbar bg-base-200">
		<div class="min-w-0 flex-1">
			<h2 class="truncate text-lg font-semibold">{source.label}</h2>
			{#if source.file && source.full}
				<p class="text-xs opacity-60">
					Backup format {source.full.version},
					{source.file.compressed ? 'compressed' : 'not compressed'},
					{source.file.encrypted ? 'encrypted' : 'not encrypted'},
					{source.full.openSecrets
						? 'with encrypted credentials'
						: source.full.fileCredentials
							? 'with credentials'
							: 'without credentials'}
				</p>
			{/if}
		</div>
		<button type="button" class="btn btn-ghost btn-sm" onclick={onclose}>Close</button>
	</div>
	<section class="flex-1 touch-pan-y space-y-3 overflow-y-auto p-4">
		<div class="mx-auto max-w-2xl space-y-3">
			{#if source.origin}
				<FileOriginNotice
					origin={source.origin}
					openedWithSecurityKey={source.file?.openedWithSecurityKey}
					bind:accepted={originAccepted}
				/>
			{/if}

			{#if report.length > 0}
				<div
					class="alert alert-info flex flex-col items-start text-sm"
					data-testid="restore-report"
				>
					{#each report as line (line)}
						<p>{line}</p>
					{/each}
				</div>
			{/if}

			{#if noData && heldSections(source).length > 0}
				<p class="text-sm">
					This device has no data yet. Load everything you tick at once, or look at one part at a
					time below.
				</p>
				<RestoreSelection
					{source}
					sections={hasDeviceTab ? ALL_SECTIONS : SECTIONS.map((s) => s.key)}
					label="Initialize all"
					action="Initialize all"
					disabled={busy || blocked}
					onrun={(chosen, passphrase) =>
						runSelection(() => applyInitializeAll(plainSource, chosen, passphrase))
					}
				/>
				<div class="divider"></div>
			{/if}

			<div role="tablist" class="tabs tabs-box">
				{#each SECTIONS as s (s.key)}
					<button
						role="tab"
						class={[
							'tab',
							tab === s.key ? 'tab-active' : '',
							{ 'opacity-50': !holdsSection(source, s.key) }
						]}
						onclick={() => select(s.key)}
					>
						{s.label}
					</button>
				{/each}
				{#if hasDeviceTab}
					<button
						role="tab"
						class={[
							'tab',
							tab === 'device' ? 'tab-active' : '',
							{ 'opacity-50': !heldSections(source).some((s) => DEVICE_SECTIONS.includes(s)) }
						]}
						onclick={() => (tab = 'device')}
					>
						This device and credentials
					</button>
				{/if}
			</div>

			{#if tab === 'device'}
				<p class="text-sm opacity-70">
					These are not compared record by record. Device settings, connections and keys in the file
					overwrite those here, and trusted devices are added. Nothing is deleted.
				</p>
				<RestoreSelection
					{source}
					sections={DEVICE_SECTIONS}
					label="This device and credentials"
					action="Restore"
					disabled={busy || blocked}
					onrun={(chosen, passphrase) =>
						runSelection(() => applyDeviceRestore(plainSource, chosen, passphrase))
					}
				/>
			{:else}
				{#if !holdsSection(source, section)}
					<p class="text-sm opacity-60">This source does not hold this section.</p>
				{:else if section === 'scx' && source.scxList && !source.states.scx}
					<div class="alert alert-warning text-sm">
						<TriangleAlert size={18} />
						<span>
							This is an older list, without history. Entries you bring back count as new changes.
							Destroying and loading it is not reliable with sync: deleted entries can return and
							old versions can replace newer edits, also on other devices.
						</span>
					</div>
				{/if}

				{#if !holdsSection(source, section)}
					<!-- Nothing to compare, and nothing to load. -->
				{:else if loading}
					<span class="loading loading-spinner"></span>
				{:else if changes}
					{#if changes.length === 0}
						<p class="text-sm opacity-60">Nothing differs from this device.</p>
					{:else}
						{#if !localEmpty && selectable.length > 0}
							<label class="flex cursor-pointer items-center gap-2 px-2 text-sm">
								<input
									type="checkbox"
									class="checkbox checkbox-sm"
									checked={allSelected}
									onchange={(e) => selectAll(e.currentTarget.checked)}
								/>
								Select all added and changed
							</label>
						{/if}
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
								disabled={busy || blocked || changes.length === 0}
								onclick={initializeSection}
							>
								Initialize
							</button>
						{:else}
							<button
								type="button"
								class="btn btn-primary btn-sm"
								disabled={busy || blocked || selected.size === 0}
								onclick={bringBackSelected}
							>
								Bring back selected
							</button>
							<button
								type="button"
								class="btn btn-error btn-outline btn-sm"
								disabled={busy || blocked}
								onclick={() => (destroyTarget = SECTIONS.find((s) => s.key === section)!.kind)}
							>
								<TriangleAlert size={16} />
								Destroy and load this instead…
							</button>
						{/if}
					</div>
				{/if}
			{/if}
		</div>
	</section>
</main>

{#if destroyTarget}
	<DestroyStoreDialog
		target={destroyTarget}
		replace={() => applyFullRestore(section, plainSource)}
		onclose={onDestroyClosed}
	/>
{/if}
