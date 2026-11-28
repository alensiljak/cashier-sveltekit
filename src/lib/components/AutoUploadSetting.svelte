<script lang="ts">
	/** A channel's automatic upload, and the delay that all channels share. */
	import { onMount } from 'svelte';
	import CloudIcon from '@lucide/svelte/icons/cloud';
	import { deviceSettings, DeviceSettingKeys } from '#lib/settings';
	import {
		DEFAULT_UPLOAD_DELAY_MINUTES,
		isAutoUpload,
		scheduleUpload,
		setAutoUpload,
		uploadDelayMinutes,
		uploadQueue,
		type UploadChannel
	} from '#lib/services/uploadQueue';

	interface Props {
		channel: UploadChannel;
		/** The channel has no connection yet. */
		disabled?: boolean;
	}

	let { channel, disabled = false }: Props = $props();

	const where = $derived(channel === 's3' ? 'the S3 bucket' : 'WebDAV');
	const lastUpload = $derived($uploadQueue[channel].lastUpload);

	let enabled = $state(false);
	let delay = $state(DEFAULT_UPLOAD_DELAY_MINUTES);

	// A stored value outside the list is still offered, so the select shows it.
	const delays = $derived([...new Set([0, 1, 2, 5, 15, 30, 60, delay])].sort((a, b) => a - b));

	onMount(async () => {
		[enabled, delay] = await Promise.all([isAutoUpload(channel), uploadDelayMinutes()]);
	});

	async function toggle() {
		enabled = !enabled;
		await setAutoUpload(channel, enabled);
	}

	async function setDelay(minutes: number) {
		delay = minutes;
		await deviceSettings.set(DeviceSettingKeys.uploadDelayMinutes, minutes);
		// What waits goes by the new delay.
		scheduleUpload();
	}
</script>

<div class="card bg-base-200 shadow-xl">
	<div class="card-body p-4">
		<label class="flex cursor-pointer items-center gap-3">
			<span class="flex-1">
				<span class="font-medium">Upload changes automatically</span>
				<span class="block text-xs text-base-content/50">
					Send changes to the shared settings, the working set and the scheduled transactions to
					{where}
				</span>
			</span>
			<input
				type="checkbox"
				class="toggle toggle-primary bg-transparent bg-none"
				checked={enabled}
				{disabled}
				onclick={toggle}
			/>
		</label>
		<label class="flex items-center gap-3 text-sm">
			<span class="flex-1">
				Time after the last change
				<span class="block text-xs text-base-content/50">The same for S3 and WebDAV</span>
			</span>
			<select
				class="select select-sm w-32"
				value={String(delay)}
				onchange={(e) => setDelay(Number(e.currentTarget.value))}
			>
				{#each delays as minutes (minutes)}
					<option value={String(minutes)}>
						{minutes === 0 ? 'Right away' : minutes === 1 ? '1 minute' : `${minutes} minutes`}
					</option>
				{/each}
			</select>
		</label>
		<p class="text-xs text-base-content/50">
			Changes are also uploaded when you leave the app, when the connection returns and when the app
			starts.
		</p>
		{#if lastUpload}
			<p class="flex items-center gap-1 text-xs text-base-content/50">
				<CloudIcon size={12} />
				Last upload: {lastUpload.toLocaleString()}
			</p>
		{/if}
	</div>
</div>
