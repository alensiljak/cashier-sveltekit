<script lang="ts">
	/**
	 * What waits to be uploaded to a channel, with a preview that needs no connection, and
	 * **Upload now** (see services/uploadQueue.ts).
	 */
	import { onMount } from 'svelte';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import { describeRecord } from '#lib/services/crdtRecordDiff';
	import type { WaitingStore } from '#lib/services/folder/crdtSync';
	import {
		DEFAULT_UPLOAD_DELAY_MINUTES,
		flush,
		isAutoUpload,
		refreshWaiting,
		uploadDelayMinutes,
		uploadQueue,
		waitingCount,
		type UploadChannel
	} from '#lib/services/uploadQueue';
	import type { DocKind } from '#lib/sync/ydocDevices';

	interface Props {
		channel: UploadChannel;
		disabled?: boolean;
		/** An upload from here has ended. */
		onuploaded?: () => void;
	}

	let { channel, disabled = false, onuploaded }: Props = $props();

	/** Per store, how many changes the preview lists. */
	const SHOWN = 100;

	const kindLabels: Record<DocKind, string> = {
		settings: 'Shared settings',
		xacts: 'Working set',
		scx: 'Scheduled transactions'
	};
	const actions = {
		add: { text: 'new', cls: 'badge-success' },
		update: { text: 'changed', cls: 'badge-warning' },
		delete: { text: 'deleted', cls: 'badge-error' }
	};

	const queue = $derived($uploadQueue[channel]);
	const count = $derived(waitingCount(queue));

	let auto = $state(false);
	let delay = $state(DEFAULT_UPLOAD_DELAY_MINUTES);

	onMount(async () => {
		[auto, delay] = await Promise.all([isAutoUpload(channel), uploadDelayMinutes()]);
		await refreshWaiting(channel);
	});

	/** A setting is known by its ID, its name; of other deleted records nothing is left to show. */
	function label(kind: DocKind, change: WaitingStore['changes'][number]): string {
		if (change.action !== 'delete') return describeRecord(change.record) || change.id;
		return kind === 'settings' ? `Deleted record: ${change.id}` : 'Deleted record';
	}

	async function uploadNow() {
		await flush(channel, { manual: true });
		onuploaded?.();
	}
</script>

<div class="card bg-base-200 shadow-sm" data-testid="upload-queue">
	<div class="card-body gap-2 p-4">
		<div class="flex items-center gap-2">
			<h2 class="card-title flex-1 text-sm">
				Waiting to upload
				{#if count}<span class="badge badge-warning badge-sm">{count}</span>{/if}
			</h2>
			<button
				type="button"
				class="btn btn-sm {count ? 'btn-primary' : 'btn-neutral'}"
				disabled={disabled || queue.uploading || !count}
				onclick={uploadNow}
			>
				{#if queue.uploading}
					<span class="loading loading-spinner loading-xs"></span>
				{:else}
					<ArrowUpIcon size={14} />
				{/if}
				Upload now
			</button>
		</div>

		{#if !count}
			<p class="text-xs text-base-content/60">Nothing is waiting.</p>
		{:else}
			{#if queue.snapshots.length}
				<p class="text-xs">
					{queue.snapshots.length}
					{queue.snapshots.length === 1 ? 'history snapshot waits' : 'history snapshots wait'}. Only
					<strong>Upload now</strong>
					and <strong>Sync now</strong> upload snapshots.
				</p>
			{/if}
			<details class="text-sm">
				<summary class="cursor-pointer text-xs">Preview</summary>
				{#each queue.waiting as store (store.kind)}
					<h3 class="pt-2 text-xs font-semibold">{kindLabels[store.kind]}</h3>
					{#if store.comparison}
						<p class="text-xs text-base-content/60">
							A device was removed. The next upload checks the storage and sends what it lacks.
						</p>
					{/if}
					{#if store.wholeState}
						<p class="text-xs text-base-content/60">
							Everything is uploaded again, as the data was reset.
						</p>
					{:else if !store.changes.length && !store.comparison}
						<p class="text-xs text-base-content/60">Changes with no record to show.</p>
					{/if}
					<ul class="space-y-1 pt-1">
						{#each store.changes.slice(0, SHOWN) as change (change.id)}
							<li class="rounded-box bg-base-300 flex items-center gap-2 p-2">
								<span class="badge badge-sm badge-soft {actions[change.action].cls}">
									{actions[change.action].text}
								</span>
								<span class="min-w-0 flex-1 truncate">{label(store.kind, change)}</span>
							</li>
						{/each}
					</ul>
					{#if store.changes.length > SHOWN}
						<p class="text-xs text-base-content/60">and {store.changes.length - SHOWN} more</p>
					{/if}
				{/each}
				{#if queue.snapshots.length}
					<h3 class="pt-2 text-xs font-semibold">History snapshots</h3>
					<ul class="space-y-1 pt-1">
						{#each queue.snapshots.slice(0, SHOWN) as createdAt (createdAt)}
							<li class="rounded-box bg-base-300 p-2">{new Date(createdAt).toLocaleString()}</li>
						{/each}
					</ul>
					{#if queue.snapshots.length > SHOWN}
						<p class="text-xs text-base-content/60">and {queue.snapshots.length - SHOWN} more</p>
					{/if}
				{/if}
			</details>
		{/if}

		{#if queue.error}
			<p class="text-error text-xs">The last upload failed: {queue.error}</p>
		{/if}
		<p class="text-xs text-base-content/60">
			{#if !auto}
				Automatic upload is off.
			{:else if delay === 0}
				Uploaded automatically right after a change.
			{:else}
				Uploaded automatically {delay} {delay === 1 ? 'minute' : 'minutes'} after the last change.
			{/if}
			<a class="link" href="/settings/{channel}-cfg">Change</a>
			{#if queue.lastUpload}
				· Last upload from here: {queue.lastUpload.toLocaleString()}
			{/if}
		</p>
	</div>
</div>
