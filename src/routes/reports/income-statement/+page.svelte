<script lang="ts">
	import { onMount } from 'svelte';
	import { tick } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import AccordionSection from '#lib/components/AccordionSection.svelte';
	import IncomeExpenseChart from '#lib/components/IncomeExpenseChart.svelte';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { isMoney, loadFiatCurrencies } from '#lib/services/fiatCurrencies';
	import { SettingKeys, settings } from '#lib/settings';
	import { formatAmount } from '#lib/utils/formatter';

	interface DayEntry {
		date: string;
		label: string;
		amount: number;
	}

	interface MonthDetail {
		key: string;
		label: string;
		total: number;
		days: DayEntry[];
		isOutlier: boolean;
	}

	interface MonthGroup {
		key: string;
		label: string;
		income: MonthDetail;
		expenses: MonthDetail;
		net: number;
	}

	const currentYear = new Date().getFullYear();
	const availableYears = Array.from({ length: 10 }, (_, i) => currentYear - i);

	let selectedPeriod = $state('last12');
	let isLoading = $state(false);
	let error = $state<string | null>(null);
	let months = $state<string[]>([]);
	let incomeData = $state<number[]>([]);
	let expensesData = $state<number[]>([]);
	let monthGroups = $state<MonthGroup[]>([]);
	let expanded = $state(false);

	let maxIncome = $derived(incomeData.reduce((m, v) => Math.max(m, v), 1));
	let maxExpenses = $derived(expensesData.reduce((m, v) => Math.max(m, v), 1));
	let incomeTotal = $derived(incomeData.reduce((s, v) => s + v, 0));
	let expensesTotal = $derived(expensesData.reduce((s, v) => s + v, 0));
	let netTotal = $derived(incomeTotal - expensesTotal);

	function getLast12Months() {
		const now = new Date();
		const result: { key: string; label: string }[] = [];
		for (let i = 11; i >= 0; i--) {
			const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
			const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
			const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
			result.push({ key, label });
		}
		return result;
	}

	function getYearMonths(year: number) {
		const result: { key: string; label: string }[] = [];
		for (let m = 0; m < 12; m++) {
			const d = new Date(year, m, 1);
			const key = `${year}-${String(m + 1).padStart(2, '0')}`;
			const label = d.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
			result.push({ key, label });
		}
		return result;
	}

	function getMonthList() {
		if (selectedPeriod === 'last12') return getLast12Months();
		return getYearMonths(parseInt(selectedPeriod));
	}

	function lastDayOfMonth(yearMonth: string): string {
		const [y, m] = yearMonth.split('-').map(Number);
		const d = new Date(y, m, 0);
		return `${y}-${String(m).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
	}

	function toDateStr(raw: unknown): string {
		if (!raw) return '';
		const s = String(raw);
		if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
		const d = new Date(s);
		return isNaN(d.getTime()) ? s : d.toISOString().slice(0, 10);
	}

	function markOutliers(items: MonthDetail[]): MonthDetail[] {
		const vals = items.filter((m) => m.total > 0).map((m) => m.total);
		if (vals.length < 3) return items;
		const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
		const std = Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / vals.length);
		const threshold = 1.5 * std;
		return items.map((m) => ({
			...m,
			isOutlier: m.total > 0 && Math.abs(m.total - mean) > threshold
		}));
	}

	function txSearchUrl(
		accountPattern: string,
		monthKey: string | undefined = undefined,
		singleDate: string | undefined = undefined
	): string {
		const params = new URLSearchParams({ account: accountPattern });
		if (singleDate) {
			params.set('dateFrom', singleDate);
			params.set('dateTo', singleDate);
		} else if (monthKey) {
			params.set('dateFrom', monthKey + '-01');
			params.set('dateTo', lastDayOfMonth(monthKey));
		}
		return `/reports/tx-search?${params}`;
	}

	async function loadData() {
		isLoading = true;
		error = null;
		await tick();

		try {
			const currency = await settings.get<string>(SettingKeys.currency);
			await fullLedgerService.ensureLoaded();
			const fiat = await loadFiatCurrencies();

			const monthList = getMonthList();
			const dateFrom = monthList[0].key + '-01';
			const dateTo =
				selectedPeriod === 'last12'
					? new Date().toISOString().slice(0, 10)
					: lastDayOfMonth(monthList[11].key);

			const bql = `SELECT date, account, NUMBER(CONVERT(units(position), '${currency}')) AS number, currency WHERE (account ~ "^Income" OR account ~ "^Expenses") AND date >= ${dateFrom} AND date <= ${dateTo}`;
			const result = await fullLedgerService.query(bql);

			if (result?.errors?.length) {
				error = (result.errors as any[]).map((e) => e.message).join('; ');
				return;
			}

			const cols = result?.columns ?? [];
			const rows = result?.rows ?? [];
			const dateIdx = cols.indexOf('date');
			const accountIdx = cols.indexOf('account');
			const numberIdx = cols.indexOf('number');
			const currencyIdx = cols.indexOf('currency');

			if (dateIdx === -1 || accountIdx === -1 || numberIdx === -1) {
				error = 'Unexpected query result columns.';
				return;
			}

			const incomeMap = new Map<string, Map<string, number>>();
			const expenseMap = new Map<string, Map<string, number>>();
			for (const { key } of monthList) {
				incomeMap.set(key, new Map());
				expenseMap.set(key, new Map());
			}

			for (const row of rows as any[]) {
				// Skip held quantities (shares, fund units) — CONVERT multiplies their units
				// by the current market price, producing wildly inflated amounts. Money is
				// whatever the book marks `fiat: TRUE` (see #lib/services/fiatCurrencies).
				const origCurrency = currencyIdx !== -1 ? String(row[currencyIdx] ?? '') : (currency ?? '');
				if (!isMoney(fiat, origCurrency)) continue;

				const dateStr = toDateStr(row[dateIdx]);
				const monthKey = dateStr.slice(0, 7);
				const account = String(row[accountIdx] ?? '');
				const amount = parseFloat(String(row[numberIdx] ?? '0')) || 0;

				if (account.startsWith('Income') && incomeMap.has(monthKey)) {
					const dm = incomeMap.get(monthKey)!;
					dm.set(dateStr, (dm.get(dateStr) ?? 0) + -amount); // negate: income is negative in beancount
				} else if (account.startsWith('Expenses') && expenseMap.has(monthKey)) {
					const dm = expenseMap.get(monthKey)!;
					dm.set(dateStr, (dm.get(dateStr) ?? 0) + amount);
				}
			}

			function buildDetails(
				list: { key: string; label: string }[],
				map: Map<string, Map<string, number>>
			): MonthDetail[] {
				return list.map(({ key, label }) => {
					const dayMap = map.get(key) ?? new Map();
					const days: DayEntry[] = [...dayMap.entries()]
						.sort(([a], [b]) => b.localeCompare(a))
						.map(([date, amount]) => {
							const d = new Date(date + 'T00:00:00');
							return {
								date,
								label: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
								amount
							};
						});
					return {
						key,
						label,
						total: days.reduce((s, d) => s + d.amount, 0),
						days,
						isOutlier: false
					};
				});
			}

			const rawIncome = markOutliers(buildDetails(monthList, incomeMap));
			const rawExpenses = markOutliers(buildDetails(monthList, expenseMap));

			const incomeRev = [...rawIncome].reverse();
			const expenseRev = [...rawExpenses].reverse();
			months = incomeRev.map((m) => m.label);
			incomeData = incomeRev.map((m) => m.total);
			expensesData = expenseRev.map((m) => m.total);
			monthGroups = incomeRev.map((income, i) => ({
				key: income.key,
				label: income.label,
				income,
				expenses: expenseRev[i],
				net: income.total - expenseRev[i].total
			}));
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			isLoading = false;
		}
	}

	onMount(() => loadData());
</script>

<main class={['flex h-screen flex-col', { 'cursor-wait': isLoading }]}>
	<Toolbar title="Income Statement" />

	<div class="border-base-300 flex items-center gap-3 border-b px-4 py-2">
		<span class="text-base-content/60 text-sm font-medium">Period:</span>
		<select
			class="select select-bordered select-sm"
			bind:value={selectedPeriod}
			onchange={() => loadData()}
			disabled={isLoading}
		>
			<option value="last12">Last 12 months</option>
			{#each availableYears as year}
				<option value={String(year)}>{year}</option>
			{/each}
		</select>
	</div>

	<section class="grow touch-pan-y overflow-y-auto px-4 py-4">
		{#if isLoading}
			<div class="flex justify-center py-12">
				<span class="loading loading-spinner loading-md"></span>
			</div>
		{:else if error}
			<div class="border-error bg-error/10 text-error rounded-lg border p-3 font-mono text-sm">
				{error}
			</div>
		{:else}
			{#if months.length > 0}
				<IncomeExpenseChart {months} income={incomeData} expenses={expensesData} />
			{:else}
				<div class="text-base-content/50 py-12 text-center text-sm">No data available.</div>
			{/if}

			{#if monthGroups.length > 0}
				{#snippet headerTotals()}
					<div class="flex items-center gap-3 text-sm font-normal">
						<span class="text-success font-mono tabular-nums" title="Total income for the period">
							+{formatAmount(incomeTotal, 2)}
						</span>
						<span class="text-error font-mono tabular-nums" title="Total expenses for the period">
							-{formatAmount(expensesTotal, 2)}
						</span>
						<span
							class={['font-mono tabular-nums', netTotal >= 0 ? 'text-success' : 'text-error']}
							title="Net for the period"
						>
							Net {formatAmount(netTotal, 2)}
						</span>
					</div>
				{/snippet}

				<div class="mt-6 flex flex-col gap-3">
					<AccordionSection
						title="Monthly"
						{expanded}
						onToggle={() => (expanded = !expanded)}
						headerExtra={headerTotals}
					>
						<div class="divide-base-200 flex flex-col divide-y">
							{#each monthGroups as group (group.key)}
								<div class="py-2">
									<!-- Month header: name + net -->
									<div class="flex items-center justify-between py-1">
										<span class="text-sm font-medium">{group.label}</span>
										<span
											class={[
												'font-mono text-sm tabular-nums',
												group.net >= 0 ? 'text-success' : 'text-error'
											]}
										>
											Net {formatAmount(group.net, 2)}
										</span>
									</div>

									<!-- Income row -->
									<details class="group">
										<summary
											class="flex cursor-pointer list-none items-center justify-between py-1 [&::-webkit-details-marker]:hidden"
										>
											<div class="flex items-center gap-2">
												{#if group.income.isOutlier}
													<span class="text-warning text-xs font-bold" title="Unusual amount">
														!
													</span>
												{/if}
												<span class="text-base-content/60 w-16 text-xs">Income</span>
											</div>
											<div class="flex items-center gap-2">
												<div class="bg-base-300 h-1.5 w-12 overflow-hidden rounded-full">
													<div
														class="bg-success h-full rounded-full"
														style="width: {((group.income.total / maxIncome) * 100).toFixed(0)}%"
													></div>
												</div>
												<span
													class={[
														'w-24 text-right font-mono text-sm tabular-nums',
														{ 'text-warning': group.income.isOutlier }
													]}
												>
													{formatAmount(group.income.total, 2)}
												</span>
												<span
													class="text-base-content/40 text-xs transition-transform group-open:rotate-90"
												>
													▶
												</span>
											</div>
										</summary>
										<div class="mb-2 ml-4 flex flex-col">
											<a
												href={txSearchUrl('^Income', group.key)}
												class="text-primary px-2 py-1 text-xs hover:underline"
											>
												All transactions — {group.label}
											</a>
											{#each group.income.days as day}
												<a
													href={txSearchUrl('^Income', undefined, day.date)}
													class="hover:bg-base-200 flex items-center justify-between rounded px-2 py-1 text-sm"
												>
													<span class="text-base-content/70">{day.label}</span>
													<span class="font-mono tabular-nums">{formatAmount(day.amount, 2)}</span>
												</a>
											{/each}
										</div>
									</details>

									<!-- Expenses row -->
									<details class="group">
										<summary
											class="flex cursor-pointer list-none items-center justify-between py-1 [&::-webkit-details-marker]:hidden"
										>
											<div class="flex items-center gap-2">
												{#if group.expenses.isOutlier}
													<span class="text-warning text-xs font-bold" title="Unusual amount">
														!
													</span>
												{/if}
												<span class="text-base-content/60 w-16 text-xs">Expenses</span>
											</div>
											<div class="flex items-center gap-2">
												<div class="bg-base-300 h-1.5 w-12 overflow-hidden rounded-full">
													<div
														class="bg-error h-full rounded-full"
														style="width: {((group.expenses.total / maxExpenses) * 100).toFixed(
															0
														)}%"
													></div>
												</div>
												<span
													class={[
														'w-24 text-right font-mono text-sm tabular-nums',
														{ 'text-warning': group.expenses.isOutlier }
													]}
												>
													{formatAmount(group.expenses.total, 2)}
												</span>
												<span
													class="text-base-content/40 text-xs transition-transform group-open:rotate-90"
												>
													▶
												</span>
											</div>
										</summary>
										<div class="mb-2 ml-4 flex flex-col">
											<a
												href={txSearchUrl('^Expenses', group.key)}
												class="text-primary px-2 py-1 text-xs hover:underline"
											>
												All transactions — {group.label}
											</a>
											{#each group.expenses.days as day}
												<a
													href={txSearchUrl('^Expenses', undefined, day.date)}
													class="hover:bg-base-200 flex items-center justify-between rounded px-2 py-1 text-sm"
												>
													<span class="text-base-content/70">{day.label}</span>
													<span class="font-mono tabular-nums">{formatAmount(day.amount, 2)}</span>
												</a>
											{/each}
										</div>
									</details>
								</div>
							{/each}
						</div>
					</AccordionSection>
				</div>
			{/if}
		{/if}
	</section>
</main>
