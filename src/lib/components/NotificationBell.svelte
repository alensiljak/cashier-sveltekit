<script lang="ts">
	/** The bell in the toolbar; hidden when there is nothing to show. */
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import BellIcon from '@lucide/svelte/icons/bell';
	import { noticesOpen, noticeSummary } from '#lib/services/noticeStore';

	const label = $derived(
		[
			'Notifications',
			$noticeSummary.attention ? `${$noticeSummary.attention} need attention` : '',
			$noticeSummary.waiting ? 'uploads waiting' : ''
		]
			.filter(Boolean)
			.join(', ')
	);
</script>

{#if $noticeSummary.total}
	<button
		type="button"
		class="btn btn-ghost btn-circle h-12 w-12 hover:bg-white/15"
		title={label}
		aria-label={label}
		onclick={() => noticesOpen.set(true)}
	>
		<span class="relative">
			<BellIcon size={22} />
			{#if $noticeSummary.attention}
				<span
					class="badge badge-error badge-xs absolute -top-1.5 -right-2 px-1 text-[0.625rem]"
					data-testid="notice-count"
				>
					{$noticeSummary.attention}
				</span>
			{/if}
			{#if $noticeSummary.waiting}
				<span class="absolute -right-2 -bottom-1.5" data-testid="notice-waiting">
					<ArrowUpIcon size={12} strokeWidth={3} />
				</span>
			{/if}
		</span>
	</button>
{/if}
