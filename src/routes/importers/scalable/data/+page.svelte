<script lang="ts">
	import { onMount } from 'svelte';
	import Toolbar from '#lib/components/Toolbar.svelte';
	import HelpButton from '#lib/help/HelpButton.svelte';
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CircleXIcon from '@lucide/svelte/icons/circle-x';
	import CirclePlusIcon from '@lucide/svelte/icons/circle-plus';
	import ScanSearchIcon from '@lucide/svelte/icons/scan-search';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import { loadImporterConfig, saveImporterConfig } from '#lib/importers/config';
	import type { ScalableConfig } from '#lib/importers/scalable/config';
	import { scalableBuiltInDefaults } from '#lib/importers/scalable/config';
	import { loadAuth, ScalableAuth } from '#lib/importers/scalable/auth';
	import { McpClient, McpError } from '#lib/importers/scalable/mcp';
	import {
		getAccountProfile,
		getPortfolioCashBreakdown,
		getPortfolioHoldings,
		getPortfolioOverview,
		getTransactionDetails,
		listAccessiblePortfolios,
		listPortfolioTransactions,
		type ScCashBreakdown,
		type ScHolding,
		type ScOverview,
		type ScPortfolio,
		type ScTransaction,
		type ScTransactionDetails
	} from '#lib/importers/scalable/api';
	import { formatAmount } from '#lib/utils/formatter';
	import { formatDate } from '#lib/utils/dates';
	import { goto } from '$app/navigation';
	import type { Xact } from '#lib/data/model';
	import { xact as stagedXact, xactId as stagedXactId } from '#lib/data/mainStore';
	import {
		loadDistributionKinds,
		loadFullXact,
		loadOpenAccountNames,
		loadOpenPositions,
		loadSymbolIsins,
		missingAccounts
	} from '#lib/importers/existing';
	import { matchDistribution, type MatchResult } from '#lib/importers/scalable/match';
	import { brokerAccountRoot, layeredCashTemplate } from '#lib/importers/distribution';
	import { loadCommonDefaults, type CommonDefaults } from '#lib/accountResolution/defaults';
	import {
		isImportableDistribution,
		mapDistribution,
		scalableSymbolMap,
		type ScalableMappingEnv
	} from '#lib/importers/scalable/records';
	import Notifier from '#lib/utils/notifier';

	const PAGE_SIZE = 20;

	let connected = $state(false);
	let loading = $state(false);
	let error = $state('');
	let portfolios = $state<ScPortfolio[]>([]);
	let portfolioId = $state<string | undefined>(undefined);
	let profileName = $state('');
	let overview = $state<ScOverview | null>(null);
	let cash = $state<ScCashBreakdown | null>(null);
	let holdings = $state<ScHolding[]>([]);
	let transactions = $state<ScTransaction[]>([]);
	let nextCursor = $state<string | null>(null);
	let totalCount = $state(0);
	let loadingMore = $state(false);
	let kindFilter = $state('');
	let search = $state('');
	let openTxIds = $state<Record<string, boolean>>({});
	let prefetching = $state(false);
	let txDetails = $state<Record<string, ScTransactionDetails | { error: string }>>({});
	let config = $state<ScalableConfig>({});
	let mappingEnv = $state<ScalableMappingEnv | null>(null);
	let bookContextFailed = $state(false);
	let matchResults = $state<Record<string, MatchResult>>({});
	let matchBusy = $state<string | null>(null);
	let matchViews = $state<Record<string, Xact>>({});
	let actionError = $state('');

	let client: McpClient | null = null;

	onMount(async () => {
		connected = (await loadAuth()) !== null;
		if (!connected) return; // The template below points at the Importers page.
		config = (await loadImporterConfig<ScalableConfig>('scalable')) ?? {};
		client = new McpClient({ tokenSource: new ScalableAuth() });
		try {
			loading = true;
			const [profile, ps] = await Promise.all([
				getAccountProfile(client),
				listAccessiblePortfolios(client)
			]);
			profileName =
				profile.profile?.displayName ??
				[profile.profile?.firstName, profile.profile?.lastName].filter(Boolean).join(' ');
			portfolios = ps.portfolios ?? [];
			portfolioId =
				config.portfolioId ?? ps.resolution?.autoResolvedPortfolioId ?? portfolios[0]?.portfolioId;
			await Promise.all([loadData(), loadBookContext()]);
			prefetchDetails();
		} catch (e) {
			error = e instanceof McpError || e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	});

	async function loadData() {
		if (!client || !portfolioId) return;
		const [o, c, h, t] = await Promise.all([
			getPortfolioOverview(client, portfolioId),
			getPortfolioCashBreakdown(client, portfolioId),
			getPortfolioHoldings(client, portfolioId),
			listPortfolioTransactions(client, { portfolioId, pageSize: PAGE_SIZE })
		]);
		overview = o;
		cash = c;
		holdings = h.holdings ?? [];
		transactions = t.transactions ?? [];
		nextCursor = t.page?.nextCursor ?? null;
		totalCount = t.page?.totalCount ?? transactions.length;
		openTxIds = {};
		txDetails = {};
		matchResults = {};
		matchViews = {};
		actionError = '';
	}

	async function refresh() {
		if (!client) return;
		loading = true;
		error = '';
		try {
			await Promise.all([loadData(), loadBookContext()]);
			prefetchDetails();
		} catch (e) {
			error = e instanceof McpError || e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	async function loadMore() {
		if (!client || !nextCursor) return;
		loadingMore = true;
		try {
			const t = await listPortfolioTransactions(client, {
				portfolioId,
				pageSize: PAGE_SIZE,
				cursor: nextCursor
			});
			transactions = [...transactions, ...(t.transactions ?? [])];
			nextCursor = t.page?.nextCursor ?? null;
			totalCount = t.page?.totalCount ?? totalCount;
			prefetchDetails();
		} catch (e) {
			error = e instanceof McpError || e instanceof Error ? e.message : String(e);
		} finally {
			loadingMore = false;
		}
	}

	/**
	 * Loads details for all listed transactions in the background and runs the
	 * duplicate match for importable ones, so the row icons show match status
	 * without expanding each row.
	 */
	async function prefetchDetails() {
		if (!client || !portfolioId || prefetching) return;
		prefetching = true;
		try {
			for (const t of transactions) {
				if (t.id in txDetails) continue;
				try {
					txDetails[t.id] = await getTransactionDetails(client, t.id, portfolioId);
				} catch (e) {
					txDetails[t.id] = { error: e instanceof Error ? e.message : String(e) };
				}
			}
			if (!mappingEnv) return;
			for (const t of transactions) {
				if (matchResults[t.id]) continue;
				const d = detailsOf(t.id);
				if (!d || !isImportableDistribution(d)) continue;
				try {
					matchResults[t.id] = await matchDistribution(d, mappingEnv.config, matchOptions(t.id));
				} catch {
					// Leave unmatched; the user can retry from the row icon.
				}
			}
		} finally {
			prefetching = false;
		}
	}

	async function toggleTx(tx: ScTransaction) {
		if (openTxIds[tx.id]) {
			delete openTxIds[tx.id];
			return;
		}
		openTxIds[tx.id] = true;
		actionError = '';
		if (!(tx.id in txDetails) && client) {
			try {
				txDetails[tx.id] = await getTransactionDetails(client, tx.id, portfolioId);
			} catch (e) {
				txDetails[tx.id] = { error: e instanceof Error ? e.message : String(e) };
			}
		}
	}

	/** Book context for mapping and matching: symbol pairs, distribution kinds, open positions. */
	async function loadBookContext() {
		try {
			const [pairs, kinds] = await Promise.all([loadSymbolIsins(), loadDistributionKinds()]);
			// The holdings heuristic and the lower resolution layers are enhancements:
			// mapping still works without them.
			let positions: Map<string, string[]> | undefined;
			try {
				positions = await loadOpenPositions();
			} catch {
				positions = undefined;
			}
			let defaults: CommonDefaults | undefined;
			try {
				defaults = await loadCommonDefaults();
			} catch {
				defaults = undefined;
			}
			let names: string[] | undefined;
			try {
				names = [...(await loadOpenAccountNames())];
			} catch {
				names = undefined;
			}
			mappingEnv = {
				config,
				symbols: scalableSymbolMap(pairs, config),
				distributionKinds: kinds,
				openPositions: positions,
				accountRoot: brokerAccountRoot(
					config.brokerName,
					layeredCashTemplate(config, {
						commonDefaults: defaults,
						builtInDefaults: scalableBuiltInDefaults
					})
				),
				commonDefaults: defaults,
				accountNames: names,
				warnings: []
			};
			bookContextFailed = false;
		} catch (e) {
			mappingEnv = null;
			bookContextFailed = true;
			Notifier.warning(
				`Could not read the book context (${e instanceof Error ? e.message : e}); distribution actions are unavailable until the next refresh.`
			);
		}
	}

	function detailsOf(id: string): ScTransactionDetails | undefined {
		const d = txDetails[id];
		return d && !('error' in d) ? d : undefined;
	}

	/** Whether the row's details record is an importable distribution. */
	function importable(id: string): boolean {
		const d = detailsOf(id);
		return d !== undefined && isImportableDistribution(d);
	}

	function isMatched(id: string): boolean {
		const r = matchResults[id];
		return r !== undefined && r.status !== 'none';
	}

	function matchBadge(id: string): string {
		const r = matchResults[id];
		if (!r || r.status === 'none') return '';
		return r.status === 'fallback' ? 'Already recorded (loose match)' : 'Already recorded';
	}

	/** Label/value pairs of the recorded transaction a row matched. */
	function matchViewRows(id: string): [string, string][] {
		const mv = matchViews[id];
		if (!mv) return [];
		const rows: [string, string][] = [['Recorded', `${mv.date} ${mv.payee}`.trim()]];
		for (const p of mv.postings) {
			rows.push(['', `${p.account} ${p.amount ?? ''} ${p.currency}`.trim()]);
		}
		return rows;
	}

	/** Recorded transaction ids other rows already matched; kept one-to-one. */
	function claimedIds(exceptId: string): Set<number> {
		const ids = new Set<number>();
		for (const [id, r] of Object.entries(matchResults)) {
			if (id !== exceptId && r.status !== 'none' && r.match.xact.id !== undefined) {
				ids.add(r.match.xact.id);
			}
		}
		return ids;
	}

	/**
	 * The match options: the ids other rows claimed, plus the resolution layers,
	 * so the fallback looks up the same cash account the mapping books on.
	 */
	function matchOptions(exceptId: string) {
		return {
			excludeIds: claimedIds(exceptId),
			commonDefaults: mappingEnv?.commonDefaults,
			accountNames: mappingEnv?.accountNames,
			accountRoot: mappingEnv?.accountRoot
		};
	}

	async function runMatch(tx: ScTransaction) {
		const d = detailsOf(tx.id);
		if (!d || !mappingEnv) return;
		matchBusy = tx.id;
		actionError = '';
		try {
			matchResults[tx.id] = await matchDistribution(d, mappingEnv.config, matchOptions(tx.id));
		} catch (e) {
			actionError = e instanceof Error ? e.message : String(e);
		} finally {
			matchBusy = null;
		}
	}

	async function viewMatch(tx: ScTransaction) {
		const result = matchResults[tx.id];
		if (!result || result.status === 'none') return;
		openTxIds[tx.id] = true;
		matchViews[tx.id] = await loadFullXact(result.match.xact);
	}

	/**
	 * Maps the row's record and stages it in the transaction editor; nothing is
	 * written yet. The match guard runs first: an exact match blocks the create
	 * (no double booking), a loose match warns but proceeds — the editor is the
	 * override.
	 */
	async function createFrom(tx: ScTransaction) {
		const d = detailsOf(tx.id);
		if (!d || !mappingEnv) return;
		actionError = '';
		matchBusy = tx.id;
		try {
			const result = await matchDistribution(d, mappingEnv.config, matchOptions(tx.id));
			matchResults[tx.id] = result;
			if (result.status === 'exact') {
				actionError = 'Already recorded — Create cancelled. Tap the matched badge to see it.';
				return;
			}
			if (result.status === 'fallback') {
				Notifier.warning('Possible duplicate (loose match) — check the editor before confirming.');
			}
		} catch (e) {
			actionError = e instanceof Error ? e.message : String(e);
			return;
		} finally {
			matchBusy = null;
		}
		const warnings: string[] = [];
		const mapped = mapDistribution(d, { ...mappingEnv, warnings });
		if (!mapped) {
			actionError = warnings.length > 0 ? warnings.join(' ') : 'This record could not be mapped.';
			for (const w of warnings) Notifier.warning(w);
			return;
		}
		for (const w of warnings) Notifier.warning(w);
		// Never stage a transaction posting to accounts that are not open in the
		// book: that points out a wrong account template now, instead of a ledger
		// validation error (E1001) after saving.
		let openAccounts: Set<string>;
		try {
			openAccounts = await loadOpenAccountNames();
		} catch (e) {
			actionError = `Could not read the book's accounts (${e instanceof Error ? e.message : e}); not created.`;
			return;
		}
		const missing = missingAccounts(mapped, openAccounts);
		if (missing.length > 0) {
			actionError = `Not created: ${missing.map((a) => `"${a}"`).join(', ')} ${
				missing.length === 1 ? 'is' : 'are'
			} not open in the book. Check the account templates in the importer config, or open the account in the book first.`;
			return;
		}
		stagedXact.set(mapped);
		stagedXactId.set(undefined);
		goto('/tx');
	}

	async function choosePortfolio(id: string) {
		portfolioId = id || undefined;
		config = { ...config, portfolioId: portfolioId };
		await saveImporterConfig('scalable', config);
		if (mappingEnv) mappingEnv.config = config;
		error = '';
		try {
			await loadData();
			prefetchDetails();
		} catch (e) {
			error = e instanceof McpError || e instanceof Error ? e.message : String(e);
		}
	}

	const filteredTxs = $derived.by(() => {
		const q = search.trim().toLowerCase();
		return transactions.filter(
			(t) =>
				(!kindFilter || t.kind === kindFilter) &&
				(!q || t.description.toLowerCase().includes(q) || t.id.toLowerCase().includes(q))
		);
	});

	function txAmount(t: ScTransaction): number | null {
		const raw = t.security?.amount ?? t.cash?.amount;
		if (raw === undefined || raw === null) return null;
		const n = parseFloat(raw);
		return Number.isFinite(n) ? n : null;
	}

	function holdingGain(h: ScHolding): number | null {
		if (h.valuation === undefined || h.fifoPrice === undefined) return null;
		return h.valuation - h.fifoPrice * (h.position?.filled ?? 0);
	}

	function fmtPct(r: number): string {
		return `${r >= 0 ? '+' : ''}${r.toFixed(2)}%`;
	}

	function fmtDateTime(iso: string | undefined): string {
		if (!iso) return '';
		const d = new Date(iso);
		return Number.isNaN(d.getTime())
			? iso
			: `${formatDate(d)} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
	}

	/** Label/value pairs summarizing a transaction's details record. */
	function detailRows(d: ScTransactionDetails): [string, string][] {
		const t = d.transaction;
		if (!t) return [['Record', 'no transaction in the response']];
		const rows: [string, string][] = [];
		if (t.security?.name) rows.push(['Security', t.security.name]);
		if (t.security?.isin) rows.push(['ISIN', t.security.isin]);
		if (t.cash?.transactionType) rows.push(['Type', t.cash.transactionType]);
		if (t.cash?.amount) rows.push(['Amount', `${t.cash.amount} ${t.currency ?? ''}`.trim()]);
		if (t.cash?.description) rows.push(['Description', t.cash.description]);
		const states = (t.history ?? []).map((h) => h.state).filter(Boolean) as string[];
		if (states.length) rows.push(['History', states.join(', ')]);
		if (t.isPending) rows.push(['Status', 'pending']);
		if (t.isCancellation) rows.push(['Status', 'cancellation']);
		for (const doc of t.documents ?? []) {
			if (doc.label) rows.push(['Document', doc.label]);
		}
		if (t.cash?.taxDetails) rows.push(['Tax details', 'present (not booked)']);
		return rows;
	}
</script>

<main class="flex h-screen flex-col overflow-hidden">
	<Toolbar title="Scalable Capital">
		{#snippet actions()}
			{#if connected}
				<button
					type="button"
					class="btn btn-ghost btn-circle hover-transparent h-12 w-12"
					title="Refresh"
					disabled={loading}
					onclick={refresh}
				>
					<RefreshCwIcon size={22} class={loading ? 'animate-spin' : ''} />
				</button>
			{/if}
			<HelpButton topic="importers" />
		{/snippet}
	</Toolbar>

	<div class="flex flex-1 touch-pan-y flex-col gap-4 overflow-y-auto p-4">
		{#if !connected}
			<div class="card bg-base-200">
				<div class="card-body gap-3 p-4">
					<p class="text-sm">
						Not connected to Scalable Capital on this device yet. Run
						<code class="font-mono text-xs">scripts/scalable_token.py</code> on your computer and
						paste the tokens on the configuration page first.
					</p>
					<a class="btn btn-primary btn-sm self-start" href="/importers/scalable">
						Go to Configuration
					</a>
				</div>
			</div>
		{:else if error && !overview}
			<div class="alert alert-error text-sm">{error}</div>
			<a class="btn btn-sm self-start" href="/importers/scalable">Reconfigure</a>
		{:else}
			{#if error}<div class="alert alert-warning py-2 text-sm">{error}</div>{/if}

			{#if portfolios.length > 1}
				<label class="form-control w-full max-w-xs">
					<span class="text-sm">Portfolio</span>
					<select
						class="select select-bordered select-sm w-full"
						value={portfolioId ?? ''}
						onchange={(e) => choosePortfolio(e.currentTarget.value)}
					>
						{#each portfolios as p (p.portfolioId)}
							<option value={p.portfolioId}>{p.displayName}</option>
						{/each}
					</select>
				</label>
			{/if}

			{#if overview}
				<div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
					<div class="card bg-base-200">
						<div class="card-body gap-0 p-3">
							<span class="text-xs opacity-70">Total value</span>
							<span class="text-lg font-bold">
								{formatAmount(overview.valuation?.total ?? 0)} EUR
							</span>
						</div>
					</div>
					<div class="card bg-base-200">
						<div class="card-body gap-0 p-3">
							<span class="text-xs opacity-70">Securities</span>
							<span class="text-lg font-bold">
								{formatAmount(overview.valuation?.securities ?? 0)} EUR
							</span>
						</div>
					</div>
					<div class="card bg-base-200">
						<div class="card-body gap-0 p-3">
							<span class="text-xs opacity-70">Crypto</span>
							<span class="text-lg font-bold">
								{formatAmount(overview.valuation?.crypto ?? 0)} EUR
							</span>
						</div>
					</div>
					<div class="card bg-base-200">
						<div class="card-body gap-0 p-3">
							<span class="text-xs opacity-70">Cash</span>
							<span class="text-lg font-bold">
								{formatAmount(cash?.cash?.cashBalance ?? 0)} EUR
							</span>
						</div>
					</div>
				</div>
				<p class="text-xs opacity-60">
					{profileName} · valued {fmtDateTime(overview.timestamps?.valuationTimestampUtc)}
				</p>

				{#if overview.performance?.length}
					<div class="card bg-base-200">
						<div class="card-body gap-2 p-4">
							<span class="font-medium">Performance (simple absolute return)</span>
							<div class="flex flex-wrap gap-2">
								{#each overview.performance as p (p.timeframe)}
									<div
										class="badge badge-lg {p.simpleAbsoluteReturn >= 0
											? 'badge-success'
											: 'badge-error'}"
									>
										{p.timeframe.replaceAll('_', ' ').toLowerCase()}:
										{fmtPct(p.simpleAbsoluteReturn)}
									</div>
								{/each}
							</div>
						</div>
					</div>
				{/if}
			{/if}

			{#if cash}
				<div class="card bg-base-200">
					<div class="card-body gap-2 p-4">
						<span class="font-medium">Cash &amp; buying power</span>
						<div class="overflow-x-auto">
							<table class="table-sm table">
								<tbody>
									<tr>
										<td>Cash balance</td>
										<td class="text-right">{formatAmount(cash.cash?.cashBalance ?? 0)} EUR</td>
									</tr>
									<tr>
										<td>Buying power</td>
										<td class="text-right">{formatAmount(cash.cash?.buyingPower ?? 0)} EUR</td>
									</tr>
									<tr>
										<td>Buying power without credit</td>
										<td class="text-right">
											{formatAmount(cash.cash?.buyingPowerWithoutCredit ?? 0)} EUR
										</td>
									</tr>
									<tr>
										<td>Pending buy orders</td>
										<td class="text-right">
											{formatAmount(cash.cash?.pendingBuyOrdersAmount ?? 0)} EUR
										</td>
									</tr>
									<tr>
										<td>Estimated taxes</td>
										<td class="text-right">{formatAmount(cash.cash?.estimatedTaxes ?? 0)} EUR</td>
									</tr>
									<tr>
										<td>Credit line available</td>
										<td class="text-right">
											{formatAmount(cash.credit?.availableCreditLine ?? 0)} EUR
										</td>
									</tr>
									<tr>
										<td>Loaned</td>
										<td class="text-right">{formatAmount(cash.credit?.loaned ?? 0)} EUR</td>
									</tr>
								</tbody>
							</table>
						</div>
					</div>
				</div>
			{/if}

			{#if holdings.length}
				<div class="card bg-base-200">
					<div class="card-body gap-2 p-4">
						<span class="font-medium">Holdings ({holdings.length})</span>
						<div class="overflow-x-auto">
							<table class="table-sm table">
								<thead>
									<tr>
										<th>Name</th>
										<th>ISIN</th>
										<th class="text-right">Qty</th>
										<th class="text-right">Price</th>
										<th class="text-right">Value</th>
										<th class="text-right">FIFO</th>
										<th class="text-right">Gain</th>
									</tr>
								</thead>
								<tbody>
									{#each holdings as h (h.isin)}
										{const gain = $derived(holdingGain(h))}
										<tr>
											<td class="max-w-56 truncate" title={h.name}>{h.name}</td>
											<td class="font-mono text-xs">{h.isin}</td>
											<td class="text-right">{h.position?.filled ?? 0}</td>
											<td class="text-right">{formatAmount(h.currentQuote?.midPrice ?? 0)}</td>
											<td class="text-right">
												{formatAmount(h.valuation ?? 0)}
												{h.valuationCurrency ?? ''}
											</td>
											<td class="text-right">{formatAmount(h.fifoPrice ?? 0)}</td>
											<td
												class="text-right {gain !== null && gain < 0
													? 'text-error'
													: 'text-success'}"
											>
												{gain === null ? '' : formatAmount(gain)}
											</td>
										</tr>
									{/each}
								</tbody>
							</table>
						</div>
					</div>
				</div>
			{/if}

			<div class="card bg-base-200">
				<div class="card-body gap-2 p-4">
					<div class="flex flex-wrap items-center gap-2">
						<span class="font-medium">Transactions</span>
						<span class="text-xs opacity-60">
							{filteredTxs.length} of {totalCount || transactions.length}
						</span>
						<span class="flex-1"></span>
						<select class="select select-bordered select-xs" bind:value={kindFilter}>
							<option value="">All kinds</option>
							<option value="security">Trades</option>
							<option value="cash">Cash</option>
						</select>
						<input
							class="input input-bordered input-xs w-40"
							placeholder="Search…"
							spellcheck="false"
							bind:value={search}
						/>
					</div>
					<div class="flex flex-col">
						{#each filteredTxs as t (t.id)}
							{const amount = $derived(txAmount(t))}
							{const matchResult = $derived(matchResults[t.id])}
							{const isImp = $derived(importable(t.id))}
							<div>
								<div class="hover:bg-base-300 flex items-center gap-1 rounded px-1 py-2">
									<button
										class="flex min-w-0 flex-1 items-center gap-2 text-left"
										onclick={() => toggleTx(t)}
									>
										<span class="w-24 shrink-0 text-xs opacity-60">
											{fmtDateTime(t.lastEventAt).split(' ')[0]}
										</span>
										<span class="min-w-0 flex-1 truncate text-sm">{t.description}</span>
										<span class="badge badge-sm badge-outline">
											{t.category.split('_')[0].toLowerCase()}
										</span>
										<span
											class="text-sm shrink-0 {amount !== null && amount < 0
												? 'text-error'
												: 'text-success'}"
										>
											{amount === null
												? ''
												: `${amount >= 0 ? '+' : ''}${formatAmount(amount)} ${t.currency}`}
										</span>
									</button>
									{#if isImp && mappingEnv}
										{#if matchBusy === t.id}
											<span class="loading loading-spinner loading-xs mx-1"></span>
										{:else if matchResult?.status === 'exact'}
											<button
												type="button"
												title="Already recorded — tap to view"
												class="px-1"
												onclick={() => viewMatch(t)}
											>
												<CircleCheckIcon size={18} class="text-success" />
											</button>
										{:else if matchResult?.status === 'fallback'}
											<button
												type="button"
												title="Possible duplicate (loose match) — tap to view"
												class="px-1"
												onclick={() => viewMatch(t)}
											>
												<CircleAlertIcon size={18} class="text-warning" />
											</button>
										{:else if matchResult?.status === 'none'}
											<button
												type="button"
												title="No recorded match — tap to re-check"
												class="px-1"
												onclick={() => runMatch(t)}
											>
												<CircleXIcon size={18} class="opacity-40" />
											</button>
										{:else}
											<button
												type="button"
												title="Check for existing record"
												class="px-1"
												onclick={() => runMatch(t)}
											>
												<ScanSearchIcon size={18} class="opacity-40" />
											</button>
										{/if}
										{#if matchResult?.status !== 'exact'}
											<button
												type="button"
												title="Create transaction"
												class="px-1"
												disabled={matchBusy === t.id}
												onclick={() => createFrom(t)}
											>
												<CirclePlusIcon size={18} class="text-primary" />
											</button>
										{/if}
									{/if}
								</div>
								{#if openTxIds[t.id]}
									<div class="px-2 pb-2">
										<div class="mb-1 text-xs opacity-70">
											{t.status} · {t.id} · {t.kind}{t.isCancellation ? ' · cancellation' : ''}
										</div>
										{#if txDetails[t.id]}
											{const d = $derived(txDetails[t.id])}
											{#if 'error' in d}
												<p class="text-error text-xs">{d.error}</p>
											{:else}
												<dl class="bg-base-300 flex flex-col gap-1 rounded p-2 text-xs">
													{#each detailRows(d) as row}
														<div class="flex gap-2">
															<dt class="w-24 shrink-0 opacity-60">{row[0]}</dt>
															<dd class="min-w-0 flex-1 break-words">{row[1]}</dd>
														</div>
													{/each}
												</dl>
											{/if}
										{:else}
											<span class="loading loading-spinner loading-xs"></span>
										{/if}
										{#if importable(t.id)}
											{#if mappingEnv}
												<div class="mt-2 flex flex-wrap items-center gap-2">
													{#if isMatched(t.id)}
														<button
															type="button"
															class="badge badge-success badge-sm cursor-pointer"
															title="Show the recorded transaction"
															onclick={() => viewMatch(t)}
														>
															{matchBadge(t.id)}
														</button>
													{:else}
														<button
															type="button"
															class="btn btn-outline btn-xs"
															disabled={matchBusy === t.id}
															onclick={() => runMatch(t)}
														>
															{matchBusy === t.id ? 'Matching…' : 'Match'}
														</button>
														<button
															type="button"
															class="btn btn-primary btn-xs"
															disabled={matchBusy === t.id}
															onclick={() => createFrom(t)}
														>
															Create
														</button>
														{#if matchResults[t.id]?.status === 'none'}
															<span class="text-xs opacity-60">No recorded match</span>
														{/if}
													{/if}
												</div>
											{:else}
												<p class="mt-2 text-xs opacity-60">
													{bookContextFailed
														? 'Book context unavailable — Match and Create are disabled until the next refresh.'
														: 'Loading book context…'}
												</p>
											{/if}
											{#if matchViewRows(t.id).length > 0}
												<dl class="bg-base-300 mt-2 flex flex-col gap-1 rounded p-2 text-xs">
													{#each matchViewRows(t.id) as row}
														<div class="flex gap-2">
															<dt class="w-24 shrink-0 opacity-60">{row[0]}</dt>
															<dd class="min-w-0 flex-1 break-words">{row[1]}</dd>
														</div>
													{/each}
												</dl>
											{/if}
										{/if}
										{#if actionError}
											<p class="text-error mt-1 text-xs">{actionError}</p>
										{/if}
									</div>
								{/if}
							</div>
						{/each}
						{#if !filteredTxs.length}
							<p class="py-2 text-sm opacity-60">No transactions loaded yet.</p>
						{/if}
					</div>
					{#if nextCursor}
						<button class="btn btn-sm self-start" disabled={loadingMore} onclick={loadMore}>
							{loadingMore ? 'Loading…' : 'Load more'}
						</button>
					{/if}
				</div>
			</div>
		{/if}
	</div>
</main>
