<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { Posting } from '#lib/data/model';
	import {
		formatAmount,
		getAccountColour,
		getAmountColour,
		getXactAmountColour
	} from '#lib/utils/formatter';
	import { classifyXact, shortenAccountName } from '#lib/utils/xactShape';
	import { XactAugmenter } from '#lib/utils/xactAugmenter';
	import JournalXactRow from './JournalXactRow.svelte';
	import WarningTriangleIcon from './WarningTriangleIcon.svelte';

	/**
	 * A journal row drawn with the simplest template that fits the transaction: simple rows
	 * carry the home-card style flow amount in the header; split and mirror rows list every
	 * posting with its signed, sign-coloured amount — destinations on top, sources at the
	 * bottom. Account names are shortened and type-coloured. Every other shape is left to
	 * `JournalXactRow`.
	 */
	let props: ComponentProps<typeof JournalXactRow> = $props();

	const xact = $derived(props.xact);
	const linksEnabled = $derived(props.linksEnabled ?? true);
	const shape = $derived(classifyXact(xact));
	const sources = $derived((xact.postings ?? []).filter((p) => p.amount! < 0));
	const destinations = $derived((xact.postings ?? []).filter((p) => p.amount! > 0));
	// Home-card style flow amount for simple rows: signed, coloured by direction
	// (red money out, green money in, yellow transfers between own accounts).
	const flow = $derived.by(() => {
		if (shape !== 'from-to') return null;
		const money = XactAugmenter.calculateXactAmount(xact);
		return money.quantity != null ? money : null;
	});
	function onRowClicked() {
		if (linksEnabled) {
			props.onclick?.(xact);
		}
	}
</script>

{#snippet amount(posting: Posting)}
	<data class="ml-auto shrink-0 {getAmountColour(posting.amount!)}">
		{formatAmount(posting.amount!, 8)}
		{posting.currency}
	</data>
{/snippet}

{#snippet account(posting: Posting)}
	<span
		class={[
			'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap [direction:rtl]',
			getAccountColour(posting.account)
		]}
	>
		{shortenAccountName(posting.account)}
	</span>
{/snippet}

<!-- Simple-row lines stay account-only (the header carries the amount); split and mirror
     lines all show their signed, sign-coloured amount. -->
{#snippet line(posting: Posting, showAmount: boolean)}
	<div class="flex items-baseline gap-4 opacity-85">
		<div class="flex min-w-0 flex-auto text-sm">
			{@render account(posting)}
		</div>
		{#if showAmount}
			{@render amount(posting)}
		{/if}
	</div>
{/snippet}

{#if shape === 'full'}
	<JournalXactRow {...props} />
{:else}
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<article onclick={onRowClicked} class={{ 'cursor-pointer': linksEnabled }}>
		<!-- header, as in JournalXactRow, plus the amount of a simple row -->
		<div class="flex items-baseline gap-4">
			<div class="min-w-0 flex-auto pl-6" style="text-indent: -1.5rem">
				<time class="opacity-85">{xact.date}</time>
				{#if xact.flag === '!'}
					<WarningTriangleIcon class="inline-block size-4 align-text-bottom" />
				{/if}
				{xact.payee || xact.note}{#if xact.payee && xact.note}
					<span class="opacity-50">{' · '}{xact.note}</span>
				{/if}
				{#if props.badge}
					<span
						class="badge badge-xs bg-base-content/45 ml-3 h-3.5 border-0 px-1.5 align-middle text-[0.625rem] leading-none font-bold whitespace-nowrap text-black"
						style="text-indent: 0"
						title={props.badgeTitle}
					>
						{props.badge}
					</span>
				{/if}
			</div>
			{#if flow}
				<data class="ml-auto shrink-0 {getXactAmountColour(xact, flow)}">
					{formatAmount(flow.quantity ?? 0, 2)}
					{flow.currency}
				</data>
			{/if}
		</div>

		<div class="pl-6 leading-4">
			{#each destinations as posting (posting)}
				{@render line(posting, shape !== 'from-to')}
			{/each}
			{#each sources as posting (posting)}
				{@render line(posting, shape !== 'from-to')}
			{/each}
		</div>

		<!-- metadata, as in JournalXactRow -->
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
	</article>
{/if}
