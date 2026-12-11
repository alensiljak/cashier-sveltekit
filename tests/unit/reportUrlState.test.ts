import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import { goto } from '$app/navigation';
import {
	buildReportParams,
	decodeDrillPath,
	encodeDrillPath,
	pushReportState,
	sameQuery,
	writeReportState
} from '../../src/lib/utils/reportUrlState';

describe('drill path encoding', () => {
	it('round-trips account names (which contain ":")', () => {
		const path = ['Expenses:Food', '__other__', 'Expenses:Food:Snacks'];
		expect(decodeDrillPath(encodeDrillPath(path))).toEqual(path);
	});

	it('omits an empty path from the URL and decodes missing values to empty', () => {
		expect(encodeDrillPath([])).toBeUndefined();
		expect(decodeDrillPath(null)).toEqual([]);
		expect(decodeDrillPath('')).toEqual([]);
	});
});

describe('pushReportState vs writeReportState', () => {
	it('pushes a new history entry, while writeReportState replaces the current one', async () => {
		vi.stubGlobal('location', { pathname: '/reports/expenses', search: '?period=month' });
		vi.mocked(goto).mockClear();

		await pushReportState({ period: 'month', path: 'Expenses:Food' });
		expect(vi.mocked(goto).mock.calls[0][0]).toBe(
			'/reports/expenses?period=month&path=Expenses%3AFood'
		);
		expect(vi.mocked(goto).mock.calls[0][1]).toMatchObject({ replace: false });

		await writeReportState({ period: 'week' });
		expect(vi.mocked(goto).mock.calls[1][1]).toMatchObject({ replace: true });
		vi.unstubAllGlobals();
	});

	it('does nothing when the query is unchanged', async () => {
		vi.stubGlobal('location', { pathname: '/reports/expenses', search: '?period=month' });
		vi.mocked(goto).mockClear();
		await pushReportState({ period: 'month' });
		expect(goto).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
	});
});

describe('buildReportParams', () => {
	it('skips undefined, null and empty values and keeps order', () => {
		const p = buildReportParams({
			period: 'month',
			anchor: undefined,
			account: '',
			metric: 'balance',
			x: null
		});
		expect(p.toString()).toBe('period=month&metric=balance');
	});

	it('encodes values', () => {
		expect(buildReportParams({ account: 'Expenses:Food' }).toString()).toBe(
			'account=Expenses%3AFood'
		);
	});
});

describe('sameQuery', () => {
	it('ignores leading ? and param order', () => {
		expect(sameQuery('?a=1&b=2', 'b=2&a=1')).toBe(true);
	});
	it('detects differences', () => {
		expect(sameQuery('?a=1', '?a=2')).toBe(false);
		expect(sameQuery('', '?a=1')).toBe(false);
		expect(sameQuery('', '')).toBe(true);
	});
});
