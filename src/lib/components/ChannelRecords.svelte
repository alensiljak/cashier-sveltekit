<script lang="ts">
	/** What a sync of a channel would change, record by record. The same for S3 and WebDAV. */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import { describeS3Error } from '#lib/services/s3Client';
	import { describeRecord, fieldDiffs } from '#lib/services/crdtRecordDiff';
	import {
		diagnoseCrdt,
		previewCrdtChanges,
		type CrdtChangePreview,
		type CrdtDiagnostics,
		type CrdtItem,
		type CrdtRecord
	} from '#lib/services/folder/crdtSync';
	import { configuredFolders } from '#lib/services/folder/folders';
	import type { Folder } from '#lib/services/folder/storage';
	import type { RecordChange } from '#lib/storage/crdtDocStore';

	let { channel }: { channel: Folder['channel'] } = $props();

	const where = $derived(channel === 's3' ? 'bucket' : 'folder');
	const items: { key: CrdtItem; label: string }[] = [
		{ key: 'settings', label: 'Shared settings' },
		{ key: 'xacts', label: 'Working set' },
		{ key: 'scheduled', label: 'Scheduled transactions' }
	];

	let folder = $state.raw<Folder | null>(null);
	let item = $state<CrdtItem>('xacts');
	let preview = $state<CrdtChangePreview | null>(null);
	let diagnostics = $state<CrdtDiagnostics | null>(null);
	let loading = $state(false);
	let loadError = $state<string | null>(null);

	async function refresh() {
		if (!folder) return;
		loading = true;
		loadError = null;
		preview = null;
		diagnostics = null;
		try {
			[preview, diagnostics] = await Promise.all([
				previewCrdtChanges(folder, item),
				diagnoseCrdt(folder, item)
			]);
		} catch (e) {
			loadError = e instanceof Error ? e.message : describeS3Error(e);
		} finally {
			loading = false;
		}
	}

	function select(next: CrdtItem) {
		item = next;
		void refresh();
	}

	onMount(async () => {
		const found = (await configuredFolders()).find((f) => f.channel === channel);
		if (!found) {
			await goto(`/settings/${channel}-cfg`, { replace: true });
			return;
		}
		folder = found;
		const requested = new URL(location.href).searchParams.get('item');
		if (items.some((i) => i.key === requested)) item = requested as CrdtItem;
		await refresh();
	});

	const actionClass = { add: 'badge-success', update: 'badge-warning', delete: 'badge-error' };
	const label = (c: RecordChange<CrdtRecord>) => describeRecord(c.after ?? c.before) || c.id;
</script>

