<script lang="ts">
	import { onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { formatAmount } from '#lib/utils/formatter';
	import {
		fetchPricesPage,
		PRICES_PAGE_SIZE,
		type PriceRow,
		type PricesCursor,
		type PricesFilter
	} from '#lib/services/prices/pricesQuery';

	// Filter bar state
	let dateFilter = $state('');
	let securityFilter = $state('');
	let currencyFilter = $state('');
	const hasActiveFilters = $derived(
		dateFilter !== '' || securityFilter.trim() !== '' || currencyFilter.trim() !== ''
	);
	const filter: PricesFilter = $derived({
		date: dateFilter,
		security: securityFilter,
		currency: currencyFilter
	});

	let rows = $state<PriceRow[]>([]);
	let hasMore = $state(false);
	let isLoading = $state(false);
	let isLoadingMore = $state(false);
	let error = $state<string | null>(null);
	let cursor: PricesCursor | null = null;

	async function loadInitial() {
		if (isLoading) return;
		isLoading = true;
		error = null;
		try {
			await fullLedgerService.ensureLoaded();
			const { page, more } = await fetchPricesPage(
				fullLedgerService.query.bind(fullLedgerService),
				filter,
				[],
				null,
				PRICES_PAGE_SIZE
			);
			rows = page;
			hasMore = more;
			const last = page[page.length - 1];
			cursor = last ? { date: last.date, security: last.security } : null;
			if (!last) hasMore = false;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			rows = [];
			hasMore = false;
			cursor = null;
		} finally {
			isLoading = false;
		}
	}

	async function loadMore() {
		if (isLoadingMore || isLoading || !hasMore || !cursor) return;
		isLoadingMore = true;
		try {
			const { page, more } = await fetchPricesPage(
				fullLedgerService.query.bind(fullLedgerService),
				filter,
				rows,
				cursor,
				PRICES_PAGE_SIZE
			);
			rows = [...rows, ...page];
			hasMore = more;
			const last = page[page.length - 1];
			if (last) cursor = { date: last.date, security: last.security };
			if (!last) hasMore = false;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			hasMore = false; // stop retrying against a query that's failing
		} finally {
			isLoadingMore = false;
		}
	}

	// Re-query (debounced) when any filter field changes.
	let filterTimer: ReturnType<typeof setTimeout> | undefined;
	function onFilterInput() {
		clearTimeout(filterTimer);
		filterTimer = setTimeout(() => void loadInitial(), 300);
	}

	function clearFilters() {
		dateFilter = '';
		securityFilter = '';
		currencyFilter = '';
		clearTimeout(filterTimer);
		void loadInitial();
	}

	// Re-load when the ledger (re)loads, e.g. after an import or download.
	const ledgerVersion = fullLedgerService.version;
	let initialLoaded = false;
	$effect(() => {
		void $ledgerVersion;
		if (initialLoaded) void loadInitial();
	});

	onMount(() => {
		void loadInitial().then(() => {
			initialLoaded = true;
		});
	});
</script>

<main class={['flex h-screen flex-col', { 'cursor-wait': isLoading }]}>
	<Toolbar title="Prices" />

	<!-- Filter bar -->
	<div class="px-2 pt-2">
		<div
			class="grid grid-cols-1 gap-3 rounded-lg border border-base-300 bg-base-100 p-3 sm:grid-cols-3"
		>
			<div class="flex flex-col gap-1">
				<label
					for="price-filter-date"
					class="label py-0 text-xs font-semibold text-base-content/60"
				>
					Date
				</label>
				<input
					id="price-filter-date"
					type="date"
					class="input input-bordered input-sm w-full"
					bind:value={dateFilter}
					oninput={onFilterInput}
				/>
			</div>
			<div class="flex flex-col gap-1">
				<label
					for="price-filter-security"
					class="label py-0 text-xs font-semibold text-base-content/60"
				>
					Security
				</label>
				<input
					id="price-filter-security"
					type="text"
					class="input input-bordered input-sm w-full"
					placeholder="e.g. VTI"
					bind:value={securityFilter}
					oninput={onFilterInput}
				/>
			</div>
			<div class="flex flex-col gap-1">
				<label
					for="price-filter-currency"
					class="label py-0 text-xs font-semibold text-base-content/60"
				>
					Currency
				</label>
				<input
					id="price-filter-currency"
					type="text"
					class="input input-bordered input-sm w-full"
					placeholder="e.g. EUR"
					bind:value={currencyFilter}
					oninput={onFilterInput}
				/>
			</div>
		</div>
		{#if hasActiveFilters}
			<div class="flex justify-end pt-1">
				<button type="button" class="btn btn-ghost btn-xs" onclick={clearFilters}>
					Clear filters
				</button>
			</div>
		{/if}
	</div>

	<section class="grow overflow-y-auto touch-pan-y px-2 py-2">
		{#if isLoading}
			<div class="flex justify-center py-8">
				<span class="loading loading-spinner loading-md"></span>
			</div>
		{:else if error}
			<div class="rounded-lg border border-error bg-error/10 p-3 text-error text-sm font-mono">
				{error}
			</div>
		{:else if rows.length === 0}
			<div class="py-8 text-center text-base-content/50 text-sm">No prices found.</div>
		{:else}
			<div class="mx-auto max-w-2xl overflow-x-auto">
				<table class="table table-sm">
					<thead>
						<tr>
							<th class="text-xs font-normal opacity-50">Date</th>
							<th class="text-xs font-normal opacity-50">Security</th>
							<th class="text-right text-xs font-normal opacity-50">Price</th>
							<th class="text-right text-xs font-normal opacity-50">Currency</th>
						</tr>
					</thead>
					<tbody>
						{#each rows as row, i (i)}
							<tr>
								<td class="whitespace-nowrap text-xs">{row.date}</td>
								<td class="text-xs break-all">{row.security}</td>
								<td class="whitespace-nowrap text-right text-xs">{formatAmount(row.amount)}</td>
								<td class="text-right text-xs">{row.currency}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
			{#if hasMore}
				<div class="flex justify-center py-4">
					<button
						type="button"
						class="btn btn-outline btn-sm"
						disabled={isLoadingMore}
						onclick={loadMore}
					>
						{#if isLoadingMore}
							<span class="loading loading-spinner loading-sm"></span>
						{/if}
						Load more
					</button>
				</div>
			{/if}
		{/if}
	</section>
</main>
