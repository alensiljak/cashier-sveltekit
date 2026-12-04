import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

import { buildReportParams, sameQuery } from '../../src/lib/utils/reportUrlState';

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
