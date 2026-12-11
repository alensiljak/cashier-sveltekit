/*
	DrilldownDonutChart: names/amounts/percentages are in the DOM (not hover-only), the center
	shows the total and currency, rows are tappable, and the `labels` prop switches between the
	legend and ring-label modes. (Canvas drawing itself is not available in jsdom.)
*/
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DrilldownDonutChart from '#lib/components/DrilldownDonutChart.svelte';
import type { Slice } from '#lib/utils/expenseSlices';

afterEach(cleanup);

// The component formats numbers in the user's locale, so build expectations the same way.
const money = (n: number) =>
	n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const slice = (key: string, label: string, value: number, percent: number, extra = {}): Slice => ({
	key,
	label,
	value,
	percent,
	hasChildren: false,
	isOther: false,
	...extra
});

const slices: Slice[] = [
	slice('Expenses:Food', 'Food', 120, 73.6, { hasChildren: true }),
	slice('Expenses:Transport', 'Transport', 40, 24.5),
	slice('__other__', 'Other', 3, 1.8, { isOther: true, hasChildren: true })
];

describe('DrilldownDonutChart', () => {
	it('lists every slice with name, amount and percentage in legend mode', () => {
		render(DrilldownDonutChart, { slices, total: 163, currency: 'USD' });
		const legend = within(screen.getByTestId('donut-legend'));
		expect(legend.getAllByRole('button')).toHaveLength(3);
		expect(legend.getByText('Food')).toBeTruthy();
		expect(legend.getByText(money(120))).toBeTruthy();
		expect(legend.getByText('74%')).toBeTruthy();
		expect(legend.getByText('2%')).toBeTruthy();
	});

	it('shows one decimal for shares under 1%', () => {
		render(DrilldownDonutChart, {
			slices: [slice('a', 'Big', 995, 99.5), slice('b', 'Tiny', 5, 0.5)],
			total: 1000
		});
		expect(screen.getByText('0.5%')).toBeTruthy();
	});

	it('shows the total and currency in the center', () => {
		render(DrilldownDonutChart, { slices, total: 163, currency: 'USD' });
		expect(screen.getByTestId('donut-total').textContent).toBe(money(163));
		expect(screen.getByTestId('donut-currency').textContent).toBe('USD');
	});

	it('calls onslice with the tapped slice', async () => {
		const onslice = vi.fn();
		render(DrilldownDonutChart, { slices, total: 163, onslice });
		await fireEvent.click(screen.getByRole('button', { name: /Transport/ }));
		expect(onslice).toHaveBeenCalledWith(slices[1]);
	});

	it('hides the legend in ring-label mode', () => {
		render(DrilldownDonutChart, { slices, total: 163, labels: 'ring' });
		expect(screen.getByTestId('donut').dataset.labelMode).toBe('ring');
		expect(screen.queryByTestId('donut-legend')).toBeNull();
		expect(screen.getByTestId('donut-total')).toBeTruthy();
	});

	it('defaults to the legend', () => {
		render(DrilldownDonutChart, { slices, total: 163 });
		expect(screen.getByTestId('donut').dataset.labelMode).toBe('legend');
	});
});
