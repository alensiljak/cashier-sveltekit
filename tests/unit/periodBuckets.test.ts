import { describe, expect, it } from 'vitest';
import {
	GRANULARITIES,
	bucketKeyFor,
	bucketsBetween,
	defaultGranularity
} from '#lib/utils/periodBuckets';

describe('bucketsBetween', () => {
	it('day: one bucket per day', () => {
		const b = bucketsBetween('2025-03-30', '2025-04-02', 'day');
		expect(b.map((x) => x.key)).toEqual(['2025-03-30', '2025-03-31', '2025-04-01', '2025-04-02']);
		expect(b[0]).toEqual({
			key: '2025-03-30',
			label: '30 Mar',
			dateFrom: '2025-03-30',
			dateTo: '2025-03-30'
		});
	});

	it('single-day range', () => {
		for (const g of GRANULARITIES) {
			const b = bucketsBetween('2025-06-11', '2025-06-11', g.key);
			expect(b).toHaveLength(1);
			expect(b[0].dateFrom).toBe('2025-06-11');
			expect(b[0].dateTo).toBe('2025-06-11');
		}
	});

	it('week: Monday keys, clipped at both edges', () => {
		// 2025-06-11 is a Wednesday; 2025-06-23 a Monday
		const b = bucketsBetween('2025-06-11', '2025-06-23', 'week');
		expect(b.map((x) => x.key)).toEqual(['2025-06-09', '2025-06-16', '2025-06-23']);
		expect(b[0]).toMatchObject({ dateFrom: '2025-06-11', dateTo: '2025-06-15', label: '9 Jun' });
		expect(b[1]).toMatchObject({ dateFrom: '2025-06-16', dateTo: '2025-06-22' });
		expect(b[2]).toMatchObject({ dateFrom: '2025-06-23', dateTo: '2025-06-23' });
	});

	it('week across the year boundary', () => {
		// 2024-12-30 is a Monday; 2025-01-01 a Wednesday
		const b = bucketsBetween('2024-12-28', '2025-01-06', 'week');
		expect(b.map((x) => x.key)).toEqual(['2024-12-23', '2024-12-30', '2025-01-06']);
		expect(b[1]).toMatchObject({ dateFrom: '2024-12-30', dateTo: '2025-01-05' });
		expect(bucketKeyFor('2025-01-01', 'week')).toBe('2024-12-30');
	});

	it('month: clipped edges, leap day', () => {
		const b = bucketsBetween('2024-01-15', '2024-03-10', 'month');
		expect(b.map((x) => x.key)).toEqual(['2024-01', '2024-02', '2024-03']);
		expect(b[0]).toMatchObject({ dateFrom: '2024-01-15', dateTo: '2024-01-31', label: 'Jan 24' });
		expect(b[1]).toMatchObject({ dateFrom: '2024-02-01', dateTo: '2024-02-29' });
		expect(b[2]).toMatchObject({ dateFrom: '2024-03-01', dateTo: '2024-03-10' });
	});

	it('non-leap February', () => {
		const b = bucketsBetween('2025-02-01', '2025-02-28', 'month');
		expect(b).toHaveLength(1);
		expect(b[0].dateTo).toBe('2025-02-28');
	});

	it('month across year boundary', () => {
		const b = bucketsBetween('2024-11-20', '2025-02-05', 'month');
		expect(b.map((x) => x.key)).toEqual(['2024-11', '2024-12', '2025-01', '2025-02']);
	});

	it('quarter: calendar quarters', () => {
		const b = bucketsBetween('2024-11-15', '2025-05-20', 'quarter');
		expect(b.map((x) => x.key)).toEqual(['2024-Q4', '2025-Q1', '2025-Q2']);
		expect(b.map((x) => x.label)).toEqual(['Q4 24', 'Q1 25', 'Q2 25']);
		expect(b[0]).toMatchObject({ dateFrom: '2024-11-15', dateTo: '2024-12-31' });
		expect(b[1]).toMatchObject({ dateFrom: '2025-01-01', dateTo: '2025-03-31' });
		expect(b[2]).toMatchObject({ dateFrom: '2025-04-01', dateTo: '2025-05-20' });
	});

	it('year: clipped edges', () => {
		const b = bucketsBetween('2023-07-01', '2025-02-01', 'year');
		expect(b.map((x) => x.key)).toEqual(['2023', '2024', '2025']);
		expect(b[0]).toMatchObject({ dateFrom: '2023-07-01', dateTo: '2023-12-31', label: '2023' });
		expect(b[2]).toMatchObject({ dateFrom: '2025-01-01', dateTo: '2025-02-01' });
	});

	it('is contiguous with no gaps for every granularity', () => {
		for (const g of GRANULARITIES) {
			const b = bucketsBetween('2023-12-20', '2025-03-05', g.key);
			expect(b[0].dateFrom).toBe('2023-12-20');
			expect(b[b.length - 1].dateTo).toBe('2025-03-05');
			for (let i = 1; i < b.length; i++) {
				const prevEnd = new Date(b[i - 1].dateTo + 'T00:00:00Z').getTime();
				const start = new Date(b[i].dateFrom + 'T00:00:00Z').getTime();
				expect(start - prevEnd).toBe(86_400_000);
			}
		}
	});

	it('survives DST transitions', () => {
		const b = bucketsBetween('2025-03-01', '2025-04-05', 'day');
		expect(b).toHaveLength(36);
	});

	it('returns [] for inverted range', () => {
		expect(bucketsBetween('2025-02-01', '2025-01-01', 'day')).toEqual([]);
	});
});

describe('bucketKeyFor', () => {
	it('matches the keys used by bucketsBetween', () => {
		for (const g of GRANULARITIES) {
			for (const bucket of bucketsBetween('2024-12-01', '2025-02-15', g.key)) {
				expect(bucketKeyFor(bucket.dateFrom, g.key)).toBe(bucket.key);
				expect(bucketKeyFor(bucket.dateTo, g.key)).toBe(bucket.key);
			}
		}
	});

	it('formats keys', () => {
		expect(bucketKeyFor('2025-05-14', 'day')).toBe('2025-05-14');
		expect(bucketKeyFor('2025-05-14', 'week')).toBe('2025-05-12');
		expect(bucketKeyFor('2025-05-14', 'month')).toBe('2025-05');
		expect(bucketKeyFor('2025-05-14', 'quarter')).toBe('2025-Q2');
		expect(bucketKeyFor('2025-05-14', 'year')).toBe('2025');
	});
});

describe('defaultGranularity', () => {
	it('picks by span', () => {
		expect(defaultGranularity('2025-01-01', '2025-01-31')).toBe('day');
		expect(defaultGranularity('2025-01-01', '2025-01-01')).toBe('day');
		expect(defaultGranularity('2025-01-01', '2025-03-31')).toBe('week');
		expect(defaultGranularity('2025-01-01', '2025-12-31')).toBe('month');
		expect(defaultGranularity('2023-01-01', '2025-12-31')).toBe('quarter');
		expect(defaultGranularity('2010-01-01', '2025-12-31')).toBe('year');
	});
});
