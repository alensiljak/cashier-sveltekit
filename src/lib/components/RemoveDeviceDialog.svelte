<script lang="ts">
	/**
	 * Confirms removing a device (doc/backup.md#removing-a-device): says what would be lost, asks
	 * for the security key, and removes it.
	 */
	import { onMount } from 'svelte';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import SecurityKeyDialog from '#lib/components/SecurityKeyDialog.svelte';
	import { checkRemoval, removeDevice, type RemovalCheck } from '#lib/services/removal';
	import type { DocKind } from '#lib/sync/ydocDevices';
	import Notifier from '#lib/utils/notifier';

	interface Props {
		deviceId: string;
		/** Every ID it has data under. */
		ids: string[];
		name: string;
		fingerprint?: string;
		/** The dialog is done; `removed` when the device was removed. */
		onclose: (removed: boolean) => void;
	}

	let { deviceId, ids, name, fingerprint, onclose }: Props = $props();

	const CHANNELS = { s3: 'S3', webdav: 'WebDAV' };
	const STORES: Record<DocKind, string> = {
		settings: 'Shared settings',
		xacts: 'Working set',
		scx: 'Scheduled transactions'
	};

	let check = $state.raw<RemovalCheck>();
	/** Why nothing could be looked at. */
	let checkError = $state('');
	let askingKey = $state(false);
	let busy = $state(false);
	let error = $state('');

	const unmerged = $derived(
		check ? (Object.keys(STORES) as DocKind[]).filter((kind) => check!.unmerged[kind] > 0) : []
	);
	const incomplete = $derived(
		!!checkError || !!check?.unchecked.length || check?.storage === false
	);

	const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

	onMount(async () => {
		try {
			check = await checkRemoval(ids);
		} catch (e) {
			checkError = message(e);
		}
	});

	async function onKey(key: string | undefined) {
		askingKey = false;
		if (key === undefined) return;
		busy = true;
		error = '';
		try {
			const failures = await removeDevice(deviceId, ids);
			if (failures.length) {
				const where = [...new Set(failures.map((f) => CHANNELS[f.channel]))].join(' and ');
				Notifier.warning(`${name} removed. Deleting its data from ${where} is still pending.`);
			} else {
				Notifier.success(`${name} removed`);
			}
			onclose(true);
		} catch (e) {
			error = message(e);
		} finally {
			busy = false;
		}
	}
</script>

<div class="modal modal-open" role="dialog" aria-labelledby="remove-device-title">
	<div class="modal-box flex max-h-[90vh] flex-col gap-3 overflow-y-auto touch-pan-y">
		<h3 id="remove-device-title" class="text-lg font-bold">Remove this device?</h3>
		<p class="flex items-baseline font-medium">
			<DeviceLabel {name} {fingerprint} />
		</p>
		<p class="text-sm">
			It stops syncing with this device and with the others that hear of the removal. Its data in S3
			and WebDAV is deleted without being merged. Records already merged elsewhere stay.
		</p>

		{#if !check && !checkError}
			<p class="flex items-center gap-2 text-sm">
				<span class="loading loading-spinner loading-sm"></span>
				Checking what is not merged…
			</p>
		{:else}
			{#if unmerged.length && check}
				<div class="text-warning text-sm" data-testid="unmerged">
					<p>Not merged here, and lost unless another device has merged them:</p>
					<ul class="list-disc pl-5">
						{#each unmerged as kind (kind)}
							<li>{STORES[kind]}: {check.unmerged[kind]}</li>
						{/each}
					</ul>
				</div>
			{:else if !incomplete}
				<p class="text-sm">Everything it uploaded is merged here.</p>
			{/if}
			{#if check?.snapshots}
				<p class="text-warning text-sm">
					Its history snapshots are deleted too: {check.snapshots}.
				</p>
			{:else}
				<p class="text-sm">Any history snapshots it has in the storage are deleted too.</p>
			{/if}
			{#if incomplete}
				<div class="text-warning text-sm" data-testid="unchecked">
					{#if check?.storage === false}
						<p>
							There is no S3 or WebDAV storage to check. Whether it has records that are not merged
							here cannot be told.
						</p>
					{:else}
						<p>Not everything could be checked, so it may have more that is not merged:</p>
						<ul class="list-disc pl-5">
							{#if checkError}<li>{checkError}</li>{/if}
							{#each check?.unchecked ?? [] as u, i (i)}
								<li>{CHANNELS[u.channel]}: {u.message}</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/if}
		{/if}

		<p class="text-xs opacity-70">
			It keeps the data it has. If it was lost or stolen, also change the storage credentials, and
			your security key, if it holds them.
		</p>
		{#if error}<p class="text-error text-sm">{error}</p>{/if}

		<div class="modal-action mt-0">
			<button type="button" class="btn btn-ghost" disabled={busy} onclick={() => onclose(false)}>
				Cancel
			</button>
			<button
				type="button"
				class="btn btn-error"
				disabled={busy || (!check && !checkError)}
				onclick={() => (askingKey = true)}
			>
				{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
				Remove
			</button>
		</div>
	</div>
</div>

{#if askingKey}
	<SecurityKeyDialog purpose="remove a device" onclose={onKey} />
{/if}
