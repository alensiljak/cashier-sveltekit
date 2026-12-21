<script lang="ts">
	import { tick } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import ChartBar from '@lucide/svelte/icons/chart-bar';
	import ChartPie from '@lucide/svelte/icons/chart-pie';
	import Funnel from '@lucide/svelte/icons/funnel';
	import FunnelX from '@lucide/svelte/icons/funnel-x';
	import ListFilter from '@lucide/svelte/icons/list-filter';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import TimeRangeSelector, {
		type PeriodKey,
		type TimeRange,
		type TimeRangeState
	} from '#lib/components/TimeRangeSelector.svelte';
	import ExpensesBarChart from '#lib/components/ExpensesBarChart.svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import DrilldownDonutChart from '#lib/components/DrilldownDonutChart.svelte';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { SettingKeys, settings } from '#lib/settings';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import {
		decodeDrillPath,
		encodeDrillPath,
		pushReportState,
		writeReportState
	} from '#lib/utils/reportUrlState';
	import { accountsPattern, buildTree, getSliceView, type Slice } from '#lib/utils/expenseSlices';

	type ChartType = 'bar' | 'donut';
	// Chart type and label style are view state like the period: seeded from the URL (so Back
	// from tx-search restores them, since the page is remounted) and written back on change.
	let chartType = $state<ChartType>(
		page.url.searchParams.get('chart') === 'donut' ? 'donut' : 'bar'
	);
	let isLoading = $state(false);
	let error = $state<string | null>(null);

	// Raw data from the ledger query (all expense accounts for the period)
	let rawLabels = $state<string[]>([]);
	let rawValues = $state<number[]>([]);

	// Filter state: hiddenAccounts persisted; filterEnabled is session-only,
	// defaulting to true whenever hidden accounts are configured.
	let hiddenAccounts = $state<string[]>([]);
	let filterEnabled = $state(false);
	let filterSettingsLoaded = false;

	let currentPeriod = $state<TimeRange | null>(null);
	// The selector's (chip, anchor) as last reported; lets drill/depth changes rewrite the URL
	// without losing the selected period.
	let selection: { range: TimeRange; state: TimeRangeState } | null = null;
	let currency = $state('');

	// Periods this report offers (the selector's default set plus Day, Week and Quarter).
	const PRESETS: PeriodKey[] = [
		'day',
		'week',
		'month',
		'quarter',
		'rolling_3',
		'rolling_12',
		'year',
		'custom'
	];

	// Donut view state lives in the URL (read reactively): `path` is the drill path, `depth` is
	// "all" for individual accounts (absent = second level). Drilling pushes history entries, so
	// Back steps up a level; the period params ride along unchanged.
	type LabelMode = 'legend' | 'ring';
	let labelMode = $state<LabelMode>(
		page.url.searchParams.get('labels') === 'ring' ? 'ring' : 'legend'
	);
	const drillParam = $derived(page.url.searchParams.get('path'));
	const depth = $derived<2 | 'all'>(page.url.searchParams.get('depth') === 'all' ? 'all' : 2);

	// The URL is the source of truth for which period is showing, read once on load:
	// - ?period=&anchor= identifies an exact period (e.g. "month" + "2025-11-15") — used both
	//   for external deep-links (e.g. from the Expense Trend report's "Other" bucket, which
	//   points at one specific month) and for this page's own bookkeeping, written via
	//   replaceState on every selection so the Back button restores it exactly rather than
	//   always landing back on the hardcoded default. Being an absolute date, it stays
	//   correct however long the link sits around, unlike a "steps back from today" offset.
	// - ?dateFrom=&dateTo= (no ?period=) seeds the Custom chip, the one shape an anchor can't
	//   express (an arbitrary two-date range).
	// With none of these present (report opened fresh from the nav), TimeRangeSelector's own
	// default applies.
	const urlDateFrom = page.url.searchParams.get('dateFrom');
	const urlDateTo = page.url.searchParams.get('dateTo');
	const urlPeriod = page.url.searchParams.get('period');
	const urlAnchor = page.url.searchParams.get('anchor');
	const isLinked = !!(urlDateFrom && urlDateTo);
	const initialChip = isLinked ? 'custom' : (urlPeriod ?? 'month');
	const initialAnchor = urlAnchor ?? undefined;

	// Visible data: apply filter only when enabled AND there is something to hide
	const chartLabels = $derived.by(() => {
		if (!filterEnabled || hiddenAccounts.length === 0) return rawLabels;
		const hidden = new Set(hiddenAccounts);
		return rawLabels.filter((l) => !hidden.has(l));
	});

	const chartValues = $derived.by(() => {
		if (!filterEnabled || hiddenAccounts.length === 0) return rawValues;
		const hidden = new Set(hiddenAccounts);
		return rawLabels.flatMap((l, i) => (hidden.has(l) ? [] : [rawValues[i]]));
	});

	const expenseTotal = $derived(chartValues.reduce((sum, v) => sum + v, 0));

	const tree = $derived(
		buildTree(chartLabels.map((account, i) => ({ account, number: chartValues[i] })))
	);
	const view = $derived(getSliceView(tree, decodeDrillPath(drillParam), depth));

	/** URL params for the current period plus the given donut view state. */
	function urlState(path: string[], d: 2 | 'all') {
		if (!selection) return {};
		const custom = selection.state.chip === 'custom';
		return {
			dateFrom: custom ? selection.range.dateFrom : undefined,
			dateTo: custom ? selection.range.dateTo : undefined,
			period: custom ? undefined : selection.state.chip,
			anchor: custom ? undefined : selection.state.anchor,
			path: encodeDrillPath(path),
			depth: d === 'all' ? 'all' : undefined,
			chart: chartType === 'donut' ? 'donut' : undefined,
			labels: labelMode === 'ring' ? 'ring' : undefined
		};
	}

	function setChartType(t: ChartType) {
		chartType = t;
		void writeReportState(urlState(decodeDrillPath(drillParam), depth));
	}

	function setLabelMode(m: LabelMode) {
		labelMode = m;
		void writeReportState(urlState(decodeDrillPath(drillParam), depth));
	}

	function drillTo(path: string[]) {
		void pushReportState(urlState(path, depth));
	}

	function handleSliceClick(slice: Slice) {
		if (slice.hasChildren)
			drillTo([...view.path, slice.key]); // includes the "Other" group
		else handleBarClick(slice.key);
	}

	function setDepth(d: 2 | 'all') {
		if (d === depth) return;
		// A different depth lists different items, so a drill path no longer applies.
		void writeReportState(urlState([], d));
	}

	// Back/Forward changes the drill path without going through the selector, so the entry we
	// land on may carry an older period than the one now selected: rewrite it (replace) to match.
	$effect(() => {
		void drillParam;
		if (selection) void writeReportState(urlState(decodeDrillPath(drillParam), depth));
	});

	/** Transactions for every account listed at the current level (Other's members included). */
	function showLevelTransactions() {
		if (!currentPeriod || view.accounts.length === 0) return;
		const params = new URLSearchParams({
			account: accountsPattern(view.accounts),
			dateFrom: currentPeriod.dateFrom,
			dateTo: currentPeriod.dateTo
		});
		goto(`/reports/tx-search?${params}`);
	}

	function handleBarClick(account: string) {
		if (!currentPeriod) return;
		const params = new URLSearchParams({
			account,
			dateFrom: currentPeriod.dateFrom,
			dateTo: currentPeriod.dateTo
		});
		goto(`/reports/tx-search?${params}`);
	}

	async function loadExpenses(period: TimeRange, state: TimeRangeState) {
		currentPeriod = period;
		selection = { range: period, state };

		isLoading = true;
		error = null;
		await tick();

		try {
			// Keep the URL in sync with the current selection (replacing, not pushing, so
			// stepping through periods doesn't spam browser history) so a later Back navigation
			// restores this exact period instead of the component's hardcoded default.
			// Done after the settings/ledger awaits: the first call comes from the child's
			// onMount, before SvelteKit's root component is set, and replaceState would
			// crash on `root.$set` if invoked synchronously here.

			// Load hidden accounts once per page lifetime so changes from the
			// filter page are picked up on first period load after returning.
			if (!filterSettingsLoaded) {
				filterSettingsLoaded = true;
				hiddenAccounts = (await settings.get<string[]>(SettingKeys.expensesHiddenAccounts)) ?? [];
				// Default: filter is ON whenever there is something to hide.
				filterEnabled = hiddenAccounts.length > 0;
			}

			const defaultCurrency = await settings.get<string>(SettingKeys.currency);
			currency = defaultCurrency ?? '';
			await fullLedgerService.ensureLoaded();

			// Keep the drill path/depth already in the URL; only the period part changes here.
			void writeReportState(urlState(decodeDrillPath(drillParam), depth));

			const bql = `SELECT account, NUMBER(CONVERT(units(position), "${defaultCurrency}")) AS number WHERE account ~ "^Expenses" AND date >= ${period.dateFrom} AND date <= ${period.dateTo}`;
			const result = await fullLedgerService.query(bql);

			if (result?.errors?.length) {
				error = (result.errors as any[]).map((e) => e.message).join('; ');
				rawLabels = [];
				rawValues = [];
				return;
			}

			const columns = result?.columns ?? [];
			const rows = result?.rows ?? [];

			const accountIdx = columns.indexOf('account');
			const numberIdx = columns.indexOf('number');

			if (accountIdx === -1 || numberIdx === -1) {
				error = 'Unexpected query result columns.';
				return;
			}

			// Aggregate amounts per account
			const totals = new Map<string, number>();
			for (const row of rows as any[]) {
				const account = String(row[accountIdx] ?? '');
				const amount = parseFloat(String(row[numberIdx] ?? '0')) || 0;
				totals.set(account, (totals.get(account) ?? 0) + amount);
			}

			// Sort descending by amount
			const sorted = [...totals.entries()].sort((a, b) => b[1] - a[1]);

			rawLabels = sorted.map(([acc]) => acc);
			rawValues = sorted.map(([, val]) => val);
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			isLoading = false;
		}
	}

	function toggleFilter() {
		filterEnabled = !filterEnabled;
	}
