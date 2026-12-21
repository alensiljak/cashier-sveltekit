<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import SearchableSelect from '#lib/components/SearchableSelect.svelte';
	import CashFlowChart from '#lib/components/CashFlowChart.svelte';
	import TimeRangeSelector, {
		type TimeRange,
		type TimeRangeState
	} from '#lib/components/TimeRangeSelector.svelte';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { isMoney, loadFiatCurrencies, type FiatCurrencies } from '#lib/services/fiatCurrencies';
	import { SettingKeys, settings } from '#lib/settings';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import { formatAmount } from '#lib/utils/formatter';
	import { writeReportState } from '#lib/utils/reportUrlState';
	import {
		bucketsBetween,
		defaultGranularity,
		type Bucket,
		type Granularity
	} from '#lib/utils/periodBuckets';
	import {
		accumulateBalance,
		applySign,
		bucketActivity,
		escapeAccountRegex,
		signForAccount,
		type FlowRow
	} from '#lib/utils/cashFlow';

	// URL is the source of truth (see reports/expense-trend): period/anchor or dateFrom/dateTo,
	// plus granularity, account and metric; written via writeReportState (a real replace-navigation, see reportUrlState.ts) on every change.
	const sp = page.url.searchParams;
	const urlDateFrom = sp.get('dateFrom');
	const urlDateTo = sp.get('dateTo');
	const urlPeriod = sp.get('period');
	const urlAnchor = sp.get('anchor');
	const urlGranularity = sp.get('granularity');
	const initialChip = urlDateFrom && urlDateTo ? 'custom' : (urlPeriod ?? 'rolling_12');
	const GRANULARITY_KEYS = ['day', 'week', 'month', 'quarter', 'year'];
	const initialGranularity = (
		urlGranularity && GRANULARITY_KEYS.includes(urlGranularity) ? urlGranularity : undefined
	) as Granularity | undefined;

	type Metric = 'activity' | 'balance';

	let selectedAccount = $state((sp.get('account') ?? '').replace(/^\^/, ''));
	let metric = $state<Metric>(sp.get('metric') === 'balance' ? 'balance' : 'activity');
	let allAccounts = $state<string[]>([]);
	let isLoading = $state(false);
	let error = $state<string | null>(null);
	let baseCurrency = $state('');
	/** The book's money, loaded before any row query, so `fetchRows` can filter on it. */
	let fiat = $state<FiatCurrencies>({ currencies: new Set(), declared: false });
	let currentRange = $state<TimeRange | null>(null);
	let currentRangeState = $state<TimeRangeState | null>(null);

	// Raw (unsigned) data from the last load; the metric toggle only re-derives from these.
	let buckets = $state<Bucket[]>([]);
	let activityRaw = $state<number[]>([]);
	let openingRaw = $state(0);
	let hasRows = $state(false);

	let sign = $derived(signForAccount(selectedAccount));
	let activity = $derived(applySign(activityRaw, sign));
	let balance = $derived(applySign(accumulateBalance(activityRaw, openingRaw), sign));
	let values = $derived(metric === 'activity' ? activity : balance);
	let labels = $derived(buckets.map((b) => b.label));
	let openingSigned = $derived(openingRaw === 0 ? 0 : openingRaw * sign);
	let total = $derived(activity.reduce((a, b) => a + b, 0));
	let average = $derived(activity.length ? total / activity.length : 0);
	let endBalance = $derived(balance.length ? balance[balance.length - 1] : openingSigned);
	let isExpense = $derived(selectedAccount.split(':')[0] === 'Expenses');
	let hasData = $derived(
		buckets.length > 0 && (hasRows || (metric === 'balance' && openingRaw !== 0))
	);

	function toDateStr(raw: unknown): string {
		if (!raw) return '';
		const s = String(raw);
		if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
		const d = new Date(s);
		return isNaN(d.getTime()) ? s : d.toISOString().slice(0, 10);
	}

	function txSearchUrl(accountPattern: string, dateFrom: string, dateTo: string): string {
		return `/reports/tx-search?${new URLSearchParams({ account: accountPattern, dateFrom, dateTo })}`;
	}

	function syncUrl() {
		const custom = currentRangeState?.chip === 'custom';
		void writeReportState({
			dateFrom: custom ? currentRange?.dateFrom : undefined,
			dateTo: custom ? currentRange?.dateTo : undefined,
			period: custom ? undefined : currentRangeState?.chip,
			anchor: custom ? undefined : currentRangeState?.anchor,
			granularity: currentRangeState?.granularity,
			account: selectedAccount,
			metric
		});
	}

	function setMetric(m: Metric) {
		metric = m;
		syncUrl();
	}

	async function loadAccounts() {
		try {
			await fullLedgerService.ensureLoaded();
			const result = await fullLedgerService.query(
				`SELECT account FROM #accounts WHERE account ~ "^(Assets|Liabilities|Equity|Income|Expenses)" AND close IS NULL ORDER BY account`
			);
			if (!result?.errors?.length) {
				const idx = (result?.columns ?? []).indexOf('account');
				if (idx !== -1) {
					allAccounts = (result?.rows ?? []).map((row) => String((row as any[])[idx] ?? ''));
				}
			}
			if (selectedAccount && !allAccounts.includes(selectedAccount)) {
				allAccounts = [selectedAccount, ...allAccounts];
			}
		} catch (e) {
			console.error('Error loading accounts:', e);
		}
	}

	// Run a query returning (date, number, currency) rows; skips commodity positions.
	async function fetchRows(where: string, currency: string): Promise<FlowRow[] | null> {
		const bql = `SELECT date, NUMBER(CONVERT(units(position), '${currency}')) AS number, currency WHERE ${where}`;
		const result = await fullLedgerService.query(bql);
		if (result?.errors?.length) {
			error = (result.errors as any[]).map((e) => e.message).join('; ');
			return null;
		}
		const cols = result?.columns ?? [];
		const dateIdx = cols.indexOf('date');
		const numberIdx = cols.indexOf('number');
		const currencyIdx = cols.indexOf('currency');
		if (dateIdx === -1 || numberIdx === -1) {
			error = 'Unexpected query result columns.';
			return null;
		}
		const out: FlowRow[] = [];
		for (const row of (result?.rows ?? []) as any[]) {
			// Skip held quantities (shares, fund units): CONVERT would multiply units by the
			// market price, inflating amounts. Money is what the book marks `fiat: TRUE`
			// (see #lib/services/fiatCurrencies).
			const orig = currencyIdx !== -1 ? String(row[currencyIdx] ?? '') : currency;
			if (!isMoney(fiat, orig)) continue;
			out.push({
				date: toDateStr(row[dateIdx]),
				amount: parseFloat(String(row[numberIdx] ?? '0')) || 0
			});
		}
		return out;
	}

	async function loadData(range: TimeRange, state: TimeRangeState) {
		currentRange = range;
		currentRangeState = state;
		syncUrl();

		if (!selectedAccount) {
			buckets = [];
			activityRaw = [];
			return;
		}
		if (!/^[\p{L}\p{N}:_-]+$/u.test(selectedAccount)) {
			error = 'Invalid account name.';
			return;
		}

		isLoading = true;
		error = null;
		await tick();

		try {
			const currency = (await settings.get<string>(SettingKeys.currency)) ?? 'EUR';
			baseCurrency = currency;
			await fullLedgerService.ensureLoaded();
			fiat = await loadFiatCurrencies();

			const g = state.granularity ?? defaultGranularity(range.dateFrom, range.dateTo);
			const list = bucketsBetween(range.dateFrom, range.dateTo, g);
			const acct = `account ~ "^${escapeAccountRegex(selectedAccount)}"`;

			const rows = await fetchRows(
				`${acct} AND date >= ${range.dateFrom} AND date <= ${range.dateTo}`,
				currency
			);
			if (!rows) return;
			// One extra query for everything before the range (needed for the Balance metric).
			const before = await fetchRows(`${acct} AND date < ${range.dateFrom}`, currency);
			if (!before) return;

			buckets = list;
			activityRaw = bucketActivity(rows, list, g);
			openingRaw = before.reduce((s, r) => s + r.amount, 0);
			hasRows = rows.length > 0;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			isLoading = false;
		}
	}

	function reload() {
		if (currentRange && currentRangeState) loadData(currentRange, currentRangeState);
		else syncUrl();
	}

	function handleBarClick(index: number) {
		const b = buckets[index];
		if (!b || !selectedAccount) return;
		goto(txSearchUrl(`^${selectedAccount}`, b.dateFrom, b.dateTo));
	}

	onMount(loadAccounts);
