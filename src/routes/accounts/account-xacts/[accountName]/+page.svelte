<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { goto, invalidateAll } from '$app/navigation';
	import { getXactStore } from '#lib/storage/xactStoreRegistry';
	import { TAB_ORIGIN } from '#lib/storage/crdtDocStore';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import ToolbarMenuItem from '#lib/components/ToolbarMenuItem.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import TransactionList from '#lib/components/TransactionList.svelte';
	import type { AccountMeta } from './+page.js';
	import type { MetaValueJson } from '@rustledger/wasm';

	function formatMetaValue(value: MetaValueJson): string {
		if (value === null || value === undefined) return '';
		if (typeof value === 'string') return value;
		if (typeof value === 'boolean') return value ? 'true' : 'false';
		return `${value.number} ${value.currency}`;
	}
	import * as Formatter from '#lib/utils/formatter';
	import ScaleIcon from '@lucide/svelte/icons/scale';
	import CopyIcon from '@lucide/svelte/icons/copy';
	import ActivityIcon from '@lucide/svelte/icons/activity';
	import CircleCheckBigIcon from '@lucide/svelte/icons/circle-check-big';
	import ListChecksIcon from '@lucide/svelte/icons/list-checks';

	function copyToClipboard(text: string) {
		navigator.clipboard.writeText(text);
		Notifier.success('Copied to clipboard');
	}
	import Notifier from '#lib/utils/notifier';
	import { findHighlightedRow, openXactDetails } from '#lib/utils/unifiedXacts';

	// Reload when another tab changes the local transactions (add, edit, delete, reset).
	onMount(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let stopped = false;
		const offs: (() => void)[] = [];
		const refresh = () => {
			clearTimeout(timer);
			timer = setTimeout(() => void invalidateAll(), 200);
		};
		void getXactStore().then((store) => {
			if (stopped) return;
			offs.push(
				store.onUpdate((_update, origin) => {
					if (origin === TAB_ORIGIN) refresh();
				}),
				store.onReplaced((reason) => {
					if (reason === 'tab') refresh();
				})
			);
		});
		return () => {
			stopped = true;
			clearTimeout(timer);
			offs.forEach((off) => off());
		};
	});

	const highlightRow = $derived(findHighlightedRow(page.data.unifiedRows, page.url.searchParams));
</script>

<main class="flex h-screen flex-col">
	<Toolbar title="Account Transactions">
		{#snippet actions()}
			<HelpButton topic="account-transactions" />
		{/snippet}
		{#snippet menuItems()}
			<ToolbarMenuItem
				Icon={ScaleIcon}
				text="Balance Adjustment"
				onclick={() =>
					goto(`/accounts/bal-adj?account=${encodeURIComponent(page.data.account.name)}`)
				}
			/>
			<ToolbarMenuItem
				Icon={CircleCheckBigIcon}
				text="Balance Assertion"
				onclick={() =>
					goto(`/accounts/assert-balance?account=${encodeURIComponent(page.data.account.name)}`)
				}
			/>
			<ToolbarMenuItem
				Icon={ListChecksIcon}
				text="Reconcile"
				onclick={() =>
					goto(`/accounts/reconcile?account=${encodeURIComponent(page.data.account.name)}`)
				}
			/>
			<ToolbarMenuItem
				Icon={ActivityIcon}
				text="Running Balance"
				onclick={() =>
					goto(`/reports/running-balance?account=${encodeURIComponent(page.data.account.name)}`)
				}
			/>
		{/snippet}
	</Toolbar>

	<section class="min-h-0 flex-1 space-y-2 overflow-y-auto p-1">
		<header>
			<p>{page.data.account.getParentName()}</p>
			<div class="flex flex-row text-2xl font-bold">
				<data class="grow">
					{page.data.account.getAccountName()}
				</data>
				<div class="grid grid-cols-[1fr_auto] items-baseline gap-x-2 tabular-nums">
					{#each page.data.totals as total (total.currency)}
						<data class={`text-right ${Formatter.getAmountColour(total.quantity)}`}>
							{Formatter.formatAmount(total.quantity)}
						</data>
						<a
							href={`/commodities/detail?symbol=${encodeURIComponent(total.currency)}`}
							class={`link font-mono ${Formatter.getAmountColour(total.quantity)}`}
						>
							{total.currency}
						</a>
					{/each}
				</div>
			</div>
			<p class="text-base-content/60 mt-1 text-sm">
				{#if page.data.lastReconciled}
					Last reconciled on {page.data.lastReconciled}
				{:else}
					Never reconciled
				{/if}
			</p>
			{#if Object.keys(page.data.accountMeta as AccountMeta).length > 0}
				<dl class="mt-2 space-y-0.5 text-sm">
					{#each Object.entries(page.data.accountMeta as AccountMeta) as [key, value]}
						<div class="flex items-center gap-2">
							<dt class="text-base-content/50 shrink-0">{key}:</dt>
							<dd>{formatMetaValue(value)}</dd>
							<button
								class="text-base-content/40 hover:text-base-content/80 cursor-pointer"
								onclick={() => copyToClipboard(formatMetaValue(value))}
								aria-label="Copy {key}"
							>
								<CopyIcon size={14} />
							</button>
						</div>
					{/each}
				</dl>
			{/if}
		</header>

		{#if page.data.hasDeviceXacts}
			<div class="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-400">
				<span class="inline-block h-3 w-1 rounded-sm bg-amber-400"></span>
				<span>Local records</span>
			</div>
		{/if}

		<!-- Double-line separator -->
		<div class="my-2 space-y-0.5">
			<hr class="border-gray-400" />
			<hr class="border-gray-400" />
		</div>

		<TransactionList rows={page.data.unifiedRows} onRowClick={openXactDetails} {highlightRow} />
	</section>
</main>
