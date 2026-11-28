<script lang="ts">
	import FolderSyncPage from '#lib/components/FolderSyncPage.svelte';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import { loadS3Config, type S3Config } from '#lib/services/s3Config';
	import { listBucketDevices, type BucketDevice } from '#lib/services/s3Status';
	import { trustDevice } from '#lib/sync/ydocDevices';
	import Notifier from '#lib/utils/notifier';
	import UserCheckIcon from '@lucide/svelte/icons/user-check';

	let cfg = $state<S3Config | null>(null);
	let devices = $state<BucketDevice[]>([]);

	let trusting = $state<BucketDevice | null>(null);
	let trustName = $state('');

	async function refreshDevices() {
		cfg = await loadS3Config();
		if (cfg) devices = await listBucketDevices(cfg);
	}

	function startTrust(d: BucketDevice) {
		trusting = d;
		trustName = d.replaces?.name ?? d.announcedName ?? `Device ${d.deviceId.slice(0, 6)}`;
	}

	async function confirmTrust() {
		if (!trusting) return;
		const d = trusting;
		trusting = null;
		try {
			// With the key from its device record, the trusted device is a checked one.
			await trustDevice(d.deviceId, trustName, d.publicKey, d.previousId);
			Notifier.success(d.replaces ? 'Device replaced' : 'Device trusted');
		} catch (e) {
			Notifier.error((e as Error).message);
		}
		await refreshDevices();
	}
</script>

{#snippet devicesCard()}
	{#if cfg}
		<div class="card bg-base-200 shadow-sm">
			<div class="card-body gap-3 p-4">
				<div class="flex items-center justify-between gap-2">
					<h2 class="card-title text-sm">Devices</h2>
					<a href="/settings/trusted-devices" class="link text-xs">Manage trusted devices</a>
				</div>
				<span class="font-mono text-xs text-base-content/60">
					{cfg.bucket}{cfg.prefix ? '/' + cfg.prefix : ''}
				</span>
				{#if devices.length === 0}
					<p class="text-xs text-base-content/50">No other device has uploaded yet.</p>
				{:else}
					<ul class="space-y-2">
						{#each devices as d (d.deviceId)}
							<li class="bg-base-300 rounded-box flex items-center gap-2 p-3">
								<div class="min-w-0 flex-1">
									<div class="flex items-center gap-2 text-sm">
										<span class="flex min-w-0 items-baseline font-medium">
											<DeviceLabel
												name={d.name ?? d.announcedName ?? `Device ${d.deviceId.slice(0, 6)}`}
												fingerprint={d.fingerprint}
											/>
										</span>
										{#if !d.trusted}
											<span class="badge badge-warning badge-sm">not trusted</span>
										{:else if d.readOnly}
											<span class="badge badge-neutral badge-sm">read-only</span>
										{:else}
											<span class="badge badge-success badge-sm">trusted</span>
										{/if}
									</div>
									<div class="text-xs text-base-content/50">
										{#if d.lastModified}Updated {d.lastModified.toLocaleString()}{/if}
									</div>
								</div>
								{#if !d.trusted}
									<button class="btn btn-xs btn-outline" onclick={() => startTrust(d)}>
										<UserCheckIcon size={12} />
										{d.replaces ? 'Replace' : 'Trust'}
									</button>
								{/if}
							</li>
						{/each}
					</ul>
					<p class="text-xs text-base-content/50">
						Data is merged only from trusted devices. If other devices have uploaded shared
						settings, trust at least one of them, or yours are not synced.
					</p>
				{/if}
			</div>
		</div>
	{/if}
{/snippet}

<FolderSyncPage channel="s3" devices={devicesCard} onrefresh={refreshDevices} />

{#if trusting}
	<div class="modal modal-open">
		<div class="modal-box">
			<h3 class="text-lg font-bold">
				{trusting.replaces ? 'Replace trusted device' : 'Trust device'}
			</h3>
			{#if trusting.replaces}
				<p class="py-2 text-sm">
					This device says it is <strong>{trusting.replaces.name}</strong>, which you trust
					already, and has a new identity. If the name and fingerprint below are right, trusting
					it replaces that record.
				</p>
			{:else}
				<p class="py-2 text-sm">
					Records from this device will be merged into your working set.
				</p>
			{/if}
			<p class="pb-2 text-sm">
				<span class="flex items-baseline">
					<DeviceLabel
						name={trusting.announcedName ?? trusting.name ?? 'Unnamed device'}
						fingerprint={trusting.fingerprint}
					/>
				</span>
				{#if !trusting.publicKey}
					<span class="text-base-content/60 text-xs">
						This device has not published its key (an older app version), so it cannot be checked.
					</span>
				{/if}
			</p>
			<input
				class="input input-bordered w-full"
				bind:value={trustName}
				aria-label="Device name"
			/>
			<div class="modal-action">
				<button class="btn btn-ghost" onclick={() => (trusting = null)}>Cancel</button>
				<button class="btn btn-primary" onclick={confirmTrust}>Trust</button>
			</div>
		</div>
		<button class="modal-backdrop" aria-label="Close" onclick={() => (trusting = null)}></button>
	</div>
{/if}