</script>

<main class={['flex h-screen flex-col', { 'cursor-wait': isLoading }]}>
	<Toolbar title="Cash Flow">
		{#snippet actions()}
			<HelpButton topic="report-cash-flow" />
		{/snippet}
	</Toolbar>

	<div class="border-b border-base-300 px-4 py-2">
		<SearchableSelect
			bind:value={selectedAccount}
			options={allAccounts}
			placeholder="Select an account..."
			onchange={reload}
		/>
	</div>

	<div class="border-b border-base-300 px-4 py-3">
		<TimeRangeSelector
			onselect={loadData}
			initial={initialChip}
			initialAnchor={urlAnchor ?? undefined}
			initialCustomFrom={urlDateFrom ?? undefined}
			initialCustomTo={urlDateTo ?? undefined}
			showGranularity
			{initialGranularity}
		/>
	</div>

	<div class="px-4 pt-3">
		<div class="join">
			<button
				class={['btn btn-sm join-item', { 'btn-active': metric === 'activity' }]}
				onclick={() => setMetric('activity')}
			>
				Activity
			</button>
			<button
				class={['btn btn-sm join-item', { 'btn-active': metric === 'balance' }]}
				onclick={() => setMetric('balance')}
			>
				Balance
			</button>
		</div>
	</div>

	<section class="grow overflow-y-auto touch-pan-y px-4 py-4">
		{#if !selectedAccount}
			<div class="py-12 text-center text-base-content/50 text-sm">
				Select an account to view its cash flow.
			</div>
		{:else if isLoading}
			<div class="flex justify-center py-12">
				<span class="loading loading-spinner loading-md"></span>
			</div>
		{:else if error}
			<div class="rounded-lg border border-error bg-error/10 p-3 text-error text-sm font-mono">
				{error}
			</div>
		{:else if !hasData}
			<div class="py-12 text-center text-base-content/50 text-sm">
				No data available for this account in the selected period.
			</div>
		{:else}
			<div class="mb-4 flex items-baseline justify-between gap-2">
				{#if metric === 'activity'}
					<span class="text-sm font-medium text-base-content/60">
						Total <span class="text-xs">(avg {formatAmount(average)} / period)</span>
					</span>
					<span class="font-mono text-lg tabular-nums">{formatAmount(total)} {baseCurrency}</span>
				{:else}
					<span class="text-sm font-medium text-base-content/60">
						{formatAmount(openingSigned)} → {formatAmount(endBalance)}
						<span class="text-xs">(change {formatAmount(endBalance - openingSigned)})</span>
					</span>
					<span class="font-mono text-lg tabular-nums">
						{formatAmount(endBalance)}
						{baseCurrency}
					</span>
				{/if}
			</div>

			<CashFlowChart
				{labels}
				{values}
				currency={baseCurrency}
				mode={metric}
				neutral={isExpense}
				onclick={metric === 'activity' ? handleBarClick : undefined}
			/>
		{/if}
	</section>
</main>
