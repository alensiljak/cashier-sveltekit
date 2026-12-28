<script lang="ts">
	import { tick, onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import AccordionSection from '#lib/components/AccordionSection.svelte';
	import { openXactDetails } from '#lib/utils/unifiedXacts';
	import JournalXactRow from '#lib/components/JournalXactRow.svelte';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { bqlStringLiteralOrNeverMatch } from '#lib/utils/bql';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import { Xact, Posting } from '#lib/data/model';

	// State
	let isLoading = $state(false);
	let error = $state<string | null>(null);
	let hasSearched = $state(false);
	let filtersExpanded = $state(true);

	// Results
	let columns = $state<string[]>([]);
	let rows = $state<any[][]>([]);
	let queryErrors = $state<
		{ message: string; severity?: string; line?: number; column?: number }[]
	>([]);

	// Filter state
	let dateFrom = $state('');
	let dateTo = $state('');

	onMount(() => {
		const params = page.url.searchParams;
		// A repeated parameter adds a condition each: the first value fills the
		// field's input, the rest are listed as removable extra filters.
		const [paramAccount, ...moreAccounts] = params.getAll('account').filter(Boolean);
		const [paramQuery, ...moreQueries] = params.getAll('q').filter(Boolean);
		const [paramCommodity, ...moreCommodities] = params.getAll('commodity').filter(Boolean);
		const paramDateFrom = params.get('dateFrom');
		const paramDateTo = params.get('dateTo');
		if (paramAccount || paramQuery || paramCommodity || paramDateFrom || paramDateTo) {
			if (paramAccount) account = paramAccount;
			if (paramQuery) payeeNarration = paramQuery;
			if (paramCommodity) commodity = paramCommodity;
			extraFilters = [
				...moreQueries.map((pattern) => ({ field: 'q' as const, pattern })),
				...moreAccounts.map((pattern) => ({ field: 'account' as const, pattern })),
				...moreCommodities.map((pattern) => ({ field: 'commodity' as const, pattern }))
			];
			if (paramDateFrom) dateFrom = paramDateFrom;
			if (paramDateTo) dateTo = paramDateTo;
			filtersExpanded = false;
			search();
		}
	});
	let payeeNarration = $state('');
	let account = $state('');
	let commodity = $state('');
	let amountOp = $state<'>' | '<' | '='>('=');
	let amountValue = $state('');

	type FilterField = 'q' | 'account' | 'commodity';
	const FIELD_LABELS: Record<FilterField, string> = {
		q: 'Payee / Narration',
		account: 'Account',
		commodity: 'Commodity'
	};
	/** Conditions beyond the one per input field, from repeated URL parameters. */
	let extraFilters = $state<{ field: FilterField; pattern: string }[]>([]);

	/** The input's value followed by the extra patterns for `field`. */
	function patternsFor(field: FilterField, inputValue: string): string[] {
		const extras = extraFilters.filter((f) => f.field === field).map((f) => f.pattern);
		return [inputValue, ...extras].filter(Boolean);
	}

	function buildQuery(): string {
		const conditions: string[] = [];

		if (dateFrom) conditions.push(`date >= ${dateFrom}`);
		if (dateTo) conditions.push(`date <= ${dateTo}`);
		for (const pattern of patternsFor('q', payeeNarration)) {
			const lit = bqlStringLiteralOrNeverMatch(pattern);
			conditions.push(`(payee ~ ${lit} OR narration ~ ${lit})`);
		}
		for (const pattern of patternsFor('account', account)) {
			conditions.push(`account ~ ${bqlStringLiteralOrNeverMatch(pattern)}`);
		}
		for (const pattern of patternsFor('commodity', commodity)) {
			conditions.push(`currency ~ ${bqlStringLiteralOrNeverMatch(pattern)}`);
		}
		if (amountValue !== '') {
			const val = parseFloat(amountValue);
			if (!isNaN(val)) conditions.push(`number ${amountOp} ${val}`);
		}

		const where = conditions.length > 0 ? ` WHERE ${conditions.join(' AND ')}` : '';
		// Step-1 query: resolve matching transaction IDs only.
		return `SELECT id${where} ORDER BY date DESC`;
	}

	let generatedQuery = $derived(buildQuery());

	function clearFilters() {
		dateFrom = '';
		dateTo = '';
		payeeNarration = '';
		account = '';
		commodity = '';
		extraFilters = [];
		amountOp = '=';
		amountValue = '';
		hasSearched = false;
		columns = [];
		rows = [];
		queryErrors = [];
	}

	async function search() {
		isLoading = true;
		error = null;
		queryErrors = [];
		await tick(); // yield to browser so loading state renders before synchronous query
		try {
			await fullLedgerService.ensureLoaded();

			// Step 1: resolve matching transaction IDs via the filter query.
			const idResult = await fullLedgerService.query(generatedQuery);
			queryErrors = (idResult?.errors ?? []) as typeof queryErrors;
			if (queryErrors.length > 0) {
				columns = [];
				rows = [];
				hasSearched = true;
				return;
			}

			const idRows = (idResult?.rows ?? []) as any[][];
			if (idRows.length === 0) {
				columns = [];
				rows = [];
				hasSearched = true;
				return;
			}

			// Deduplicate: multiple matching postings can share the same transaction id.
			const uniqueIds = [...new Set(idRows.map((r) => r[0] as number))];

			// Step 2: fetch all postings for those transactions (preserves full detail).
			const idClause = uniqueIds.map((id) => `id = ${id}`).join(' OR ');
			const fullQuery = `SELECT id, date, flag, payee, narration, account, number, currency WHERE ${idClause} ORDER BY date DESC`;
			const result = await fullLedgerService.query(fullQuery);
			queryErrors = (result?.errors ?? []) as typeof queryErrors;
			if (queryErrors.length === 0) {
				columns = result?.columns ?? [];
				rows = (result?.rows ?? []) as any[][];
			} else {
				columns = [];
				rows = [];
			}
			hasSearched = true;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			isLoading = false;
		}
	}

	let xacts = $derived.by(() => {
		if (rows.length === 0 || columns.length === 0) return [] as Xact[];

		const idIdx = columns.indexOf('id');
		const dateIdx = columns.indexOf('date');
		const flagIdx = columns.indexOf('flag');
		const payeeIdx = columns.indexOf('payee');
		const narrationIdx = columns.indexOf('narration');
		const accountIdx = columns.indexOf('account');
		const numberIdx = columns.indexOf('number');
		const currencyIdx = columns.indexOf('currency');

		const keyOrder: string[] = [];
		const groupMap = new Map<string, Xact>();

		for (const row of rows as any[][]) {
			const txId = row[idIdx];
			const date = String(row[dateIdx] ?? '');
			const flag = String(row[flagIdx] ?? '*');
			const payee = String(row[payeeIdx] ?? '');
			const narration = String(row[narrationIdx] ?? '');
			const account = String(row[accountIdx] ?? '');
			const numVal = row[numberIdx];
			const currency = String(row[currencyIdx] ?? '');

			// Group by transaction id when available; fall back to date/payee/narration.
			const key = txId != null ? String(txId) : `${date}\0${payee}\0${narration}`;
			if (!groupMap.has(key)) {
				const tx = new Xact();
				tx.id = typeof txId === 'number' ? txId : undefined;
				tx.date = date;
				tx.flag = flag;
				tx.payee = payee || narration;
				tx.note = payee ? narration : '';
				tx.postings = [];
				keyOrder.push(key);
				groupMap.set(key, tx);
			}

			const posting = new Posting();
			posting.account = account;
			posting.amount = typeof numVal === 'number' ? numVal : parseFloat(String(numVal));
			posting.currency = currency;
			groupMap.get(key)!.postings.push(posting);
		}

		return keyOrder.map((k) => groupMap.get(k)!);
	});

	/** Progressive loading: render results in pages, growing as the sentinel scrolls into view. */
	const PAGE_SIZE = 30;
	let visibleCount = $state(untrack(() => PAGE_SIZE));
	let sentinel = $state<HTMLElement | null>(null);

	$effect(() => {
		void xacts;
		visibleCount = PAGE_SIZE;
	});

	const visibleXacts = $derived(xacts.slice(0, visibleCount));

	$effect(() => {
		if (!sentinel) return;
		const observer = new IntersectionObserver((entries) => {
			if (entries[0].isIntersecting && visibleCount < xacts.length) {
				visibleCount = Math.min(visibleCount + PAGE_SIZE, xacts.length);
			}
		});
		observer.observe(sentinel);
		return () => observer.disconnect();
	});

	async function onXactClick(xact: Xact) {
		await openXactDetails({
			date: xact.date ?? '',
			payee: xact.payee ?? '',
			narration: xact.note ?? '',
			amount: 0,
			currency: '',
			rledgerId: xact.id,
			isDevice: false
		});
	}
</script>

<main class={['flex h-screen flex-col', { 'cursor-wait': isLoading }]}>
	<Toolbar title="Transaction Search">
		{#snippet actions()}
			<HelpButton topic="tx-search" />
		{/snippet}
	</Toolbar>

	<!-- Filter Panel -->
	<div class="px-2 pt-2">
		<AccordionSection
			title="Filters"
			badge={hasSearched ? xacts.length : undefined}
			expanded={filtersExpanded}
			onToggle={() => (filtersExpanded = !filtersExpanded)}
		>
			<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
				<!-- Date Range -->
				<div class="flex flex-col gap-1">
					<label for="date-from" class="label text-base-content/60 py-0 text-xs font-semibold">
						Date From
					</label>
					<input
						id="date-from"
						type="date"
						class="input input-bordered input-sm w-full"
						bind:value={dateFrom}
					/>
				</div>
				<div class="flex flex-col gap-1">
					<label for="date-to" class="label text-base-content/60 py-0 text-xs font-semibold">
						Date To
					</label>
					<input
						id="date-to"
						type="date"
						class="input input-bordered input-sm w-full"
						bind:value={dateTo}
					/>
				</div>

				<!-- Payee / Narration -->
				<div class="flex flex-col gap-1 sm:col-span-2">
					<label
						for="payee-narration"
						class="label text-base-content/60 py-0 text-xs font-semibold"
					>
						Payee / Narration
					</label>
					<input
						id="payee-narration"
						type="text"
						class="input input-bordered input-sm w-full"
						placeholder="regex or text…"
						bind:value={payeeNarration}
					/>
				</div>

				<!-- Account -->
				<div class="flex flex-col gap-1 sm:col-span-2">
					<label for="account" class="label text-base-content/60 py-0 text-xs font-semibold">
						Account
					</label>
					<input
						id="account"
						type="text"
						class="input input-bordered input-sm w-full"
						placeholder="e.g. Expenses:Food"
						bind:value={account}
					/>
				</div>

				<!-- Commodity -->
				<div class="flex flex-col gap-1 sm:col-span-2">
					<label for="commodity" class="label text-base-content/60 py-0 text-xs font-semibold">
						Commodity
					</label>
					<input
						id="commodity"
						type="text"
						class="input input-bordered input-sm w-full"
						placeholder="e.g. VTI"
						bind:value={commodity}
					/>
				</div>

				<!-- Extra filters -->
				{#if extraFilters.length > 0}
					<div class="flex flex-wrap items-center gap-2 sm:col-span-2">
						<span class="text-base-content/60 text-xs font-semibold">And also</span>
						{#each extraFilters as filter, i (i)}
							<button
								type="button"
								class="btn btn-xs btn-soft normal-case"
								aria-label="Remove {FIELD_LABELS[filter.field]} filter {filter.pattern}"
								onclick={() => (extraFilters = extraFilters.filter((_, j) => j !== i))}
							>
								{FIELD_LABELS[filter.field]}:
								<span class="font-mono">{filter.pattern}</span>
								<span aria-hidden="true">✕</span>
							</button>
						{/each}
					</div>
				{/if}

				<!-- Amount -->
				<div class="flex flex-col gap-1 sm:col-span-2">
					<label for="amount-value" class="label text-base-content/60 py-0 text-xs font-semibold">
						Amount
					</label>
					<div class="flex gap-2">
						<select class="select select-bordered select-sm w-20" bind:value={amountOp}>
							<option value="=">=</option>
							<option value=">">&gt;</option>
							<option value="<">&lt;</option>
						</select>
						<input
							id="amount-value"
							type="number"
							class="input input-bordered input-sm flex-1"
							placeholder="0.00"
							step="0.01"
							bind:value={amountValue}
						/>
					</div>
				</div>

				<!-- Generated query preview -->
				<div class="sm:col-span-2">
					<code class="bg-base-200 text-base-content/60 block rounded px-2 py-1 text-xs break-all">
						{generatedQuery}
					</code>
				</div>

				<!-- Actions -->
				<div class="flex items-center gap-2 sm:col-span-2">
					<button class="btn btn-sm btn-outline" onclick={clearFilters}>Clear</button>
					<button class="btn btn-sm btn-primary" onclick={search} disabled={isLoading}>
						{#if isLoading}
							<span class="loading loading-spinner loading-xs"></span>
						{/if}
						Search
					</button>
					{#if error}
						<span class="text-error text-sm">{error}</span>
					{/if}
				</div>
			</div>
		</AccordionSection>
	</div>

	<!-- Results -->
	<section class="grow touch-pan-y overflow-y-auto px-2 py-2">
		{#if isLoading}
			<div class="flex justify-center py-8">
				<span class="loading loading-spinner loading-md"></span>
			</div>
		{:else if queryErrors.length > 0}
			<div class="border-error bg-error/10 flex flex-col gap-1 rounded-lg border p-3">
				{#each queryErrors as err}
					<div class="text-error font-mono text-sm">
						{#if err.line}
							<span class="opacity-60">
								{err.severity}
								{err.line}:{err.column} —
							</span>
						{/if}{err.message}
					</div>
				{/each}
			</div>
		{:else if !hasSearched}
			<div class="text-base-content/50 py-8 text-center text-sm">Set filters and click Search.</div>
		{:else if rows.length === 0}
			<div class="text-base-content/50 py-8 text-center text-sm">No results.</div>
		{:else}
			<div class="flex flex-col">
				{#each visibleXacts as xact, i (xact.id ?? (xact.date ?? '') + (xact.payee ?? ''))}
					<div class="py-2 px-1 cursor-pointer {i % 2 === 1 ? 'bg-base-200' : ''}">
						<JournalXactRow {xact} onclick={onXactClick} formatNumbers />
					</div>
				{/each}
			</div>
			<div bind:this={sentinel}></div>
		{/if}
	</section>
</main>
