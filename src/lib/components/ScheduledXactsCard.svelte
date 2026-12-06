<script lang="ts">
	import CalendarClockIcon from '@lucide/svelte/icons/calendar-clock';
	import CalendarDaysIcon from '@lucide/svelte/icons/calendar-days';
	import CashierCardTemplate from './CashierCardTemplate.svelte';
	import { goto } from '$app/navigation';
	import type { Money, ScheduledTransaction, Xact } from '#lib/data/model';
	import { get } from 'svelte/store';
	import { listScx } from '#lib/services/scxService';
	import { applyRepaymentAmounts } from '#lib/services/repaymentService';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { XactAugmenter } from '#lib/utils/xactAugmenter';
	import {
		formatAmount,
		getXactAmountColour,
		getDateColour,
		getReadableDate
	} from '#lib/utils/formatter';
	import { ShortDateFormatStore } from '#lib/data/mainStore';

	let scxs: ScheduledTransaction[] = $state([]);
	let amounts: Money[] = $state([]);

	const lsVersion = fullLedgerService.version;

	// Reactive like the account balances card: fires on mount and again whenever
	// the ledger (re)loads, so the rows keep up with ledger changes.
	$effect(() => {
		const _v = $lsVersion;
		void loadData();
	});

	async function loadData() {
		if (get(fullLedgerService.isReloading)) return;

		// The rows come from the working set, no ledger needed: render them right
		// away. Repayment templates carry no amounts, so their amount stays blank
		// until the engine has answered.
		scxs = (await listScx()).slice(0, 5);
		if (!fullLedgerService.isLoaded) await calculateAmounts(false);

		// Only the repayment amounts need the engine: applyRepaymentAmounts waits
		// for it, and the version bump once it loads re-runs this effect.
		await applyRepaymentAmounts(scxs);
		await calculateAmounts(true);
	}

	/** Display amounts aligned with scxs; repayment rows are skipped until their amounts were applied. */
	async function calculateAmounts(withRepayments: boolean) {
		const rows = scxs
			.map((scx, index) => ({ scx, index }))
			.filter(({ scx }) => withRepayments || !scx.repayment);

		const computed = await XactAugmenter.calculateXactAmounts(
			rows.map(({ scx }) => scx.transaction as Xact)
		);

		const next: Money[] = new Array(scxs.length);
		rows.forEach(({ index }, i) => (next[index] = computed[i]));
		amounts = next;
	}

	async function onCalendarClick(e: MouseEvent) {
		e.stopPropagation();
		await goto('/scheduled-xacts/calendar');
	}

	async function onClick() {
		await goto('/scheduled-xacts');
	}
</script>

<CashierCardTemplate onclick={onClick}>
	{#snippet icon()}
		<CalendarClockIcon />
	{/snippet}
	{#snippet title()}
		Upcoming Transactions
	{/snippet}
	{#snippet content()}
		{#if scxs.length === 0}
			<p>There are no scheduled transactions</p>
		{:else}
			<!-- list container -->
			<div class="text-base">
				{#each scxs as scx, index (scx)}
					<!-- row -->
					<div class="flex flex-row space-x-2 px-1 py-0.5 {index % 2 === 1 ? 'bg-base-200' : ''}">
						<time class={`${getDateColour(scx.nextDate)}`}>
							{getReadableDate(scx.nextDate, $ShortDateFormatStore)}
						</time>
						<data class="min-w-0 grow truncate">
							{scx.transaction?.payee}
						</data>
						<data
							class={`whitespace-nowrap tabular-nums ${scx.transaction && amounts[index] ? getXactAmountColour(scx.transaction, amounts[index]) : ''}`}
						>
							{formatAmount(amounts[index]?.quantity, 2)}
							<span class="font-mono">{amounts[index]?.currency}</span>
						</data>
					</div>
				{/each}
			</div>
		{/if}
	{/snippet}
	{#snippet footer()}
		<center>
			<button type="button" class="btn btn-outline btn-warning uppercase" onclick={onCalendarClick}>
				<CalendarDaysIcon />
				<span>Calendar</span>
			</button>
		</center>
	{/snippet}
</CashierCardTemplate>
