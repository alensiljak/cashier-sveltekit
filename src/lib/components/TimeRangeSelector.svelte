<!--
  TimeRangeSelector - time-slice picker built from plain units, not "this/last" pairs.
  Each chip picks a SHAPE (a calendar day/week/month/quarter/year, or a rolling N-month
  trailing span); an absolute ANCHOR date (defaulting to today) says where the window
  sits. Weeks run Monday-Sunday; quarters are calendar quarters. Arrows/the jump list move
  the anchor by exactly one unit of the active shape — a day, week, month, quarter or
  year — so "last month" is just "Month" + one arrow back, not a separate preset. Rolling
  presets slide by 1 month (a scrub), not by their full span, so trend charts move
  smoothly rather than page-jumping.

  The available periods are the exported, typed PERIODS list (keys are also the `?period=`
  URL values). The `presets` prop picks which chips to show and in what order; it defaults
  to Month, 3 Mo, 12 Mo, Year, Custom, so Day/Week/Quarter are opt-in per report.

  The anchor is absolute (an ISO date), not "N steps back from today", for two reasons:
  switching chips keeps you looking at the same period instead of snapping back to
  "today" in the new shape (picking April, then 3 Mo, should show the quarter containing
  April — not today's quarter), and a caller can link to an explicit period (e.g.
  "2025-11") that stays correct regardless of when the link is opened, rather than an
  offset that silently points somewhere else once "today" has moved on.

  Optionally (showGranularity) a second chip row picks the bucket granularity for reports
  that group by period. It auto-follows defaultGranularity(range) until the user picks a
  chip (or `initialGranularity` seeds one); after that the choice sticks across range/anchor
  changes. Clicking the active explicit chip again, or the "Auto" chip, returns to auto.
  The value is exposed via bind:granularity and TimeRangeState.granularity.
-->
<script lang="ts" module>
	/**
	 * Every period the selector knows. Each is either a CALENDAR unit (the day/week/month/
	 * quarter/year containing the anchor; weeks run Monday-Sunday) or a ROLLING window of
	 * `months` months ending in the anchor's month. Rolling windows step by one month.
	 * `custom` is a free two-date range and has no unit.
	 * Keys are the values used in `initial`, `presets` and the `?period=` URL parameter.
	 */
	export const PERIODS = [
		{ key: 'day', chipLabel: 'Day', shape: 'calendar', unit: 'day', months: 0 },
		{ key: 'week', chipLabel: 'Week', shape: 'calendar', unit: 'week', months: 0 },
		{ key: 'month', chipLabel: 'Month', shape: 'calendar', unit: 'month', months: 1 },
		{ key: 'quarter', chipLabel: 'Quarter', shape: 'calendar', unit: 'quarter', months: 3 },
		{ key: 'rolling_3', chipLabel: '3 Mo', shape: 'rolling', unit: 'month', months: 3 },
		{ key: 'rolling_12', chipLabel: '12 Mo', shape: 'rolling', unit: 'month', months: 12 },
		{ key: 'year', chipLabel: 'Year', shape: 'calendar', unit: 'year', months: 12 },
		{ key: 'custom', chipLabel: 'Custom', shape: 'rolling', unit: 'month', months: 0 }
	] as const;

	export type Period = (typeof PERIODS)[number];
	export type PeriodKey = Period['key'];

	/** The chips offered when a caller doesn't pass `presets`. */
	export const DEFAULT_PRESETS: readonly PeriodKey[] = [
		'month',
		'rolling_3',
		'rolling_12',
		'year',
		'custom'
	];
</script>

