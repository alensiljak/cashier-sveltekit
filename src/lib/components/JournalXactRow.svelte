<script lang="ts">
	import type { Xact } from '#lib/data/model';
	import {
		formatAmount,
		formatPostingCost,
		formatPostingPrice,
		getAmountColour
	} from '#lib/utils/formatter';
	import AssertionLine from './AssertionLine.svelte';
	import WarningTriangleIcon from './WarningTriangleIcon.svelte';

	interface Props {
		xact: Xact;
		onclick?: (xact: Xact) => void;
		/** Whether the row navigates on click. Defaults to true; set false for read-only views. */
		linksEnabled?: boolean;
		/** Short label shown as a pill after the narration, e.g. the name of the device that created the record. */
		badge?: string | null;
		badgeTitle?: string;
		/** Show posting amounts in the app number format, with thousand separators and at
		 * least two decimals ("2,000.00"). Default false: amounts are shown as stored. */
		formatNumbers?: boolean;
	}
	let {
		xact,
		onclick,
		linksEnabled = true,
		badge = null,
		badgeTitle,
		formatNumbers = false
	}: Props = $props();

	function onRowClicked() {
		if (linksEnabled && onclick) {
			onclick(xact);
		}
	}
</script>

<!-- svelte-ignore a11y_click_events_have_key_events -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<article onclick={onRowClicked} class={{ 'cursor-pointer': linksEnabled }}>
	{#if xact.balanceAssertion}
		<AssertionLine
			date={xact.date ?? ''}
			account={xact.balanceAssertion.account}
			amount={formatAmount(xact.balanceAssertion.amount)}
			currency={xact.balanceAssertion.currency}
			extra={badge}
		/>
	{:else}
		<!-- date / payee / narration — inline flow; hanging indent aligns wrapped lines with postings -->
		<div class="pl-6" style="text-indent: -1.5rem">
			<time class="opacity-85">{xact.date}</time>
			{#if xact.flag === '!'}
				<WarningTriangleIcon class="inline-block size-4 align-text-bottom" />
			{/if}
			{xact.payee || xact.note}{#if xact.payee && xact.note}
				<span class="opacity-50">{' · '}{xact.note}</span>
			{/if}
			{#if badge}
				<span
					class="badge badge-xs bg-base-content/45 ml-3 h-3.5 border-0 px-1.5 align-middle text-[0.625rem] leading-none font-bold whitespace-nowrap text-black"
					style="text-indent: 0"
					title={badgeTitle}
				>
					{badge}
				</span>
			{/if}
		</div>

		<!-- postings -->
		{#if xact.postings}
			<div class="pl-6 leading-4">
				{#each xact.postings as posting (posting)}
					{const cost = $derived(formatPostingCost(posting))}
					{const price = $derived(formatPostingPrice(posting))}
					{const sep = $derived(posting.account.indexOf(':'))}
					<div class="flex opacity-85">
						<data class="flex min-w-0 flex-auto overflow-hidden text-sm">
							{#if sep === -1}
								<span class="overflow-hidden text-ellipsis whitespace-nowrap">
									{posting.account}
								</span>
							{:else}
								<span class="shrink-0">{posting.account.slice(0, sep + 1)}</span>
								<span
									class="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap [direction:rtl]"
								>
									{posting.account.slice(sep + 1)}
								</span>
							{/if}
						</data>
						<div class="ml-auto flex shrink-0 flex-row items-baseline gap-4">
							{#if cost}
								<data class="font-mono text-xs opacity-45">{cost}</data>
							{/if}
							{#if price}
								<data class="font-mono text-xs opacity-45">{price}</data>
							{/if}
							{#if posting.amount != null}
								<data class={getAmountColour(posting.amount as number)}>
									{formatNumbers ? formatAmount(posting.amount as number) : posting.amount}
									{posting.currency}
								</data>
							{/if}
							<!-- elided amount (auto-balance): account name only, as in the beancount source -->
						</div>
					</div>
				{/each}
			</div>
		{/if}

		<!-- metadata -->
		{#if xact.meta && Object.keys(xact.meta).length > 0}
			<div class="pl-6 leading-4 opacity-70">
				{#each Object.entries(xact.meta) as [key, value] (key)}
					<div class="flex flex-row gap-1 text-xs">
						<data class="font-mono">{key}:</data>
						<data class="truncate">{value}</data>
					</div>
				{/each}
			</div>
		{/if}
	{/if}
</article>
