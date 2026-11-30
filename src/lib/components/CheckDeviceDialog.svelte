<script lang="ts">
	/**
	 * Looks at what a listed device has in S3 and WebDAV that is not merged here
	 * (doc/backup.md#looking-at-a-listed-device). It writes nothing, and offers no records to pick.
	 * It is the check made before a device is removed.
	 */
	import { onMount } from 'svelte';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import { checkRemoval, type RemovalCheck } from '#lib/services/removal';
	import type { DocKind } from '#lib/sync/ydocDevices';

	interface Props {
		/** Every ID it has data under. */
		ids: string[];
		name: string;
		fingerprint?: string;
		trusted: boolean;
		onclose: () => void;
	}

	let { ids, name, fingerprint, trusted, onclose }: Props = $props();

	const CHANNELS = { s3: 'S3', webdav: 'WebDAV' };
	const STORES: Record<DocKind, string> = {
		settings: 'Shared settings',
		xacts: 'Working set',
		scx: 'Scheduled transactions'
	};
	const KINDS = Object.keys(STORES) as DocKind[];

	let check = $state.raw<RemovalCheck>();
	/** Why nothing could be looked at. */
	let checkError = $state('');

	const incomplete = $derived(
		!!checkError || !!check?.unchecked.length || check?.storage === false
	);
	const total = $derived(check ? KINDS.reduce((n, kind) => n + check!.unmerged[kind], 0) : 0);

	onMount(async () => {
		try {
			check = await checkRemoval(ids);
		} catch (e) {
			checkError = e instanceof Error ? e.message : String(e);
		}
	});
</script>

<div class="modal modal-open" role="dialog" aria-labelledby="check-device-title">
	<div class="modal-box flex max-h-[90vh] flex-col gap-3 overflow-y-auto touch-pan-y">
		<h3 id="check-device-title" class="text-lg font-bold">Not merged here</h3>
		<p class="flex items-baseline font-medium">
			<DeviceLabel {name} {fingerprint} />
		</p>

		{#if !check && !checkError}
			<p class="flex items-center gap-2 text-sm">
				<span class="loading loading-spinner loading-sm"></span>
				Checking its files in the storage…
			</p>
		{:else}
			{#if incomplete}
				<div class="text-warning text-sm" data-testid="cannot-tell">
					{#if check?.storage === false}
						<p>Cannot tell: there is no S3 or WebDAV storage to check.</p>
					{:else}
						<p>Cannot tell all of it, as not everything could be checked:</p>
						<ul class="list-disc pl-5">
							{#if checkError}<li>{checkError}</li>{/if}
							{#each check?.unchecked ?? [] as u, i (i)}
								<li>{CHANNELS[u.channel]}: {u.message}</li>
							{/each}
						</ul>
					{/if}
				</div>
			{/if}
			<!-- Without any result, zeros would read as "nothing". -->
			{#if check && check.storage && (!incomplete || total > 0)}
				<div class="text-sm" data-testid="unmerged">
					<p>
						{incomplete ? 'Records it changed that were found' : 'Records it changed'}, in its files
						in the storage:
					</p>
					<ul class="list-disc pl-5">
						{#each KINDS as kind (kind)}
							<li>{STORES[kind]}: {check.unmerged[kind]}</li>
						{/each}
					</ul>
				</div>
			{/if}
		{/if}

		<p class="text-xs opacity-70">
			Only changes still in its own files are counted. None does not mean that everything it ever
			had is here. {trusted
				? 'To take them all, sync.'
				: 'To take them all, trust the device and sync.'}
		</p>

		<div class="modal-action mt-0">
			<button type="button" class="btn" onclick={onclose}>Close</button>
		</div>
	</div>
	<button class="modal-backdrop" aria-label="Close" onclick={onclose}></button>
</div>