<script lang="ts">
	import {
		add,
		endOfMonth,
		endOfQuarter,
		endOfWeek,
		endOfYear,
		formatDate,
		isSameUnit,
		parseDate,
		startOfDay,
		startOfMonth,
		startOfQuarter,
		startOfWeek,
		startOfYear,
		unitsBetween
	} from '#lib/utils/dates';
	import { untrack } from 'svelte';
	import { GRANULARITIES, defaultGranularity, type Granularity } from '#lib/utils/periodBuckets';
	import { ISODATEFORMAT } from '#lib/constants';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import RotateCcwIcon from '@lucide/svelte/icons/rotate-ccw';

	export interface TimeRange {
		label: string;
		dateFrom: string;
		dateTo: string;
	}

	export interface TimeRangeState {
		chip: string;
		/** ISO date identifying the selected period (any date within it — e.g. any day of
		 * the target month/year). Absolute, not relative to "today". */
		anchor: string;
		/** Selected bucket granularity; only set when `showGranularity` is on. */
		granularity?: Granularity;
	}

	interface Props {
		/** state is (chip, anchor) as currently selected — a caller can persist it (e.g. to
		 * the URL) and hand it back via `initial`/`initialAnchor` to restore this exact
		 * selection later, distinct from the component's own hardcoded default. */
		onselect: (range: TimeRange, state: TimeRangeState) => void;
		/** Which period chips to offer, in order (defaults to Month, 3 Mo, 12 Mo, Year, Custom).
		 * Opt in to Day/Week/Quarter here; reports that don't ask for them are unaffected. */
		presets?: readonly PeriodKey[];
		/** Chip key to select initially (defaults to "month") */
		initial?: string;
		/** Anchor date to select initially (defaults to today); only meaningful alongside `initial` */
		initialAnchor?: string;
		/** Seed values for the Custom date inputs (e.g. a deep-linked range); only used when initial="custom" */
		initialCustomFrom?: string;
		initialCustomTo?: string;
		/** Show a second chip row to choose bucket granularity (default false) */
		showGranularity?: boolean;
		/** Current granularity (bindable); auto-follows the range until the user picks one */
		granularity?: Granularity;
		/** Seed granularity (e.g. from the URL); treated as user-overridden */
		initialGranularity?: Granularity;
	}

	let {
		onselect,
		presets = DEFAULT_PRESETS,
		initial = 'month',
		initialAnchor,
		initialCustomFrom,
		initialCustomTo,
		showGranularity = false,
		granularity = $bindable(),
		initialGranularity
	}: Props = $props();

	// null = auto (follows the range); set once the user picks a chip, or seeded via
	// `initialGranularity` (URL restore). Sticks across range/anchor changes.
	let granularityOverride = $state<Granularity | null>(untrack(() => initialGranularity ?? null));

	const today = () => formatDate(new Date(), ISODATEFORMAT);

	// Props are seeds for one-time initialization only (see `initial`/`initialAnchor` docs
	// above), not meant to stay in sync with the parent — untrack silences Svelte's
	// state_referenced_locally warning, which would otherwise suggest the opposite.
	let selectedChip = $state(untrack(() => initial));
	let anchor = $state(untrack(() => initialAnchor ?? today())); // the period currently shown, as an absolute date
	let customFrom = $state(
		untrack(() => initialCustomFrom ?? formatDate(startOfMonth(new Date()), ISODATEFORMAT))
	);
	let customTo = $state(
		untrack(() => initialCustomTo ?? formatDate(endOfMonth(new Date()), ISODATEFORMAT))
	);

	const isCustom = $derived(selectedChip === 'custom');
	// Looked up in the full list, not just `presets`, so a deep-linked period that this
	// instance doesn't show a chip for (e.g. ?period=week) still resolves.
	const activePreset = $derived(
		PERIODS.find((p) => p.key === selectedChip) ?? PERIODS.find((p) => p.key === 'month')!
	);
	const visiblePeriods = $derived(
		presets.map((k) => PERIODS.find((p) => p.key === k)).filter((p) => p !== undefined)
	);
	// Stepping unit: a calendar period steps by itself, rolling windows slide by a month.
	const unit = $derived(activePreset.unit);

	// "Later" is disabled, and stepping/jumping forward is clamped, once the anchor is
	// already in the same unit as today — periods can't run into the future.
	const isAtNewest = $derived(isSameUnit(parseDate(anchor), new Date(), unit));

	function selectChip(key: string) {
		// Deliberately keep `anchor` as-is: switching shape should re-frame the SAME period
		// (e.g. April -> the quarter containing April), not reset to today.
		selectedChip = key;
	}

	function step(delta: number) {
		if (isCustom) return;
		if (delta > 0 && isAtNewest) return;
		anchor = formatDate(add(parseDate(anchor), delta, unit), ISODATEFORMAT);
	}

	function resetToToday() {
		if (isCustom) return;
		anchor = today();
	}

	function resolveAt(a: string): TimeRange {
		const preset = activePreset;
		const m = parseDate(a);

		if (preset.shape === 'calendar') {
			const iso = (d: Date) => formatDate(d, ISODATEFORMAT);
			switch (preset.unit) {
				case 'day':
					return {
						label: formatDate(m, 'D MMM YYYY'),
						dateFrom: iso(startOfDay(m)),
						dateTo: iso(startOfDay(m))
					};
				case 'week': {
					const from = startOfWeek(m);
					const to = endOfWeek(m);
					return {
						label: `${formatDate(from, 'D MMM')} – ${formatDate(to, 'D MMM YYYY')}`,
						dateFrom: iso(from),
						dateTo: iso(to)
					};
				}
				case 'month':
					return {
						label: formatDate(m, 'MMM YYYY'),
						dateFrom: iso(startOfMonth(m)),
						dateTo: iso(endOfMonth(m))
					};
				case 'quarter':
					return {
						label: `Q${Math.floor(m.getMonth() / 3) + 1} ${formatDate(m, 'YYYY')}`,
						dateFrom: iso(startOfQuarter(m)),
						dateTo: iso(endOfQuarter(m))
					};
				case 'year':
					return {
						label: formatDate(m, 'YYYY'),
						dateFrom: iso(startOfYear(m)),
						dateTo: iso(endOfYear(m))
					};
			}
		}

		// Rolling: trailing `months`-month window ending in the anchor's month.
		const end = endOfMonth(m);
		const start = startOfMonth(add(end, -(preset.months - 1), 'month'));
		return {
			label: `${formatDate(start, 'MMM YYYY')} – ${formatDate(end, 'MMM YYYY')}`,
			dateFrom: formatDate(start, ISODATEFORMAT),
			dateTo: formatDate(end, ISODATEFORMAT)
		};
	}

	function resolve(): TimeRange {
		if (isCustom) {
			return { label: 'Custom', dateFrom: customFrom, dateTo: customTo };
		}
		return resolveAt(anchor);
	}

	// Jump list: a window of anchors centered on the current one, stepping by the active
	// shape's unit, clamped so it never lists a future period — picking one re-centers the
	// list around the new anchor next time it's opened.
	const JUMP_WINDOW = 6;
	const jumpAnchors = $derived.by(() => {
		if (isCustom) return [];
		const base = parseDate(anchor);
		const unitsToToday = Math.max(0, unitsBetween(new Date(), base, unit));
		const forwardCount = Math.min(JUMP_WINDOW, unitsToToday);
		return Array.from({ length: JUMP_WINDOW + forwardCount + 1 }, (_, i) =>
			formatDate(add(base, i - JUMP_WINDOW, unit), ISODATEFORMAT)
		);
	});

	function stateNow(g?: Granularity): TimeRangeState {
		return showGranularity
			? { chip: selectedChip, anchor, granularity: g }
			: { chip: selectedChip, anchor };
	}

	function effectiveGranularity(range: TimeRange): Granularity {
		return granularityOverride ?? defaultGranularity(range.dateFrom, range.dateTo);
	}

	function applyCustom() {
		if (!isCustom) return;
		const range = resolve();
		onselect(range, stateNow(effectiveGranularity(range)));
	}

	function pickGranularity(g: Granularity) {
		// Clicking the explicitly chosen chip again hands control back to auto.
		granularityOverride = granularityOverride === g ? null : g;
	}

	$effect(() => {
		// Notify parent whenever the resolved window or granularity changes (and on first render).
		// Custom notifies immediately too (with its current defaults), then again via applyCustom.
		void selectedChip;
		void anchor;
		void granularityOverride;
		const range = resolve();
		const g = showGranularity ? effectiveGranularity(range) : undefined;
		// `granularity` is only written here (never read), so this can't re-trigger the effect.
		if (g) granularity = g;
		// untrack: the parent's callback runs synchronously and may read/write its own $state
		// before its first await; those reads must not become dependencies of this effect,
		// or the write-then-read cycle loops (effect_update_depth_exceeded).
		untrack(() => onselect(range, stateNow(g)));
	});
