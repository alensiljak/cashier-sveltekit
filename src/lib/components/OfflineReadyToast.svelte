<script lang="ts">
	/** Shown after the first install. An update is offered in the notifications instead. */
	import { offlineReady } from '#lib/services/pwaUpdate';
</script>

{#if $offlineReady}
	<div class="toast toast-bottom toast-end z-50">
		<div class="alert alert-info flex flex-row items-center gap-4 shadow-lg">
			<div class="flex-1">
				<span>App ready to work offline</span>
			</div>
			<div class="flex-none">
				<button class="btn btn-sm btn-ghost" onclick={() => offlineReady.set(false)}>Close</button>
			</div>
		</div>
	</div>
{/if}
