/*
	TimeRangeSelector periods: the default chip set is unchanged, Day/Week/Quarter are opt-in via
	`presets`, and each period resolves, steps and re-frames correctly (weeks Mon-Sun, calendar
	quarters).
*/
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TimeRangeSelector, {
	DEFAULT_PRESETS,
	PERIODS,
	type PeriodKey
} from '#lib/components/TimeRangeSelector.svelte';

afterEach(cleanup);

const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)!;
const chipLabels = () =>
	Array.from(document.querySelectorAll('div.flex.flex-wrap.gap-1 > button')).map((b) =>
		b.textContent?.trim()
	);

const ALL: PeriodKey[] = ['day', 'week', 'month', 'quarter', 'year', 'custom'];

describe('TimeRangeSelector presets', () => {
	it('keeps the original chips by default', () => {
		render(TimeRangeSelector, { onselect: vi.fn() });
		expect(chipLabels()).toEqual(['Month', '3 Mo', '12 Mo', 'Year', 'Custom']);
	});

	it('shows only the opted-in chips, in the given order', () => {
		render(TimeRangeSelector, { onselect: vi.fn(), presets: ALL });
		expect(chipLabels()).toEqual(['Day', 'Week', 'Month', 'Quarter', 'Year', 'Custom']);
	});

	it('default chips all exist in the typed period list', () => {
		const keys: string[] = PERIODS.map((p) => p.key);
		for (const k of DEFAULT_PRESETS) expect(keys).toContain(k);
	});
});

describe('TimeRangeSelector periods', () => {
	it('week runs Monday to Sunday', () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, {
			onselect,
			presets: ALL,
			initial: 'week',
			initialAnchor: '2025-12-10'
		});
		expect(last(onselect)[0]).toMatchObject({ dateFrom: '2025-12-08', dateTo: '2025-12-14' });
	});

	it('quarter is a calendar quarter', () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, {
			onselect,
			presets: ALL,
			initial: 'quarter',
			initialAnchor: '2025-05-15'
		});
		expect(last(onselect)[0]).toMatchObject({ dateFrom: '2025-04-01', dateTo: '2025-06-30' });
	});

	it('day is a single date', () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, {
			onselect,
			presets: ALL,
			initial: 'day',
			initialAnchor: '2025-05-15'
		});
		expect(last(onselect)[0]).toMatchObject({ dateFrom: '2025-05-15', dateTo: '2025-05-15' });
	});

	it('steps back by one unit of the active period', async () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, {
			onselect,
			presets: ALL,
			initial: 'week',
			initialAnchor: '2025-12-10'
		});
		await fireEvent.click(screen.getByLabelText('Earlier'));
		expect(last(onselect)[0]).toMatchObject({ dateFrom: '2025-12-01', dateTo: '2025-12-07' });

		// Same point in time (Dec 3), re-framed as its quarter, then stepped back a quarter.
		await fireEvent.click(screen.getByRole('button', { name: 'Quarter' }));
		expect(last(onselect)[0]).toMatchObject({ dateFrom: '2025-10-01', dateTo: '2025-12-31' });
		await fireEvent.click(screen.getByLabelText('Earlier'));
		expect(last(onselect)[0]).toMatchObject({ dateFrom: '2025-07-01', dateTo: '2025-09-30' });
	});

	it('switching chips keeps the same point in time', async () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, {
			onselect,
			presets: ALL,
			initial: 'month',
			initialAnchor: '2024-03-20'
		});
		await fireEvent.click(screen.getByRole('button', { name: 'Quarter' }));
		expect(last(onselect)[0]).toMatchObject({ dateFrom: '2024-01-01', dateTo: '2024-03-31' });
		expect(last(onselect)[1]).toMatchObject({ chip: 'quarter', anchor: '2024-03-20' });
	});

	it('cannot step into the future', () => {
		render(TimeRangeSelector, { onselect: vi.fn(), presets: ALL, initial: 'week' });
		expect((screen.getByLabelText('Later') as HTMLButtonElement).disabled).toBe(true);
	});

	it('resolves a deep-linked period that has no chip on this instance', () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, { onselect, initial: 'week', initialAnchor: '2025-12-10' });
		expect(last(onselect)[0]).toMatchObject({ dateFrom: '2025-12-08', dateTo: '2025-12-14' });
	});
});
