/**
 * Pure date-bucketing helpers: split a date range into day/week/month/quarter/year buckets.
 * Weeks start on Monday (ISO), quarters are calendar quarters. All dates are ISO 'YYYY-MM-DD'
 * strings, handled as local calendar dates (see `dates.ts`).
 */
import { ISODATEFORMAT } from '#lib/constants';
import {
	add,
	addDays,
	diffDays,
	endOfMonth,
	endOfYear,
	formatDate,
	parseDate,
	startOfMonth,
	startOfYear
} from '#lib/utils/dates';

export type Granularity = 'day' | 'week' | 'month' | 'quarter' | 'year';

export const GRANULARITIES: { key: Granularity; label: string }[] = [
	{ key: 'day', label: 'Day' },
	{ key: 'week', label: 'Week' },
	{ key: 'month', label: 'Month' },
	{ key: 'quarter', label: 'Quarter' },
	{ key: 'year', label: 'Year' }
];

/** `dateFrom`/`dateTo` are inclusive ISO dates, clipped to the requested range. */
export interface Bucket {
	key: string;
	label: string;
	dateFrom: string;
	dateTo: string;
}

function periodStart(d: Date, g: Granularity): Date {
	switch (g) {
		case 'day':
			return d;
		case 'week':
			return addDays(d, -((d.getDay() + 6) % 7));
		case 'month':
			return startOfMonth(d);
		case 'quarter':
			return new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
		case 'year':
			return startOfYear(d);
	}
}

function periodEnd(start: Date, g: Granularity): Date {
	switch (g) {
		case 'day':
			return start;
		case 'week':
			return addDays(start, 6);
		case 'month':
			return endOfMonth(start);
		case 'quarter':
			return endOfMonth(new Date(start.getFullYear(), start.getMonth() + 2, 1));
		case 'year':
			return endOfYear(start);
	}
}

function keyOf(start: Date, g: Granularity): string {
	switch (g) {
		case 'day':
		case 'week':
			return formatDate(start, ISODATEFORMAT);
		case 'month':
			return formatDate(start, 'YYYY-MM');
		case 'quarter':
			return `${start.getFullYear()}-Q${Math.floor(start.getMonth() / 3) + 1}`;
		case 'year':
			return formatDate(start, 'YYYY');
	}
}

function labelOf(start: Date, g: Granularity): string {
	switch (g) {
		case 'day':
		case 'week':
			return formatDate(start, 'D MMM');
		case 'month':
			return formatDate(start, 'MMM YY');
		case 'quarter':
			return `Q${Math.floor(start.getMonth() / 3) + 1} ${formatDate(start, 'YY')}`;
		case 'year':
			return formatDate(start, 'YYYY');
	}
}

/** Key of the bucket containing `isoDate`; identical to the keys from `bucketsBetween`. */
export function bucketKeyFor(isoDate: string, g: Granularity): string {
	return keyOf(periodStart(parseDate(isoDate), g), g);
}

/**
 * Contiguous, ordered buckets covering [dateFrom, dateTo]. The first and last buckets
 * are clipped to the range but keep the key/label of the full period.
 */
export function bucketsBetween(dateFrom: string, dateTo: string, g: Granularity): Bucket[] {
	const from = parseDate(dateFrom);
	const to = parseDate(dateTo);
	if (isNaN(from.getTime()) || isNaN(to.getTime()) || from > to) return [];

	const buckets: Bucket[] = [];
	let start = periodStart(from, g);
	while (start <= to) {
		const end = periodEnd(start, g);
		buckets.push({
			key: keyOf(start, g),
			label: labelOf(start, g),
			dateFrom: formatDate(start < from ? from : start, ISODATEFORMAT),
			dateTo: formatDate(end > to ? to : end, ISODATEFORMAT)
		});
		start = add(end, 1, 'day');
	}
	return buckets;
}

/** Sensible bucket size for a range: ~1 month -> day, ~3 months -> week, ~1 year -> month, longer -> quarter/year. */
export function defaultGranularity(dateFrom: string, dateTo: string): Granularity {
	const days = diffDays(parseDate(dateTo), parseDate(dateFrom)) + 1;
	if (days <= 31) return 'day';
	if (days <= 100) return 'week';
	if (days <= 800) return 'month';
	if (days <= 365 * 6) return 'quarter';
	return 'year';
}
