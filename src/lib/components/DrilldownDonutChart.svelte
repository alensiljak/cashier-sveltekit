<!--
  DrilldownDonutChart - donut of expense slices (see utils/expenseSlices) for the Expenses
  report. (ExpensesDonutChart is the plain label/value donut still used by the securities page.)
  Names and values must be readable without hover (touch screens), so there are two modes:
  - labels="legend" (default): an HTML list under the donut, one tappable row per slice
    (color, name, amount, %). Works at any slice count and width.
  - labels="ring": names drawn around the ring on the canvas; slices too thin to label are
    left unlabelled (tap them on the ring itself).
  The period total and currency sit in the center. Tapping a slice or legend row calls
  onslice; what that means (drill down, open a search) is the caller's business.
-->
<script lang="ts">
	import { DoughnutController, ArcElement, Tooltip, Chart, type Plugin } from 'chart.js';
	import type { Slice } from '#lib/utils/expenseSlices';

	interface Props {
		slices: Slice[];
		total: number;
		currency?: string;
		labels?: 'legend' | 'ring';
		height?: string;
		onslice?: (slice: Slice) => void;
	}

	let { slices, total, currency = '', labels = 'legend', height, onslice }: Props = $props();

	// Ring labels need room around the donut, so that mode gets a taller canvas to keep the
	// ring itself about as large as in legend mode.
	const chartHeight = $derived(height ?? (labels === 'ring' ? '24rem' : '18rem'));

	Chart.register(DoughnutController, ArcElement, Tooltip);

	/** Slices thinner than this share of the ring get no label in ring mode. */
	const MIN_LABEL_PERCENT = 4;
	const MAX_LABEL_CHARS = 14;
	const OTHER_COLOR = 'hsl(220, 9%, 60%)';

	let canvas: HTMLCanvasElement | undefined = $state();
	let chart: Chart | null = null;

	/** Hue-rotated palette; "Other" is always neutral grey. */
	function colorsFor(items: Slice[]): string[] {
		const n = items.filter((s) => !s.isOther).length || 1;
		let i = 0;
		return items.map((s) =>
			s.isOther ? OTHER_COLOR : `hsl(${Math.round((i++ * 360) / n)}, 65%, 52%)`
		);
	}

	const colors = $derived(colorsFor(slices));

	const money = (n: number) =>
		n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	const pct = (n: number) => `${n < 1 ? n.toFixed(1) : Math.round(n)}%`;
	const clip = (s: string) =>
		s.length > MAX_LABEL_CHARS ? `${s.slice(0, MAX_LABEL_CHARS - 1)}…` : s;

	/** Draws slice names (and %) around the outside of the ring. */
	function ringLabelPlugin(items: Slice[]): Plugin<'doughnut'> {
		return {
			id: 'ringLabels',
			afterDatasetsDraw(c) {
				const ctx = c.ctx;
				const meta = c.getDatasetMeta(0);
				const style = getComputedStyle(c.canvas);
				ctx.save();
				ctx.font = '11px sans-serif';
				ctx.fillStyle = style.color || '#444';
				ctx.textBaseline = 'middle';
				meta.data.forEach((el, i) => {
					const slice = items[i];
					if (!slice || slice.percent < MIN_LABEL_PERCENT) return;
					const arc = el as unknown as {
						x: number;
						y: number;
						outerRadius: number;
						startAngle: number;
						endAngle: number;
					};
					const mid = (arc.startAngle + arc.endAngle) / 2;
					const cos = Math.cos(mid);
					const sin = Math.sin(mid);
					const r = arc.outerRadius + 8;
					const x = arc.x + cos * r;
					const y = arc.y + sin * r;
					// Two lines (name, %) of ~12px. Keep the block clear of the ring: below the
					// anchor for slices at the bottom, above it at the top, centred at the sides.
					const first = sin > 0.35 ? y + 6 : sin < -0.35 ? y - 18 : y - 6;
					ctx.textAlign = Math.abs(cos) < 0.3 ? 'center' : cos > 0 ? 'left' : 'right';
					ctx.fillText(clip(slice.label), x, first);
					ctx.fillText(pct(slice.percent), x, first + 12);
				});
				ctx.restore();
			}
		};
	}

	$effect(() => {
		const items: Slice[] = $state.snapshot(slices) as Slice[];
		const palette = colors;
		const mode = labels;

		if (chart) {
			chart.destroy();
			chart = null;
		}
		if (!canvas || items.length === 0) return;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		chart = new Chart(ctx, {
			type: 'doughnut',
			data: {
				labels: items.map((s) => s.label),
				datasets: [
					{
						data: items.map((s) => s.value),
						backgroundColor: palette,
						borderColor: 'transparent',
						borderWidth: 0
					}
				]
			},
			options: {
				responsive: true,
				maintainAspectRatio: false,
				cutout: '68%',
				// Labels sit mostly left/right of the ring, so reserve more width than height.
				layout: { padding: mode === 'ring' ? { left: 72, right: 72, top: 34, bottom: 34 } : 0 },
				onClick: onslice
					? (_event, elements) => {
							if (elements.length > 0) {
								const slice = items[elements[0].index];
								if (slice) onslice(slice);
							}
						}
					: undefined,
				plugins: {
					legend: { display: false },
					tooltip: {
						callbacks: {
							label: (c) => ` ${money(Number(c.raw))} (${pct(items[c.dataIndex]?.percent ?? 0)})`
						}
					}
				}
			},
			plugins: mode === 'ring' ? [ringLabelPlugin(items)] : []
		});

		return () => {
			chart?.destroy();
			chart = null;
		};
	});
</script>

<div data-testid="donut" data-label-mode={labels}>
	<div class={['relative', { 'cursor-pointer': !!onslice }]} style="height: {chartHeight}">
		<canvas bind:this={canvas}></canvas>
		<!-- Center total; pointer-events-none so taps still reach the ring -->
		<div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
			<span class="text-xl font-semibold" data-testid="donut-total">{money(total)}</span>
			{#if currency}
				<span class="text-xs text-base-content/60" data-testid="donut-currency">{currency}</span>
			{/if}
		</div>
	</div>

	{#if labels === 'legend'}
		<ul class="mt-3 flex flex-col" data-testid="donut-legend">
			{#each slices as slice, i (slice.key)}
				<li>
					<button
						type="button"
						class="flex w-full items-center gap-3 rounded px-2 py-2 text-left text-sm hover:bg-base-200"
						disabled={!onslice}
						onclick={() => onslice?.(slice)}
					>
						<span
							class="inline-block h-3 w-3 shrink-0 rounded-full"
							style="background-color: {colors[i]}"
						></span>
						<span class="grow truncate">{slice.label}</span>
						<span class="tabular-nums">{money(slice.value)}</span>
						<span class="w-12 text-right tabular-nums text-base-content/60">
							{pct(slice.percent)}
						</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