{#snippet change(c: RecordChange<CrdtRecord>)}
	<li class="bg-base-300 rounded-box p-2 text-sm">
		<div class="flex items-center gap-2">
			<span class="badge badge-sm badge-soft {actionClass[c.action]}">{c.action}</span>
			<span class="min-w-0 flex-1 truncate">{label(c)}</span>
		</div>
		<dl class="mt-1 grid grid-cols-[auto_1fr] gap-x-2 font-mono text-xs">
			{#each fieldDiffs(c.before, c.after) as f (f.field)}
				<dt class="text-base-content/60">{f.field}</dt>
				<dd class="break-all">
					{#if f.before !== undefined}<span class="text-error line-through">{f.before}</span>{/if}
					{#if f.before !== undefined && f.after !== undefined}
						→
					{/if}
					{#if f.after !== undefined}<span class="text-success">{f.after}</span>{/if}
				</dd>
			{/each}
		</dl>
	</li>
{/snippet}

<main class="flex h-screen flex-col">
	<Toolbar title="Review Records">
		{#snippet actions()}
			<button
				class="btn btn-ghost btn-sm btn-square"
				aria-label="Refresh"
				disabled={loading}
				onclick={refresh}
			>
				<RefreshCwIcon size={20} class={loading ? 'animate-spin' : ''} />
			</button>
		{/snippet}
	</Toolbar>
	<section class="flex-1 touch-pan-y space-y-3 overflow-y-auto p-4">
		<div class="mx-auto max-w-2xl space-y-3">
			<div role="tablist" class="tabs tabs-box">
				{#each items as i (i.key)}
					<button
						role="tab"
						class="tab {item === i.key ? 'tab-active' : ''}"
						onclick={() => select(i.key)}
					>
						{i.label}
					</button>
				{/each}
			</div>
			<p class="text-base-content/60 text-xs">
				A preview only: nothing is downloaded, uploaded or merged here. "Old → new" is the record as
				it is now, and as it would be afterwards.
				{#if item === 'settings'}
					Settings that were set up separately are not merged before you choose between the values
					that differ, so the outcome can differ from this preview.
				{/if}
			</p>

			{#if loadError}
				<p class="text-error text-sm">{loadError}</p>
			{:else if loading}
				<span class="loading loading-spinner"></span>
			{:else if preview}
				<div class="card bg-base-200 shadow-sm">
					<div class="card-body gap-2 p-4">
						<h2 class="card-title text-sm">
							<ArrowDownIcon size={16} /> Download: changes on this device
						</h2>
						{#each preview.download as d (d.key)}
							<h3 class="text-xs font-semibold">
								{d.name ?? `Device ${d.deviceId?.slice(0, 6)}`}
								{#if d.ignored}<span class="badge badge-neutral badge-sm">{d.ignored}</span>{/if}
							</h3>
							{#if !d.ignored}
								{#if d.changes.length}
									<ul class="space-y-2">
										{#each d.changes as c (c.id)}{@render change(c)}{/each}
									</ul>
								{:else}
									<p class="text-base-content/60 text-xs">Nothing new.</p>
								{/if}
							{/if}
						{:else}
							<p class="text-base-content/60 text-xs">No other device has uploaded yet.</p>
						{/each}
					</div>
				</div>

				<div class="card bg-base-200 shadow-sm">
					<div class="card-body gap-2 p-4">
						<h2 class="card-title text-sm">
							<ArrowUpIcon size={16} /> Upload: changes for other devices
						</h2>
						{#if preview.upload.length}
							<ul class="space-y-2">
								{#each preview.upload as c (c.id)}{@render change(c)}{/each}
							</ul>
						{:else}
							<p class="text-base-content/60 text-xs">Nothing new.</p>
						{/if}
					</div>
				</div>
				{#if diagnostics}
					<div class="card bg-base-200 shadow-sm">
						<div class="card-body gap-2 p-4">
							<h2 class="card-title text-sm">Why the sync arrows show</h2>
							<p class="text-base-content/60 text-xs">
								The arrows show record changes. This is the lower level, the Yjs clocks per client,
								for troubleshooting. This device: {diagnostics.localClients} clients, reset id
								{diagnostics.localResetId || 'none'}.
							</p>
							{#each diagnostics.files as f (f.key)}
								<div class="text-xs">
									<div class="font-semibold break-all">
										{f.own ? 'This device' : (f.name ?? f.key)}
										{#if f.ignored}
											<span class="badge badge-neutral badge-sm">{f.ignored}</span>
										{/if}
										{#if f.retiredOps}
											<span class="badge badge-warning badge-sm">
												pre-reset operations: skipped by merge
											</span>
										{/if}
									</div>
									<div class="text-base-content/60">
										reset id {f.resetId || 'none'} · {f.structCount} structs
									</div>
									{#if f.retiredHits.length}
										<ul class="text-warning font-mono">
											{#each f.retiredHits as h (h.client + ':' + h.clock)}
												<li>
													retired: client {h.client} clock {h.clock} &lt; {h.limit} ({h.kind})
												</li>
											{/each}
										</ul>
									{/if}
									{#if f.ahead.length}
										<ul class="font-mono">
											{#each f.ahead as a (a.client)}
												<li>client {a.client}: file {a.theirs}, here {a.ours}</li>
											{/each}
										</ul>
									{:else}
										<div class="text-base-content/60">Nothing ahead of this device.</div>
									{/if}
								</div>
							{/each}
							{#if diagnostics.uploadAhead.length}
								<div class="text-xs font-semibold">Ahead of the {where} (upload):</div>
								<ul class="font-mono text-xs">
									{#each diagnostics.uploadAhead as a (a.client)}
										<li>client {a.client}: here {a.ours}, {where} {a.bucket}</li>
									{/each}
								</ul>
							{/if}
						</div>
					</div>
				{/if}
			{/if}
		</div>
	</section>
</main>
