<!--
  AssetsCard — Home screen card showing gross assets as a donut pie chart, grouped by
  top-level account and valued in the base currency as of today. Display-only: tapping
  anywhere on the card (body, ring, or legend row) opens the balance-sheet report.
  Value cells are str(convert(value(sum(position)), '<base>')) strings: plain converted
  amounts, or parens-wrapped original-currency parts for holdings with no price path.
  Only base-currency amounts count toward slices; unconvertible holdings are named in
  a warning line under the chart. Object-shaped cells are still parsed defensively.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import ChartPieIcon from '@lucide/svelte/icons/chart-pie';
	import CashierCardTemplate from './CashierCardTemplate.svelte';
	import DrilldownDonutChart from './DrilldownDonutChart.svelte';
	import fullLedgerService from '#lib/services/ledgerWorkerClient';
	import { SettingKeys, settings } from '#lib/settings';
	import { buildAssetSlices, type AssetValueRow } from '#lib/utils/assetSlices';
	import type { Slice } from '#lib/utils/expenseSlices';
	import { goto } from '$app/navigation';

	let slices = $state<Slice[]>([]);
	let total = $state(0);
	let baseCurrency = $state('');
	let isLoading = $state(false);
	let hasLoaded = $state(false);
	let error = $state<string | null>(null);
	let warnings = $state<string[]>([]);
	let settingsLoaded = $state(false);

	onMount(async () => {
		const currency = await settings.get<string>(SettingKeys.currency);
		baseCurrency = currency ?? 'EUR';
		settingsLoaded = true;
		// $effect below wires the ledger subscription after settings are ready.
	});

	// Reactive: subscribe to ledger load events once settings are ready.
	// subscribe fires immediately with current value — handles the "already loaded" case.
	$effect(() => {
		if (!settingsLoaded) return;
		const unsubscribe = fullLedgerService.loaded.subscribe((loaded) => {
			if (loaded) void loadData();
		});
		return unsubscribe;
	});

	interface ParsedAmount {
		value: number;
		currency: string;
	}

	interface ParsedCell {
		/** Amounts found in the cell, each with its currency token. */
		amounts: ParsedAmount[];
		/** True when the cell (or a position inside it) matched no known shape. */
		unparseable: boolean;
	}

	/**
	 * Extracts an amount from an engine amount object — {number, currency} directly or
	 * wrapped as a position {units: {number, currency}}. Returns null when the object
	 * matches neither shape.
	 */
	function parseAmountObject(raw: unknown): ParsedAmount | null {
		if (typeof raw !== 'object' || raw === null) return null;
		const obj = raw as Record<string, unknown>;
		if (typeof obj.units === 'object' && obj.units !== null) {
			return parseAmountObject(obj.units);
		}
		if (obj.number != null && typeof obj.currency === 'string' && obj.currency !== '') {
			const value = parseFloat(String(obj.number));
			return isNaN(value) ? null : { value, currency: obj.currency };
		}
		return null;
	}

	/**
	 * Parses a BQL value cell into the amounts it holds, each with its currency token.
	 * With the Decision 1 query shape, cells arrive as str(convert(...)) STRINGS:
	 * plain "16796.0500 EUR" when every holding converts (negatives keep their minus,
	 * e.g. "-1183.33 EUR"), and parens-wrapped comma-separated parts when some holding
	 * has no price path — "(1261.50 AUD)" alone, or "(100.00 EUR, 10 RING)" for a mixed
	 * account (probed against the real engine; the base-currency part comes first and
	 * is the summed converted value, unconvertible parts keep their original currency,
	 * raw units when no cost/price valuation exists). Parens are display wrapping, not
	 * a negative sign (BeancountParser.getMoneyFromTupleString precedent). Object shapes
	 * from the CellValue union in rustledger_wasm.d.ts — {number, currency} amounts,
	 * {units: {number, currency}} positions, {positions: [...]} inventories — are still
	 * handled defensively, as queryValueFormatter.ts and rustledger.ts already do.
	 * (A parser reading a `commodity` field matches none of these shapes: every object
	 * cell would be treated as unvalued.) Currencies are kept so the caller can detect
	 * unconvertible holdings and warn instead of silently mixing or hiding them. An
	 * empty inventory is a zero balance: no amounts, nothing unparseable.
	 */
	function parseValue(raw: unknown): ParsedCell {
		if (raw != null && typeof raw === 'object') {
			const obj = raw as Record<string, unknown>;
			if (Array.isArray(obj.positions)) {
				const amounts: ParsedAmount[] = [];
				for (const position of obj.positions) {
					const amount = parseAmountObject(position);
					if (!amount) return { amounts: [], unparseable: true };
					amounts.push(amount);
				}
				return { amounts, unparseable: false };
			}
			const amount = parseAmountObject(obj);
			return amount
				? { amounts: [amount], unparseable: false }
				: { amounts: [], unparseable: true };
		}
		if (raw == null) return { amounts: [], unparseable: true };
		// Strip the display parens, then split the per-currency parts. The separator
		// is comma+space, so thousands separators ("1,234.56 EUR") stay intact.
		const cleaned = String(raw).trim().replace(/[()]/g, '');
		const amounts: ParsedAmount[] = [];
		for (const part of cleaned.split(/,\s+/)) {
			const match = part.trim().match(/^([−-]?[\d,]*\.?\d+)\s+(\S+)$/);
			if (!match) return { amounts: [], unparseable: true };
			const value = parseFloat(match[1].replace(/,/g, '').replace('−', '-')) || 0;
			amounts.push({ value, currency: match[2] });
		}
		return { amounts, unparseable: false };
	}

	/** Current local date as YYYY-MM-DD (not UTC — the two can differ near midnight). */
	function localToday(): string {
		const now = new Date();
		return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
	}

	async function loadData() {
		if (!settingsLoaded) return;
		isLoading = true;
		error = null;
		warnings = [];

		try {
			// str(convert(value(sum(position)), '<base>')) — the cashFlows.ts precedent
			// shape. The bare value(sum(position), '<base>') cell ZEROES unconvertible
			// holdings in this engine version, which would make the warning undeliverable;
			// the convert shape preserves the original currency (parens-wrapped) instead.
			const bql = `SELECT account, str(convert(value(sum(position)), '${baseCurrency}')) AS value WHERE account ~ "^Assets" AND date <= ${localToday()} GROUP BY account`;
			const result = await fullLedgerService.query(bql);

			const cols = result?.columns ?? [];
			const rows = result?.rows ?? [];

			// A result WITH columns is a valid answer even when it carries load errors
			// (e.g. a failed balance assertion — see the QueryResult docs in
			// rustledger_wasm.d.ts); a refusal has no columns. Fail only on errors
			// with no columns.
			if (cols.length === 0 && result?.errors?.length) {
				error = (result.errors as any[]).map((e: any) => e.message).join('; ');
				return;
			}

			const accountIdx = cols.indexOf('account');
			const valIdx = cols.indexOf('value');
			if (accountIdx === -1 || valIdx === -1) {
				error = 'Unexpected query result columns.';
				return;
			}

			const valueRows: AssetValueRow[] = [];
			const excluded = new Set<string>();
			for (const row of rows as any[]) {
				const account = String(row[accountIdx] ?? '');
				const parsed = parseValue(row[valIdx]);
				if (parsed.unparseable) {
					// No known engine shape: exclude rather than guess, and surface the gap.
					excluded.add(`${account}: cannot be valued in ${baseCurrency}`);
					continue;
				}
				// convert() returns unconvertible holdings UNCONVERTED in their original
				// currency (parens-wrapped by str()). Sum only the base-currency amounts
				// toward the slice and name each non-base amount in the warning, rather
				// than silently mixing or hiding currencies (portfolio-returns precedent).
				let baseSum = 0;
				for (const amount of parsed.amounts) {
					if (amount.currency === baseCurrency) {
						baseSum += amount.value;
					} else if (amount.value !== 0) {
						excluded.add(`${account}: no price to ${baseCurrency} (got ${amount.currency})`);
					}
				}
				valueRows.push({ account, value: baseSum });
			}
			warnings = [...excluded];

			const view = buildAssetSlices(valueRows);
			slices = view.slices;
			total = view.total;
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
		} finally {
			isLoading = false;
			hasLoaded = true;
		}
	}

	function onCardClick() {
		void goto('/reports/balance-sheet');
	}
</script>

<CashierCardTemplate onclick={onCardClick}>
	{#snippet icon()}
		<ChartPieIcon />
	{/snippet}
	{#snippet title()}
		Assets
	{/snippet}
	{#snippet content()}
		<div class="px-2 pb-2">
			{#if isLoading || !hasLoaded}
				<div class="flex justify-center py-6">
					<span class="loading loading-spinner loading-sm opacity-50"></span>
				</div>
			{:else if error}
				<p class="text-error py-2 font-mono text-xs">{error}</p>
			{:else}
				<DrilldownDonutChart
					{slices}
					{total}
					currency={baseCurrency}
					labels="legend"
					onslice={() => {}}
				/>
				{#each warnings as warning (warning)}
					<p class="text-warning py-1 font-mono text-xs">{warning}</p>
				{/each}
			{/if}
		</div>
	{/snippet}
</CashierCardTemplate>
