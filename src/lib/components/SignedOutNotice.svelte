<script lang="ts">
	/** What happened when another device removed this one, until a person reads it. */
	import { onMount } from 'svelte';
	import DeviceLabel from '#lib/components/DeviceLabel.svelte';
	import {
		loadSignedOut,
		markSignedOutSeen,
		onSignedOut,
		type SignedOut
	} from '#lib/services/signOut';

	let notice = $state.raw<SignedOut | null>(null);

	async function load() {
		notice = await loadSignedOut();
	}

	// A removal can be found while the page is open.
	onMount(() => {
		void load();
		return onSignedOut(() => void load());
	});

	async function dismiss() {
		await markSignedOutSeen();
		await load();
	}
</script>

{#if notice && !notice.seen}
	<div class="alert alert-warning flex-col items-stretch text-sm" role="alert">
		<h2 class="font-semibold">This device was removed</h2>
		<div class="flex min-w-0 flex-wrap items-baseline gap-1">
			<span>Removed by</span>
			<DeviceLabel name={notice.byName || 'a device'} fingerprint={notice.byFingerprint} />
		</div>
		<p>
			Its saved credentials, the security key and the sync group were removed. Your data stays. To
			use it again, enter the secrets again, and approve it on your other devices.
		</p>
		<div class="flex justify-end">
			<button class="btn btn-ghost btn-xs" onclick={dismiss}>Dismiss</button>
		</div>
	</div>
{/if}
