<script lang="ts">
	/**
	 * Who signed a file or snapshot, with the security warning for one whose origin is not verified
	 * (doc/backup.md#signed-files). Nothing of such a file may be restored before it is accepted.
	 */
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { needsWarning, type FileOrigin } from '#lib/services/backup';

	let {
		origin,
		openedWithSecurityKey = false,
		accepted = $bindable(false)
	}: {
		origin: FileOrigin;
		/** It was opened with a security key, so whoever encrypted it had that key. */
		openedWithSecurityKey?: boolean;
		/** The user chose to restore the file although its origin is not verified. */
		accepted?: boolean;
	} = $props();

	function describe(origin: FileOrigin): string {
		if (origin.kind === 'unsigned') {
			return 'Not signed: where this file comes from is not known.';
		}
		const when = origin.createdAt ? ` on ${new Date(origin.createdAt).toLocaleString()}` : '';
		const device = `${origin.name ?? 'a device'} (${origin.fingerprint})`;
		switch (origin.kind) {
			case 'own':
				return `Signed by this device${when}, and not changed since.`;
			case 'trusted':
				return `Signed by ${device}, a trusted device${when}, and not changed since.`;
			case 'read-only':
				return `Signed by ${device}${when}, and not changed since. That device is set to read-only.`;
			default:
				return `Signed by an unknown device (${origin.fingerprint})${when}. The file was not changed since, but who signed it is not known.`;
		}
	}
</script>

{#if !needsWarning(origin)}
	<p class="mb-3 text-sm" data-testid="file-origin">{describe(origin)}</p>
{:else}
	<div
		class="border-warning rounded-box mb-3 space-y-2 border-2 p-3 text-sm"
		data-testid="file-origin"
	>
		<p class="flex items-start gap-2">
			<TriangleAlert size={18} class="text-warning shrink-0" />
			<span>
				<strong>Security warning.</strong>
				{describe(origin)}
			</span>
		</p>
		{#if openedWithSecurityKey}
			<p>Your security key opened it, so whoever encrypted it had that key.</p>
		{/if}
		<p>
			A forged file can change your data, add trusted devices and replace connections. What you
			restore can then sync to your other devices.
		</p>
		<label class="flex cursor-pointer items-start gap-2">
			<input
				type="checkbox"
				class="checkbox checkbox-sm checkbox-warning"
				bind:checked={accepted}
			/>
			<span>I trust where this file comes from. Restore it anyway.</span>
		</label>
	</div>
{/if}