</script>

<div class="flex flex-col gap-2">
	<div class="flex flex-wrap gap-1">
		{#each visiblePeriods as preset (preset.key)}
			<button
				type="button"
				class={[
					'btn btn-xs',
					{ 'btn-primary': selectedChip === preset.key, 'btn-ghost': selectedChip !== preset.key }
				]}
				onclick={() => selectChip(preset.key)}
			>
				{preset.chipLabel}
			</button>
		{/each}
	</div>

	{#if showGranularity}
		<div class="flex flex-wrap items-center gap-1" role="group" aria-label="Granularity">
			<span class="text-xs text-base-content/50">By</span>
			{#each GRANULARITIES as g}
				<button
					type="button"
					class={[
						'btn btn-xs',
						{
							'btn-primary': granularity === g.key,
							'btn-outline': granularity === g.key && granularityOverride === null,
							'btn-ghost': granularity !== g.key
						}
					]}
					aria-pressed={granularity === g.key}
					onclick={() => pickGranularity(g.key)}
				>
					{g.label}
				</button>
			{/each}
			{#if granularityOverride !== null}
				<button
					type="button"
					class="btn btn-ghost btn-xs"
					title="Choose granularity automatically from the range"
					onclick={() => (granularityOverride = null)}
				>
					Auto
				</button>
			{/if}
		</div>
	{/if}

	{#if isCustom}
		<div class="flex items-center gap-2">
			<input
				type="date"
				class="input input-bordered input-sm"
				bind:value={customFrom}
				onchange={applyCustom}
			/>
			<span class="text-base-content/50">to</span>
			<input
				type="date"
				class="input input-bordered input-sm"
				bind:value={customTo}
				onchange={applyCustom}
			/>
		</div>
	{:else}
		<div class="flex items-center gap-1">
			<div class="join">
				<button
					type="button"
					class="join-item btn btn-ghost btn-sm border border-base-content/20 px-2"
					aria-label="Earlier"
					onclick={() => step(-1)}
				>
					<ChevronLeftIcon size={18} />
				</button>
				<select
					class="join-item select select-bordered select-sm"
					value={anchor}
					onchange={(e) => (anchor = e.currentTarget.value)}
				>
					<!-- Windowed around the current anchor (see jumpAnchors) rather than every
					     unit back to the epoch, so jumping far back doesn't mean a huge list. -->
					{#each jumpAnchors as a}
						<option value={a}>{resolveAt(a).label}</option>
					{/each}
				</select>
				<button
					type="button"
					class="join-item btn btn-ghost btn-sm border border-base-content/20 px-2"
					disabled={isAtNewest}
					aria-label="Later"
					onclick={() => step(1)}
				>
					<ChevronRightIcon size={18} />
				</button>
			</div>
			{#if !isAtNewest}
				<button
					type="button"
					class="btn btn-ghost btn-sm btn-square"
					aria-label="Reset to today"
					title="Reset to today"
					onclick={resetToToday}
				>
					<RotateCcwIcon size={16} />
				</button>
			{/if}
		</div>
	{/if}
</div>