</script>

<main class={['flex h-screen flex-col', { 'cursor-wait': isLoading }]}>
	<Toolbar title="Expense Categories">
		{#snippet actions()}
			<!-- Filter toggle: always visible; icon shows what clicking will do -->
			<button
				class="btn btn-ghost btn-sm btn-square"
				onclick={toggleFilter}
				title={filterEnabled ? 'Disable filter' : 'Enable filter'}
			>
				{#if filterEnabled}
					<FunnelX size={18} />
				{:else}
					<Funnel size={18} class="opacity-50" />
				{/if}
			</button>
			<!-- Open filter settings -->
			<button
				class="btn btn-ghost btn-sm btn-square"
				onclick={() => goto('/reports/expenses/filter')}
				title="Edit expense filter"
			>
				<ListFilter size={18} />
			</button>
			<HelpButton topic="report-expenses" />
		{/snippet}
	</Toolbar>

	<!-- Time range selector + chart type toggle -->
	<div class="flex items-start gap-3 border-b border-base-300 px-4 py-3">
		<TimeRangeSelector
			onselect={loadExpenses}
			presets={PRESETS}
			initial={initialChip}
			{initialAnchor}
			initialCustomFrom={urlDateFrom ?? undefined}
			initialCustomTo={urlDateTo ?? undefined}
		/>
		<div class="ml-auto flex gap-1">
			<button
				class={[
					'btn btn-sm btn-square',
					{ 'btn-primary': chartType === 'bar', 'btn-ghost': chartType !== 'bar' }
				]}
				aria-pressed={chartType === 'bar'}
				onclick={() => setChartType('bar')}
				title="Bar chart"
			>
				<ChartBar size={16} />
			</button>
			<button
				class={[
					'btn btn-sm btn-square',
					{ 'btn-primary': chartType === 'donut', 'btn-ghost': chartType !== 'donut' }
				]}
				aria-pressed={chartType === 'donut'}
				onclick={() => setChartType('donut')}
				title="Donut chart"
			>
				<ChartPie size={16} />
			</button>
		</div>
	</div>

	{#if chartType === 'donut' && !isLoading && !error && chartLabels.length > 0}
		<!-- Donut controls: depth, label mode, and the drill breadcrumb -->
		<div class="flex flex-wrap items-center gap-2 border-b border-base-300 px-4 py-2">
			<div class="join" role="group" aria-label="Account depth">
				<button
					class={['join-item btn btn-xs', { 'btn-primary': depth === 2 }]}
					onclick={() => setDepth(2)}
				>
					Level 2
				</button>
				<button
					class={['join-item btn btn-xs', { 'btn-primary': depth === 'all' }]}
					onclick={() => setDepth('all')}
				>
					All accounts
				</button>
			</div>
			<div class="join ml-auto" role="group" aria-label="Label style">
				<button
					class={['join-item btn btn-xs', { 'btn-primary': labelMode === 'legend' }]}
					onclick={() => setLabelMode('legend')}
				>
					Legend
				</button>
				<button
					class={['join-item btn btn-xs', { 'btn-primary': labelMode === 'ring' }]}
					onclick={() => setLabelMode('ring')}
				>
					Labels
				</button>
			</div>
			{#if view.path.length > 0}
				<nav class="flex w-full flex-wrap items-center gap-1 text-sm" aria-label="Drill path">
					{#each view.crumbs as crumb, i (i)}
						{#if i > 0}<ChevronRight size={14} class="opacity-50" />{/if}
						{#if i === view.crumbs.length - 1}
							<span class="font-medium">{crumb.label}</span>
						{:else}
							<button class="link link-hover" onclick={() => drillTo(crumb.path)}>
								{crumb.label}
							</button>
						{/if}
					{/each}
				</nav>
			{/if}
		</div>
	{/if}

	<!-- Chart area -->
	<section class="grow overflow-y-auto touch-pan-y px-4 py-2">
		{#if isLoading}
			<div class="flex justify-center py-12">
				<span class="loading loading-spinner loading-md"></span>
			</div>
		{:else if error}
			<div class="rounded-lg border border-error bg-error/10 p-3 text-error text-sm font-mono">
				{error}
			</div>
		{:else if chartLabels.length === 0}
			<div class="py-12 text-center text-base-content/50 text-sm">
				No expense data for this period.
			</div>
		{:else if chartType === 'bar'}
			<ExpensesBarChart labels={chartLabels} values={chartValues} onclick={handleBarClick} />
		{:else}
			<DrilldownDonutChart
				slices={view.slices}
				total={view.total}
				{currency}
				labels={labelMode}
				onslice={handleSliceClick}
			/>
			<div class="flex justify-center py-3">
				<button class="btn btn-outline btn-sm" onclick={showLevelTransactions}>
					Transactions
				</button>
			</div>
		{/if}
	</section>

	<!-- Total (the donut shows its own in the center) -->
	{#if chartType === 'bar' && chartValues.length > 0}
		<div
			class="flex items-center justify-end gap-2 px-4 py-2 border-t border-base-300 text-sm font-medium"
		>
			{#if filterEnabled && hiddenAccounts.length > 0}
				<span class="text-xs text-primary opacity-70">filtered</span>
			{/if}
			<span class="text-base-content/60">Total:</span>
			<span>{expenseTotal.toFixed(2)}</span>
		</div>
	{/if}
</main>
