import { describe, expect, it } from 'vitest';
import {
	accumulateBalance,
	applySign,
	bucketActivity,
	escapeAccountRegex,
	signForAccount
} from '#lib/utils/cashFlow';
import type { Bucket, Granularity } from '#lib/utils/periodBuckets';

const buckets: Bucket[] = [
	{ key: '2025-01', label: 'Jan', dateFrom: '2025-01-01', dateTo: '2025-01-31' },
	{ key: '2025-02', label: 'Feb', dateFrom: '2025-02-01', dateTo: '2025-02-28' }
];
const keyFor = (d: string, _g: Granularity) => d.slice(0, 7);

describe('cashFlow', () => {
	it('buckets activity and ignores out-of-range rows', () => {
		const rows = [
			{ date: '2025-01-05', amount: 10 },
			{ date: '2025-01-20', amount: -4 },
			{ date: '2025-02-01', amount: 7 },
			{ date: '2025-03-01', amount: 99 }
		];
		expect(bucketActivity(rows, buckets, 'month', keyFor)).toEqual([6, 7]);
	});

	it('accumulates balance from the opening balance', () => {
		expect(accumulateBalance([6, 0, -2], 100)).toEqual([106, 106, 104]);
	});

	it('flips sign for credit-normal roots', () => {
		expect(signForAccount('Income:Salary')).toBe(-1);
		expect(signForAccount('Liabilities:Card')).toBe(-1);
		expect(signForAccount('Equity:Opening')).toBe(-1);
		expect(signForAccount('Assets:Bank')).toBe(1);
		expect(signForAccount('Expenses:Food')).toBe(1);
		expect(applySign([1, 0, -2], -1)).toEqual([-1, 0, 2]);
	});

	it('escapes regex characters in account names', () => {
		expect(escapeAccountRegex('Assets:A.B(c)')).toBe('Assets:A\\.B\\(c\\)');
	});
});
