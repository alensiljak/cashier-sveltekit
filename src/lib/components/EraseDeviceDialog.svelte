<script lang="ts">
	/**
	 * "A forgotten key cannot be recovered. The device can be erased, credentials included, and
	 * set up again." (doc/backup.md#security-key) Deletes every device setting: the security key
	 * and its hash, the WebDAV/S3/proxy connections, and the other device-only settings. Does not
	 * touch the shared settings or the transaction stores.
	 */
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { eraseDevice } from '#lib/services/eraseDevice';
	import Notifier from '#lib/utils/notifier';

	interface Props {
		onclose: (erased: boolean) => void;
	}

	let { onclose }: Props = $props();

	let confirmed = $state(false);
	let busy = $state(false);

	async function erase() {
		busy = true;
		try {
			await eraseDevice();
			Notifier.success('This device was erased.');
			onclose(true);
		} catch (e) {
			Notifier.error(`Could not erase the device: ${e instanceof Error ? e.message : e}`);
		} finally {
			busy = false;
		}
	}
</script>

<div class="modal modal-open" role="alertdialog" aria-labelledby="erase-device-title">
	<div class="modal-box border-error space-y-3 border-2">
		<h3 id="erase-device-title" class="text-error flex items-center gap-2 text-lg font-bold">
			<TriangleAlert size={22} />
			Erase this device?
		</h3>

		<p>
			A forgotten security key cannot be recovered. Erasing this device deletes its security key,
			its WebDAV, S3 and other connections, and every other setting specific to it. It can be set
			up again from sync or a backup afterwards.
		</p>

		<ul class="list-disc space-y-1 pl-5 text-sm">
			<li>The shared settings and the transaction stores on this device are not affected.</li>
			<li>This does not reach other devices: their own security key and connections are kept.</li>
		</ul>

		<label class="flex cursor-pointer items-start gap-2 text-sm">
			<input type="checkbox" class="checkbox checkbox-error checkbox-sm" bind:checked={confirmed} />
			<span>I understand this device's settings and connections cannot be recovered.</span>
		</label>

		<div class="modal-action">
			<button type="button" class="btn" onclick={() => onclose(false)} disabled={busy}>
				Cancel
			</button>
			<button type="button" class="btn btn-error" onclick={erase} disabled={busy || !confirmed}>
				<TriangleAlert size={16} />
				{busy ? 'Erasing...' : 'Erase device'}
			</button>
		</div>
	</div>
</div>
