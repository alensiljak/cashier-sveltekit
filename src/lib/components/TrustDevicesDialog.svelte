<script lang="ts">
	/**
	 * Offers to trust the devices whose shared settings are in the storage, when none is trusted yet
	 * (see sync/trustRequest.ts).
	 */
	import { get } from 'svelte/store';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import { settingsQuestion } from '#lib/sync/settingsQuestion';
	import { trustAndResume, trustRequest, type TrustRequest } from '#lib/sync/trustRequest';
	import Notifier from '#lib/utils/notifier';

	/** Nothing is ticked to begin with: trusting is for the user to decide. */
	let ticked = $state<Record<string, boolean>>({});
	let busy = $state(false);

	const chosen = $derived(Object.keys(ticked).filter((id) => ticked[id]));

	$effect(() => {
		void $trustRequest;
		ticked = {};
	});

	async function trust(request: TrustRequest) {
		busy = true;
		try {
			await trustAndResume(request, new Set(chosen));
			// When values differ, the question about them says what happens next.
			if (!get(settingsQuestion)) Notifier.success('Trusted. Sync again.');
		} catch (e) {
			Notifier.error(`Could not finish: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}
</script>

{#if $trustRequest}
	{@const request = $trustRequest}
	<div class="modal modal-open" role="dialog" aria-labelledby="trust-devices-title">
		<div class="modal-box flex max-h-[90vh] flex-col gap-3">
			<div class="flex items-start justify-between gap-2">
				<h3 id="trust-devices-title" class="text-lg font-bold">Trust a device first</h3>
				<HelpButton topic="sync" />
			</div>
			<p class="text-sm">
				There are shared settings in {request.source} from devices that are not trusted. Yours are not
				synced until you trust at least one, so that the two can be compared. One may be an earlier
				installation on this device.
			</p>
			<p class="text-warning text-sm">
				Trusting applies to everything: the device's transactions and scheduled transactions are
				merged too. Trust only devices you know, after checking the name and fingerprint.
			</p>
			<ul class="flex-1 space-y-2 overflow-y-auto touch-pan-y">
				{#each request.devices as d (d.deviceId)}
					<li class="bg-base-200 rounded-box p-3">
						<label class="flex items-start gap-2" class:cursor-pointer={!d.readOnly}>
							<input
								type="checkbox"
								class="checkbox checkbox-sm"
								disabled={d.readOnly || busy}
								bind:checked={ticked[d.deviceId]}
							/>
							<span class="min-w-0 flex-1">
								<span class="flex items-baseline text-sm font-medium">
									<DeviceLabel name={d.name} fingerprint={d.fingerprint} />
								</span>
								{#if d.readOnly}
									<span class="block text-xs opacity-70">
										Set to read-only. To sync with it, change that on
										<a
											class="link"
											href="/settings/trusted-devices"
											onclick={() => trustRequest.set(null)}>Trusted Devices</a
										>.
									</span>
								{:else if d.replaces}
									<span class="block text-xs opacity-70">
										Has a new identity. Trusting it replaces your record of {d.replaces.name}.
									</span>
								{:else if !d.publicKey}
									<span class="block text-xs opacity-70">
										Has not published its key, so it cannot be checked.
									</span>
								{/if}
							</span>
						</label>
					</li>
				{/each}
			</ul>
			<div class="modal-action mt-0">
				<button
					type="button"
					class="btn btn-ghost"
					disabled={busy}
					onclick={() => trustRequest.set(null)}
				>
					Later
				</button>
				<button
					type="button"
					class="btn btn-primary"
					disabled={busy || chosen.length === 0}
					onclick={() => trust(request)}
				>
					Trust
				</button>
			</div>
		</div>
	</div>
{/if}
