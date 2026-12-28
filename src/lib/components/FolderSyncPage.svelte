<script lang="ts">
	/**
	 * The sync page of a channel that keeps files, the same for S3 and WebDAV: Sync now, what waits
	 * to be uploaded, and one row for each kind of data with its status.
	 */
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import SyncResults from '#lib/components/SyncResults.svelte';
	import UploadQueueCard from '#lib/components/UploadQueueCard.svelte';
	import { describeS3Error } from '#lib/services/s3Client';
	import type { SyncDirection } from '#lib/services/folder/syncPlan';
	import * as view from '#lib/services/s3StatusView';
	import type { CompareStatus, ItemKey } from '#lib/services/s3StatusView';
	import { fetchCrdtSyncStatus, runSync } from '#lib/services/folder/crdtSync';
	import { fetchFileSyncStatus, type FileSyncOverview } from '#lib/services/folder/fileCompare';
	import { configuredFolders, loadWebDavSettings } from '#lib/services/folder/folders';
	import { WebDavClient } from '#lib/utils/webdav';
	import type { Folder } from '#lib/services/folder/storage';
	import {
		getLastSync,
		openSession,
		type FileSession,
		type SyncItem,
		type SyncLine
	} from '#lib/services/folder/fileSession';
	import { fetchRemoteOverview, type RemoteOverview } from '#lib/services/folder/overview';
	import { refreshAllWaiting } from '#lib/services/uploadQueue';
	import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';
	import { openRemoteSource } from '#lib/services/source';
	import { pendingSource } from '#lib/services/pendingSource';
	import { syncHub } from '#lib/sync/hub';
	import { syncWithNotice } from '#lib/sync/hubActions';
	import Notifier from '#lib/utils/notifier';
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowLeftRightIcon from '@lucide/svelte/icons/arrow-left-right';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import CheckIcon from '@lucide/svelte/icons/check';
	import CloudDownloadIcon from '@lucide/svelte/icons/cloud-download';
	import CloudUploadIcon from '@lucide/svelte/icons/cloud-upload';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import MonitorSmartphoneIcon from '@lucide/svelte/icons/monitor-smartphone';
	import PackageIcon from '@lucide/svelte/icons/package';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';

	interface Props {
		channel: Folder['channel'];
	}

	let { channel }: Props = $props();

	const label = $derived(channel === 's3' ? 'S3' : 'WebDAV');
	const where = $derived(channel === 's3' ? 'bucket' : 'folder');

	let folder = $state.raw<Folder | null>(null);

	let overview = $state<RemoteOverview | null>(null);
	let lastSync = $state<Date | null>(null);
	let checkingRemote = $state(false);
	let fileStatus = $state<FileSyncOverview | null>(null);
	let crdtStatus = $state<Awaited<ReturnType<typeof fetchCrdtSyncStatus>> | null>(null);
	/** Why this device and the storage could not be compared. */
	let compareError = $state('');
	let browsing = $state(false);

	async function browse() {
		if (!folder) return;
		browsing = true;
		try {
			pendingSource.set(await openRemoteSource(folder));
			await goto('/sync/restore');
		} catch (e) {
			Notifier.error(`Could not open ${where}: ${e instanceof Error ? e.message : e}`);
		} finally {
			browsing = false;
		}
	}

	const statusRows: { label: string; key: keyof RemoteOverview }[] = [
		{ label: 'Shared settings', key: 'settings' },
		{ label: 'Working set', key: 'xacts' },
		{ label: 'Scheduled transactions', key: 'scheduled' },
		{ label: 'Beancount files', key: 'beancount' }
	];

	const describeError = (e: unknown) => (e instanceof Error ? e.message : describeS3Error(e));

	/** Reads what the storage holds, and compares it with this device. */
	async function refreshStatus() {
		if (!folder) return;
		checkingRemote = true;
		compareError = '';
		try {
			// A listing only, so it works without a key.
			[overview] = await Promise.all([fetchRemoteOverview(folder), loadLastSync()]);
			// The comparison decrypts the data, so the storage has to open.
			fileStatus = null;
			crdtStatus = null;
			try {
				[fileStatus, crdtStatus] = await Promise.all([
					fetchFileSyncStatus(folder),
					fetchCrdtSyncStatus(folder)
				]);
			} catch (e) {
				console.warn('[folder-sync] Could not compare with the storage', e);
				compareError = describeError(e);
			}
		} catch (e) {
			Notifier.error(`Could not read the ${where}: ${describeError(e)}`);
		} finally {
			checkingRemote = false;
		}
	}

	async function loadLastSync() {
		if (channel === 's3') {
			lastSync = await getLastSync();
		} else {
			await syncHub.load();
			lastSync = syncHub.snapshotOf(channel).lastSync;
		}
	}

	// Display logic lives in s3StatusView.ts, so it can be tested without storage.
	const compare = $derived<CompareStatus>({ fileStatus, crdtStatus });
	const hasNewerRemote = (key: ItemKey) => view.hasNewerRemote(compare, key);
	const actionsFor = (key: ItemKey) => view.actionsFor(compare, key);
	const gapsFor = (key: ItemKey) => view.gapsFor(compare, key);
	const badgeFor = (key: ItemKey) => view.badgeFor(compare, key);
	const describeItem = (item: RemoteOverview[ItemKey], key: ItemKey) =>
		view.describeItem(item, key, where);

	let compacting = $state(false);

	/** Folds the uploaded changes into a snapshot and deletes what that makes unnecessary. */
	async function compactNow() {
		compacting = true;
		try {
			const dav = await loadWebDavSettings();
			if (!dav?.url) throw new Error('WebDAV is not configured');
			const { compactWebDavNow } = await import('#lib/services/webdavDelta');
			const results = Object.values(
				await compactWebDavNow(new WebDavClient(dav.url, dav.username, dav.password))
			);
			const deleted = results.reduce((n, r) => n + (r?.deleted ?? 0), 0);
			const skipped = results.find((r) => r?.skipped)?.skipped;
			if (skipped) Notifier.error(`Not compacted: ${skipped}`);
			else
				Notifier.success(deleted ? `Compacted: ${deleted} file(s) removed` : 'Nothing to compact');
		} catch (e) {
			Notifier.error(`Compaction failed: ${describeError(e)}`);
		} finally {
			compacting = false;
			void refreshStatus();
		}
	}

	let overwriteDialog = $state<HTMLDialogElement>();
	let overwriteItem = $state<SyncItem | null>(null);

	/** Asks for confirmation when uploading would overwrite newer data in the storage. */
	function requestUpload(item: SyncItem) {
		if (!hasNewerRemote(item)) {
			void run('upload', item);
			return;
		}
		overwriteItem = item;
		overwriteDialog?.showModal();
	}

	let busy = $state(false);
	let lines = $state<SyncLine[]>([]);
	let session = $state.raw<FileSession | null>(null);
	/** Set while asking whether to overwrite the conflicted files; the direction of the run. */
	let overwriteDirection = $state<SyncDirection | null>(null);

	const addLine = (line: SyncLine) => {
		lines = [...lines, line];
	};

	async function syncNow() {
		busy = true;
		lines = [];
		session = null;
		try {
			const result = await syncWithNotice(channel, label, addLine);
			session = result.run?.session ?? null;
		} finally {
			busy = false;
			void refreshStatus();
		}
	}

	async function run(direction: SyncDirection, item: SyncItem) {
		if (!folder) return;
		busy = true;
		lines = [];
		try {
			session = await openSession(folder);
			await runSync(folder, session, direction, [item], addLine);
			if (view.touchesLedger(lines)) void reloadLedgerFromOpfs();
			// Conflicts ask before the losing side is overwritten: the storage on upload, this device on download.
			if (lines.some((l) => l.outcome === 'conflict')) overwriteDirection = direction;
			if (view.isCleanRun(lines)) {
				Notifier.success(direction === 'upload' ? 'Upload complete' : 'Download complete');
			}
		} catch (e) {
			Notifier.error(describeError(e));
		} finally {
			busy = false;
			void refreshAllWaiting();
			void refreshStatus();
		}
	}

	onMount(async () => {
		const found = (await configuredFolders()).find((f) => f.channel === channel);
		if (!found) {
			await goto(`/settings/${channel}-cfg`, { replace: true });
			return;
		}
		folder = found;
		void refreshStatus();
	});
