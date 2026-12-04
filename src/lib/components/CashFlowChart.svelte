<!--
  CashFlowChart - per-bucket account activity (bars) or end-of-bucket balance (line), base currency.
  Activity: green for positive, red for negative bars, or a single neutral colour when `neutral`
  (e.g. expense accounts, where "negative" is not bad). Clicking a bar reports its bucket index.
-->
<script lang="ts">
	import {
		BarController,
		BarElement,
		CategoryScale,
		Chart,
		Filler,
		LinearScale,
		LineController,
		LineElement,
		PointElement,
		Tooltip
	} from 'chart.js';

	interface Props {
		labels: string[];
		values: number[];
		currency: string;
		mode: 'activity' | 'balance';
		/** Use one neutral colour for activity bars instead of green/red by sign */
		neutral?: boolean;
		onclick?: (index: number) => void;
	}

	let { labels, values, currency, mode, neutral = false, onclick }: Props = $props();

	Chart.register(
		BarController,
		BarElement,
		LineController,
		LineElement,
		PointElement,
		Filler,
		CategoryScale,
		LinearScale,
		Tooltip
	);

	let canvas: HTMLCanvasElement | undefined = $state();
	let chart: Chart | null = null;

	const GREEN = 'rgba(34, 197, 94, 0.75)';
	const RED = 'rgba(239, 68, 68, 0.75)';
	const NEUTRAL = 'rgba(59, 130, 246, 0.75)';

	$effect(() => {
		const plainLabels: string[] = $state.snapshot(labels) as string[];
		const plainValues: number[] = $state.snapshot(values) as number[];
		const isActivity = mode === 'activity';

		if (chart) {
			chart.destroy();
			chart = null;
		}
		if (!canvas || plainLabels.length === 0) return;

		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		const tooltip = {
			callbacks: { label: (c: { raw: unknown }) => ` ${Number(c.raw).toFixed(2)} ${currency}` }
		};

		chart = isActivity
			? new Chart(ctx, {
					type: 'bar',
					data: {
						labels: plainLabels,
						datasets: [
							{
								label: `Activity (${currency})`,
								data: plainValues,
								backgroundColor: plainValues.map((v) => (neutral ? NEUTRAL : v >= 0 ? GREEN : RED)),
								borderWidth: 0
							}
						]
					},
					options: {
						responsive: true,
						maintainAspectRatio: false,
						onClick: (_e, elements) => {
							if (elements.length > 0) onclick?.(elements[0].index);
						},
						onHover: (e, elements) => {
							const target = e.native?.target as HTMLElement | undefined;
							if (target) target.style.cursor = elements.length ? 'pointer' : 'default';
						},
						plugins: { legend: { display: false }, tooltip },
						scales: { x: { ticks: { font: { size: 11 } } }, y: { beginAtZero: true } }
					}
				})
			: new Chart(ctx, {
					type: 'line',
					data: {
						labels: plainLabels,
						datasets: [
							{
								label: `Balance (${currency})`,
								data: plainValues,
								borderColor: 'rgba(59, 130, 246, 1)',
								backgroundColor: 'rgba(59, 130, 246, 0.15)',
								fill: true,
								tension: 0.2,
								pointRadius: plainValues.length > 40 ? 0 : 3
							}
						]
					},
					options: {
						responsive: true,
						maintainAspectRatio: false,
						interaction: { mode: 'index', intersect: false },
						plugins: { legend: { display: false }, tooltip },
						scales: { x: { ticks: { font: { size: 11 } } }, y: { beginAtZero: false } }
					}
				});

		return () => {
			chart?.destroy();
			chart = null;
		};
	});
</script>

<div class="relative mb-4 w-full" style="height: 20rem">
	<canvas bind:this={canvas}></canvas>
</div>
