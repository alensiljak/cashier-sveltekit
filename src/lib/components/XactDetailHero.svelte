<script lang="ts">
	import type { Posting, Xact } from '#lib/data/model';
	import {
		formatPostingCost,
		formatPostingPrice,
		getAccountColour,
		getAmountColour,
		getReadableDate
	} from '#lib/utils/formatter';
	import { DateFormatStore } from '#lib/data/mainStore';
	import AccountNameLines from './AccountNameLines.svelte';
	import WarningTriangleIcon from './WarningTriangleIcon.svelte';

	interface Props {
		xact: Xact;
		/** Navigate to the transactions filtered by this payee. */
		onPayeeClick?: () => void;
		/** Navigate to the transactions filtered by this account/posting. */
		onAccountClick?: (posting: Posting) => void;
	}
	let { xact, onPayeeClick, onAccountClick }: Props = $props();
</script>

<!-- Larger, single-purpose layout for the xact-actions screen: card-style
     surface so the transaction reads as a single unit; payee is the
     dominant element, narration sits on its own muted line below it, and
     account names remain tappable (matching the app-wide `link link-primary`
     convention) so this replaces the separate "Payee:"/"Accounts:" list
     that used to duplicate this same information below the buttons.
     Postings follow the Account Groups convention (shared AccountNameLines
     control): parent account small and muted above, main account on the same
     line as the amount, which is anchored to the bottom of the row. -->
<article class="bg-base-100 space-y-3 rounded-lg p-4">
	<div>
		<time class="font-mono text-sm tracking-wide opacity-60">
			{getReadableDate(xact.date ?? '', $DateFormatStore)}
		</time>
		{#if xact.flag === '!'}
			<WarningTriangleIcon class="ml-1 inline-block size-4 align-text-bottom" />
		{/if}
	</div>

	<div>
		{#if xact.payee}
			<button
				type="button"
				class="text-left align-baseline text-2xl leading-snug font-bold underline decoration-current/50 decoration-1 underline-offset-4"
				disabled={!onPayeeClick}
				onclick={onPayeeClick}
			>
				{xact.payee}
			</button>
		{/if}
		{#if xact.note}
			<div class="opacity-70">{xact.note}</div>
		{/if}
	</div>

	<div class="border-base-content/20 border-t"></div>

	{#if xact.postings}
		<div class="space-y-2.5 font-mono">
			{#each xact.postings as posting (posting)}
				{const cost = $derived(formatPostingCost(posting))}
				{const price = $derived(formatPostingPrice(posting))}
				<button
					type="button"
					class="flex w-full min-w-0 items-end gap-2 text-left"
					disabled={!onAccountClick}
					onclick={() => onAccountClick?.(posting)}
				>
					<span class="mr-1 flex min-w-0 grow flex-col">
						<AccountNameLines
							name={posting.account}
							leafClass="underline decoration-current/50 {getAccountColour(posting.account)}"
						/>
					</span>
					<span class="flex shrink-0 flex-row items-baseline gap-3">
						{#if cost}
							<data class="font-mono text-xs opacity-45">{cost}</data>
						{/if}
						{#if price}
							<data class="font-mono text-xs opacity-45">{price}</data>
						{/if}
						<data class="text-base {getAmountColour(posting.amount as number)}">
							{posting.amount} {posting.currency}
						</data>
					</span>
				</button>
			{/each}
		</div>
	{/if}

	{#if xact.meta && Object.keys(xact.meta).length > 0}
		<div class="space-y-0.5 opacity-70">
			{#each Object.entries(xact.meta) as [key, value] (key)}
				<div class="flex flex-row gap-1 text-xs">
					<data class="font-mono">{key}:</data>
					<data class="truncate">{value}</data>
				</div>
			{/each}
		</div>
	{/if}
</article>