</script>

{#snippet badge(key: keyof RemoteOverview)}
	{const b = $derived(badgeFor(key))}
	{#if b}
		<span class="badge badge-sm badge-soft {b.cls} ml-1 gap-0.5" title={b.text} aria-label={b.text}>
			{#each b.kinds as kind}
				{#if kind === 'up'}
					<ArrowUpIcon size={14} />
				{:else if kind === 'down'}
					<ArrowDownIcon size={14} />
				{:else if kind === 'conflict'}
					<TriangleAlertIcon size={14} />
				{:else}
					<CheckIcon size={14} />
				{/if}
			{/each}
			{#if b.count}<span>{b.count.trim()}</span>{/if}
		</span>
	{/if}
{/snippet}

<main class="flex h-screen flex-col">
	<Toolbar title="{label} Sync">
		{#snippet actions()}
			<a
				href="/settings/{channel}-cfg"
				class="btn btn-ghost btn-sm btn-square"
				aria-label="{label} Config"
				title="{label} Config"
			>
				<SettingsIcon size={20} />
			</a>
		{/snippet}
		{#snippet menuItems()}
			<HelpButton topic={channel === 'webdav' ? 'webdav-sync' : 'sync'} variant="menu-item" />
		{/snippet}
	</Toolbar>
	{#if folder}
		<section class="flex-1 touch-pan-y space-y-4 overflow-y-auto p-4">
			<div class="mx-auto max-w-2xl space-y-3">
				<button
					type="button"
					class="btn btn-primary w-full"
					disabled={busy || syncHub.snapshotOf(channel).busy}
					onclick={syncNow}
				>
					<ArrowLeftRightIcon size={16} class={busy ? 'animate-pulse' : ''} />
					Sync now
				</button>

				<button type="button" class="btn btn-outline w-full" disabled={browsing} onclick={browse}>
					{#if browsing}<span class="loading loading-spinner loading-sm"></span>{/if}
					Browse the current data
				</button>

				<UploadQueueCard {channel} disabled={busy} onuploaded={refreshStatus} />

				<div class="card bg-base-200 shadow-sm">
					<div class="card-body gap-3 p-4">
						<div class="flex items-center justify-between gap-2">
							<h2 class="card-title text-sm">Items</h2>
							{#if checkingRemote}
								<RefreshCwIcon size={14} class="text-base-content/40 animate-spin" />
							{:else}
								<button
									class="text-base-content/40 hover:text-base-content/70 flex cursor-pointer items-center gap-1 text-xs"
									onclick={refreshStatus}
								>
									<RefreshCwIcon size={12} />
									refresh
								</button>
							{/if}
						</div>
						<p class="text-base-content/70 flex items-baseline justify-between gap-3 text-xs">
							<span>Last sync on this device:</span>
							<span class="text-right">{lastSync ? lastSync.toLocaleString() : 'never'}</span>
						</p>
						{#each statusRows as row (row.key)}
							{const act = $derived(actionsFor(row.key))}
							<div
								class="border-base-300 flex items-start gap-3 border-t pt-3 first:border-t-0 first:pt-0"
								data-testid="item-{row.key}"
							>
								<span class="min-w-0 flex-1">
									<span class="block">{row.label} {@render badge(row.key)}</span>
									{#if overview}
										<span class="text-base-content/60 block text-xs">
											{describeItem(overview[row.key], row.key)}
										</span>
									{/if}
									{#if view.heldNoteFor(compare, row.key)}
										<span class="text-warning block text-xs">
											{view.heldNoteFor(compare, row.key)}
										</span>
									{/if}
									{#each gapsFor(row.key) as g (g.deviceId)}
										<span class="text-warning block text-xs">
											Device {g.deviceId.slice(0, 6)}: change {g.expected} is missing from the
											{where}
										</span>
									{/each}
									{#if row.key !== 'beancount'}
										<a href="/sync/{channel}/records?item={row.key}" class="link text-xs">
											Review records
										</a>
										<span class="text-base-content/50 text-xs">
											— preview what a sync would change
										</span>
									{:else}
										<a href="/sync/{channel}/files" class="link text-xs">Review files</a>
										<span class="text-base-content/50 text-xs">
											— compare versions, clear false conflicts
										</span>
									{/if}
								</span>
								<div class="flex shrink-0 gap-1">
									<button
										class="btn btn-sm btn-square btn-outline"
										aria-label="Download {row.label}"
										title="Download"
										disabled={busy || !act.down}
										onclick={() => run('download', row.key as SyncItem)}
									>
										<CloudDownloadIcon class="size-4" />
									</button>
									<button
										class="btn btn-sm btn-square btn-primary"
										aria-label="Upload {row.label}"
										title="Upload"
										disabled={busy || !act.up}
										onclick={() => requestUpload(row.key as SyncItem)}
									>
										<CloudUploadIcon class="size-4" />
									</button>
								</div>
							</div>
						{/each}
						{#if compareError}
							<p class="text-warning text-center text-sm">{compareError}</p>
						{/if}
					</div>
				</div>

				<SyncResults
					bind:lines
					bind:busy
					bind:overwrite={overwriteDirection}
					{session}
					{where}
					filesHref="/sync/{channel}/files"
					onsettled={refreshStatus}
				/>

				<a class="rounded-box bg-base-200 flex items-center gap-3 p-3" href="/sync/devices">
					<MonitorSmartphoneIcon size={20} />
					<span class="min-w-0 flex-1">
						<span class="block text-base font-semibold">Devices</span>
						<span class="block text-xs opacity-70">
							Who uses the {where}, and which devices you trust.
						</span>
					</span>
					<ChevronRightIcon size={16} />
				</a>

				{#if channel === 'webdav'}
					<button
						type="button"
						class="btn btn-ghost btn-sm w-full"
						disabled={busy || compacting}
						title="Fold the uploaded changes into a snapshot and delete those every device has"
						onclick={compactNow}
					>
						<PackageIcon size={14} />
						{compacting ? 'Compacting…' : 'Compact now'}
					</button>
				{/if}
			</div>
		</section>
	{/if}

	<dialog bind:this={overwriteDialog} class="modal">
		<div class="modal-box">
			<h3 class="text-lg font-bold">Overwrite newer data?</h3>
			<p class="py-3 text-sm">
				The {where} has newer data for {statusRows.find((r) => r.key === overwriteItem)?.label} that
				this device has not downloaded.
			</p>
			<p class="text-base-content/70 py-3 text-sm">
				Uploading may overwrite it. Download first to avoid losing changes.
			</p>
			<div class="modal-action">
				<form method="dialog" class="flex gap-2">
					<button class="btn btn-ghost">Cancel</button>
					<button
						class="btn btn-error"
						onclick={() => overwriteItem && run('upload', overwriteItem)}
					>
						Upload anyway
					</button>
				</form>
			</div>
		</div>
		<form method="dialog" class="modal-backdrop"><button aria-label="Close">close</button></form>
	</dialog>
</main>
