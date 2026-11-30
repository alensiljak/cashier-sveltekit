<script lang="ts">
	/**
	 * "A forgotten key cannot be recovered. The device can be erased, credentials included, and
	 * set up again." (doc/backup.md#security-key) See services/eraseDevice.ts for what goes.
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
			A forgotten security key cannot be recovered. Erasing this device removes its security key and
			every saved credential, such as the passwords and access keys of WebDAV, S3 and the proxy. You
			can then set a new key and enter them again.
		</p>

		<ul class="list-disc space-y-1 pl-5 text-sm">
			<li>Connection addresses and other settings of this device are kept.</li>
			<li>Your data is not affected, the shared settings and transactions included.</li>
			<li>This does not reach other devices: their own security key and connections are kept.</li>
		</ul>

		<label class="flex cursor-pointer items-start gap-2 text-sm">
			<input type="checkbox" class="checkbox checkbox-error checkbox-sm" bind:checked={confirmed} />
			<span>I understand the removed credentials cannot be recovered.</span>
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
