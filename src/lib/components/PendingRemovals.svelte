<script lang="ts">
	/**
	 * The removed devices whose data is still to be deleted from S3 or WebDAV, with trying again and
	 * giving up.
	 */
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import {
		dismissPendingRemoval,
		retryPendingRemovals,
		type PendingCleanUp
	} from '#lib/services/removal';
	import Notifier from '#lib/utils/notifier';

	interface Props {
		pending: PendingCleanUp[];
		/** Something was tried or given up: the list is to be read again. */
		onchange: () => void;
	}

	let { pending, onchange }: Props = $props();

	const CHANNELS = { s3: 'S3', webdav: 'WebDAV' };

	let busy = $state(false);
	let givingUp = $state.raw<PendingCleanUp | null>(null);

	const nameOf = (p: PendingCleanUp) => p.name || `Device ${p.device.slice(0, 6)}`;

	async function retry() {
		busy = true;
		try {
			const failures = await retryPendingRemovals();
			for (const f of failures) Notifier.error(`${CHANNELS[f.channel]}: ${f.message}`);
		} finally {
			busy = false;
			onchange();
		}
	}

	async function giveUp() {
		if (!givingUp) return;
		const { device } = givingUp;
		givingUp = null;
		await dismissPendingRemoval(device);
		onchange();
	}
</script>

{#if pending.length}
	<div class="card bg-base-200 shadow-sm" data-testid="pending-removals">
		<div class="card-body gap-3 p-4">
			<h2 class="card-title text-sm">Data still to delete</h2>
			<p class="text-xs opacity-70">
				These devices are removed. Deleting their data is tried again by Sync now and by uploads.
			</p>
			<ul class="space-y-2">
				{#each pending as p (p.device)}
					<li class="flex items-start justify-between gap-2">
						<div class="min-w-0">
							<p class="flex items-baseline text-sm font-medium">
								<DeviceLabel name={nameOf(p)} fingerprint={p.fingerprint} />
							</p>
							{#each p.folders as f (f.id)}
								<p class="text-xs opacity-70">
									{CHANNELS[f.channel]}: {f.configured
										? 'pending'
										: 'this device no longer has that connection'}
								</p>
							{/each}
						</div>
						<button type="button" class="btn btn-ghost btn-sm" onclick={() => (givingUp = p)}>
							Stop trying
						</button>
					</li>
				{/each}
			</ul>
			<div class="card-actions justify-end">
				<button type="button" class="btn btn-sm" disabled={busy} onclick={retry}>
					{#if busy}<span class="loading loading-spinner loading-sm"></span>{/if}
					Try again
				</button>
			</div>
		</div>
	</div>
{/if}

{#if givingUp}
	<div class="modal modal-open" role="dialog" aria-labelledby="stop-trying-title">
		<div class="modal-box">
			<h3 id="stop-trying-title" class="text-lg font-bold">Stop trying?</h3>
			<p class="py-3 text-sm">
				<strong>{nameOf(givingUp)}</strong> stays removed. What is left of its data stays in the storage.
			</p>
			<div class="modal-action">
				<button type="button" class="btn btn-ghost" onclick={() => (givingUp = null)}>
					Cancel
				</button>
				<button type="button" class="btn btn-error" onclick={giveUp}>Stop trying</button>
			</div>
		</div>
	</div>
{/if}
