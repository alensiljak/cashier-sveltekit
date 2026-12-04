/*
	TimeRangeSelector granularity row: hidden by default, follows the range until the user picks
	one, then sticks; the Auto chip goes back to following the range.
*/
import { cleanup, fireEvent, render, screen, within } from '@testing-library/svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TimeRangeSelector from '#lib/components/TimeRangeSelector.svelte';
import { defaultGranularity } from '#lib/utils/periodBuckets';

afterEach(cleanup);

const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)!;
const group = () => within(screen.getByRole('group', { name: 'Granularity' }));

describe('TimeRangeSelector granularity', () => {
	it('is hidden and absent from state by default', () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, { onselect });
		expect(screen.queryByRole('group', { name: 'Granularity' })).toBeNull();
		expect(last(onselect)[1].granularity).toBeUndefined();
	});

	it('follows the range until overridden, then sticks; Auto resets', async () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, { onselect, showGranularity: true, initial: 'month' });
		let [range, state] = last(onselect);
		expect(state.granularity).toBe(defaultGranularity(range.dateFrom, range.dateTo));

		// Pick a granularity that differs from whatever auto gives for a year.
		await fireEvent.click(screen.getAllByRole('button', { name: 'Year' })[0]);
		[range, state] = last(onselect);
		const yearAuto = defaultGranularity(range.dateFrom, range.dateTo);
		expect(state.granularity).toBe(yearAuto);
		const target = yearAuto === 'day' ? 'Week' : 'Day';
		await fireEvent.click(group().getByRole('button', { name: target }));
		const picked = last(onselect)[1].granularity;
		expect(picked).not.toBe(yearAuto);

		// Range change keeps the explicit choice.
		await fireEvent.click(screen.getByRole('button', { name: '3 Mo' }));
		expect(last(onselect)[1].granularity).toBe(picked);

		await fireEvent.click(group().getByRole('button', { name: 'Auto' }));
		[range, state] = last(onselect);
		expect(state.granularity).toBe(defaultGranularity(range.dateFrom, range.dateTo));
	});

	it('treats initialGranularity as an override', () => {
		const onselect = vi.fn();
		render(TimeRangeSelector, { onselect, showGranularity: true, initialGranularity: 'week' });
		expect(last(onselect)[1].granularity).toBe('week');
		expect(group().getByRole('button', { name: 'Auto' })).toBeTruthy();
	});
});
