<script lang="ts">
	/**
	 * The WebDAV sync page with checkboxes and Upload and Download for the selection, as it was before
	 * it got the rows that S3 has (FolderSyncPage.svelte). Not used: kept to go back to. To use it,
	 * let routes/sync/webdav/+page.svelte render only this component.
	 */
	import { onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
	import { getReadyScxStore } from '#lib/services/scxService';
	import { uploadCrdtState, webDavModified } from '#lib/services/webdavDelta';
	import Notifier from '#lib/utils/notifier';
	import { WebDavClient } from '#lib/utils/webdav';
	import SettingsIcon from '@lucide/svelte/icons/settings';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import RefreshCcwIcon from '@lucide/svelte/icons/refresh-ccw';
	import CloudIcon from '@lucide/svelte/icons/cloud';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import YdocDevices from '#lib/components/YdocDevices.svelte';
	import { reloadLedgerFromOpfs } from '#lib/services/ledgerReload';
	import SyncResults from '#lib/components/SyncResults.svelte';
	import { syncFiles } from '#lib/services/folder/files';
	import { openSession, type FileSession, type SyncLine } from '#lib/services/folder/fileSession';
	import { webDavFolder } from '#lib/services/folder/folders';
	import type { SyncDirection } from '#lib/services/folder/syncPlan';
	import { isCleanRun, touchesLedger } from '#lib/services/s3StatusView';

	let includeSettings = $state(false);
	let includeXacts = $state(false);
	let includeScheduled = $state(false);
	let includeFiles = $state(false);
	// The Beancount files report line by line, and leave conflicts and deletions to the user.
	let lines = $state<SyncLine[]>([]);
	let session = $state.raw<FileSession | null>(null);
	let filesBusy = $state(false);
	let overwrite = $state<SyncDirection | null>(null);
	let webdavUrl = $state('');
	let webdavUsername = $state('');
	let webdavPassword = $state('');
	let isUploading = $state(false);
	let isDownloading = $state(false);
	let isCheckingRemote = $state(false);
	let settingsLastModified = $state<Date | null>(null);
	let xactsLastModified = $state<Date | null>(null);
	let scheduledLastModified = $state<Date | null>(null);
	let devicesOpen = $state(false);
	let ydocDevices: YdocDevices | undefined = $state();

	const selection = $derived([includeSettings, includeXacts, includeScheduled, includeFiles]);
	const noneSelected = $derived(!selection.some(Boolean));
	const allSelected = $derived(selection.every(Boolean));
	const someSelected = $derived(selection.some(Boolean));
	let indeterminate = $derived(someSelected && !allSelected);

	function toggleSelectAll() {
		const next = !allSelected;
		includeSettings = next;
		includeXacts = next;
		includeScheduled = next;
		includeFiles = next;
	}

	async function syncBeancount(direction: SyncDirection) {
		filesBusy = true;
		lines = [];
		try {
			session = await openSession(await webDavFolder(client()));
			await syncFiles(session, direction, (line) => {
				lines = [...lines, line];
			});
			if (touchesLedger(lines)) needsReload = true;
			if (lines.some((l) => l.outcome === 'conflict')) overwrite = direction;
			if (isCleanRun(lines)) {
				Notifier.success(`Beancount files ${direction === 'upload' ? 'uploaded' : 'downloaded'}`);
			}
		} catch (err) {
			Notifier.error(`Beancount files: ${(err as Error).message}`);
		} finally {
			filesBusy = false;
		}
	}

	onMount(async () => {
		const saved = await deviceSettings.get<{ url: string; username: string; password: string }>(
			DeviceSettingKeys.webdavSettings
		);
		webdavUrl = saved?.url ?? '';
		webdavUsername = saved?.username ?? '';
		webdavPassword = saved?.password ?? '';
		fetchLastModified();
	});

	async function fetchLastModified() {
		isCheckingRemote = true;
		try {
			if (!webdavUrl) return;
			const modified = await webDavModified(client());
			settingsLastModified = modified.settings;
			xactsLastModified = modified.xacts;
			scheduledLastModified = modified.scx;
		} catch (err) {
			console.warn('[webdav] Could not read the folder', err);
		} finally {
			isCheckingRemote = false;
		}
	}

	async function refreshAll() {
		await Promise.all([fetchLastModified(), ydocDevices?.refresh()]);
	}

	function client() {
		return new WebDavClient(webdavUrl, webdavUsername, webdavPassword);
	}

	async function upload() {
		if (!webdavUrl) {
			Notifier.error('WebDAV URL is not configured');
			return;
		}
		isUploading = true;
		const dav = client();
		try {
			if (includeSettings) {
				const errors = await uploadCrdtState(dav, ['settings']);
				if (errors.length) {
					Notifier.error(`Upload failed for the shared settings: ${errors.join('; ')}`);
				} else Notifier.success('Shared settings uploaded');
			}
			if (includeXacts) {
				const errors = await uploadCrdtState(dav, ['xacts']);
				if (errors.length)
					Notifier.error(`Upload failed for the working set: ${errors.join('; ')}`);
				else Notifier.success('Working set uploaded');
			}
			if (includeScheduled) {
				// Set up (and, on a first launch, migrate) the scheduled transactions first: the upload skips them otherwise.
				await getReadyScxStore();
				const errors = await uploadCrdtState(dav, ['scx']);
				if (errors.length) {
					Notifier.error(`Upload failed for scheduled transactions: ${errors.join('; ')}`);
				} else Notifier.success('Scheduled transactions uploaded');
			}
			if (includeFiles) await syncBeancount('upload');
		} catch (err) {
			Notifier.error('Upload error: ' + (err as Error).message);
		} finally {
			isUploading = false;
			await refreshAll();
		}
	}

	let needsReload = $state(false);
	let isReloading = $state(false);

	async function reloadLedger() {
		isReloading = true;
		try {
			await reloadLedgerFromOpfs();
			needsReload = false;
			Notifier.success('Ledger reloaded');
		} catch (err) {
			Notifier.error('Reload error: ' + (err as Error).message);
		} finally {
			isReloading = false;
		}
	}

	async function download() {
		if (!webdavUrl) {
			Notifier.error('WebDAV URL is not configured');
			return;
		}
		isDownloading = true;
		try {
			// Everything is merged, not overwritten: what the trusted devices uploaded is applied on
			// top of what is here.
			if (includeSettings) await ydocDevices?.mergeTrusted(['settings']);
			if (includeXacts) {
				await ydocDevices?.mergeTrusted(['xacts']);
				needsReload = true;
			}
			if (includeScheduled) await ydocDevices?.mergeTrusted(['scx']);
			if (includeFiles) await syncBeancount('download');
		} catch (err) {
			Notifier.error('Download error: ' + (err as Error).message);
		} finally {
			isDownloading = false;
		}
	}
</script>

{#snippet menuItems()}
	<HelpButton topic="webdav-sync" variant="menu-item" />
{/snippet}

{#snippet actions()}
	<a
		href="/settings/webdav-cfg"
		class="btn btn-ghost btn-sm btn-square"
		aria-label="WebDAV Config"
		title="WebDAV Config"
	>
		<SettingsIcon size={20} />
	</a>
{/snippet}

{#snippet modifiedAt(remoteMod: Date | null)}
	{#if remoteMod}
		<span
			class="text-base-content/50 flex items-center gap-1 text-xs"
			title="Changed in the folder"
		>
			<CloudIcon size={12} class="text-base-content/40" />
			{remoteMod.toLocaleString()}
		</span>
	{/if}
{/snippet}

<Toolbar title="WebDAV Sync" {menuItems} {actions} />

<main class="mx-auto flex w-full max-w-2xl flex-col gap-6 p-4">
	{#if !webdavUrl}
		<section>
			<p>
				Make sure that you
				<a href="/settings/webdav-cfg" class="link link-primary">configure</a> your WebDAV
				connection before you sync.
			</p>
		</section>
	{/if}
	<section class="my-4">
		<div class="mb-3 flex items-center justify-between">
			<h2 class="text-lg font-semibold">Files</h2>
			{#if isCheckingRemote}
				<RefreshCwIcon size={14} class="text-base-content/40 animate-spin" />
			{:else if webdavUrl}
				<button
					class="text-base-content/40 hover:text-base-content/70 flex cursor-pointer items-center gap-1 text-xs"
					onclick={refreshAll}
				>
					<RefreshCwIcon size={12} />
					refresh
				</button>
			{/if}
		</div>
		<div class="flex flex-col gap-3">
			<label class="flex cursor-pointer items-center gap-3">
				<input
					type="checkbox"
					class="checkbox checkbox-primary"
					checked={allSelected}
					bind:indeterminate
					onclick={toggleSelectAll}
				/>
				<span class="text-base-content/60 flex-1 text-sm">Select all</span>
			</label>
			<div class="divider my-0"></div>
			<label class="flex cursor-pointer items-center gap-3">
				<input type="checkbox" class="checkbox checkbox-primary" bind:checked={includeSettings} />
				<span class="flex-1">Shared settings</span>
				{@render modifiedAt(settingsLastModified)}
			</label>
			<label class="flex cursor-pointer items-center gap-3">
				<input type="checkbox" class="checkbox checkbox-primary" bind:checked={includeScheduled} />
				<span class="flex-1">Scheduled transactions</span>
				{@render modifiedAt(scheduledLastModified)}
			</label>
			<div class="flex items-center gap-3">
				<label class="flex flex-1 cursor-pointer items-center gap-3">
					<input type="checkbox" class="checkbox checkbox-primary" bind:checked={includeXacts} />
					<span class="flex-1">Working set</span>
					{@render modifiedAt(xactsLastModified)}
				</label>
				{#if webdavUrl}
					<button
						class="btn btn-xs btn-ghost btn-square"
						aria-label="Show files from all devices"
						aria-expanded={devicesOpen}
						onclick={() => (devicesOpen = !devicesOpen)}
					>
						<ChevronDownIcon size={16} class={devicesOpen ? 'rotate-180' : ''} />
					</button>
				{/if}
			</div>
			{#if webdavUrl}
				<div
					class={[
						'rounded-box bg-base-100 p-3 shadow-sm border border-base-300',
						{ hidden: !devicesOpen }
					]}
				>
					<YdocDevices
						bind:this={ydocDevices}
						url={webdavUrl}
						username={webdavUsername}
						password={webdavPassword}
						onmerged={() => (needsReload = true)}
					/>
				</div>
			{/if}
			<div class="flex items-center gap-3">
				<label class="flex flex-1 cursor-pointer items-center gap-3">
					<input type="checkbox" class="checkbox checkbox-primary" bind:checked={includeFiles} />
					<span class="flex-1">Beancount files</span>
				</label>
				{#if webdavUrl}
					<a href="/sync/webdav/files" class="link text-xs">Review files</a>
				{/if}
			</div>
		</div>
	</section>

	<!-- Primary actions -->
	<section class="flex justify-center gap-3">
		<button
			class="btn btn-primary"
			disabled={noneSelected || isUploading || filesBusy}
			onclick={upload}
		>
			{#if isUploading}<span class="loading loading-spinner loading-sm"></span>{/if}
			Upload
		</button>
		<button
			class="btn btn-outline"
			disabled={noneSelected || isDownloading || filesBusy}
			onclick={download}
		>
			{#if isDownloading}<span class="loading loading-spinner loading-sm"></span>{/if}
			Download
		</button>
	</section>

	<SyncResults
		bind:lines
		bind:busy={filesBusy}
		bind:overwrite
		{session}
		where="folder"
		filesHref="/sync/webdav/files"
	/>

	{#if needsReload}
		<section class="flex justify-center">
			<button class="btn btn-outline" disabled={isReloading} onclick={reloadLedger}>
				{#if isReloading}
					<span class="loading loading-spinner loading-sm"></span>
					Reloading…
				{:else}
					<RefreshCcwIcon size={16} />
					Reload Ledger
				{/if}
			</button>
		</section>
	{/if}
</main>
