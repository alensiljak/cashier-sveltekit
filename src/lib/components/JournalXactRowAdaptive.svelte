<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import type { Posting } from '#lib/data/model';
	import {
		formatAmount,
		formatPostingCost,
		formatPostingPrice,
		getAccountColour,
		getAmountColour,
		getXactAmountColour
	} from '#lib/utils/formatter';
	import { classifyXact, hasAnnotation, shortenAccountName } from '#lib/utils/xactShape';
	import { XactAugmenter } from '#lib/utils/xactAugmenter';
	import JournalXactRow from './JournalXactRow.svelte';
	import WarningTriangleIcon from './WarningTriangleIcon.svelte';

	/**
	 * A journal row drawn with the simplest template that fits the transaction: clean
	 * single-currency one-to-one rows carry the home-card style flow amount in the header;
	 * split and mirror rows — and multi-currency or annotated one-to-one rows, split-style —
	 * list every posting with its signed, sign-coloured amount and any cost/price annotation
	 * inline in gray — destinations on top, sources at the bottom. Account names are shortened
	 * and type-coloured. Every other shape is left to `JournalXactRow`.
	 */
	let props: ComponentProps<typeof JournalXactRow> = $props();

	const xact = $derived(props.xact);
	const linksEnabled = $derived(props.linksEnabled ?? true);
	const shape = $derived(classifyXact(xact));
	// A one-to-one row is clean when all postings share one currency and none carries a
	// cost/price annotation. Clean rows keep the header flow amount and account-only lines;
	// multi-currency or annotated rows render split-style with both amounts visible.
	const isClean = $derived.by(() => {
		const postings = xact.postings ?? [];
		return (
			new Set(postings.map((p) => p.currency)).size <= 1 && postings.every((p) => !hasAnnotation(p))
		);
	});
	// Line amounts show on split/mirror rows and on non-clean one-to-one rows.
	const showLineAmounts = $derived(shape !== 'from-to' || !isClean);
	const sources = $derived((xact.postings ?? []).filter((p) => p.amount! < 0));
	const destinations = $derived((xact.postings ?? []).filter((p) => p.amount! > 0));
	// Home-card style flow amount for clean simple rows: signed, coloured by direction
	// (red money out, green money in, yellow transfers between own accounts).
	const flow = $derived.by(() => {
		if (shape !== 'from-to' || !isClean) return null;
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
	{const cost = $derived(formatPostingCost(posting))}
	{const price = $derived(formatPostingPrice(posting))}
	<div class="ml-auto flex shrink-0 flex-row items-baseline gap-4">
		{#if cost}
			<data class="font-mono text-xs opacity-45">{cost}</data>
		{/if}
		{#if price}
			<data class="font-mono text-xs opacity-45">{price}</data>
		{/if}
		<data class={getAmountColour(posting.amount!)}>
			{formatAmount(posting.amount!, 8)}
			{posting.currency}
		</data>
	</div>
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

<!-- Clean simple-row lines stay account-only (the header carries the amount); split,
     mirror and non-clean one-to-one lines all show their signed, sign-coloured amount,
     with any cost/price annotation inline in gray. -->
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
				{@render line(posting, showLineAmounts)}
			{/each}
			{#each sources as posting (posting)}
				{@render line(posting, showLineAmounts)}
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
