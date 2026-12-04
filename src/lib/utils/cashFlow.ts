import type { Bucket, Granularity } from '#lib/utils/periodBuckets';
import { bucketKeyFor } from '#lib/utils/periodBuckets';

export interface FlowRow {
	/** ISO date (YYYY-MM-DD) */
	date: string;
	amount: number;
}

/** Credit-normal roots are shown with flipped sign so more income / more owed is positive. */
export function signForAccount(account: string): 1 | -1 {
	const root = account.split(':')[0];
	return root === 'Income' || root === 'Liabilities' || root === 'Equity' ? -1 : 1;
}

/** Sum row amounts into the given buckets (rows outside every bucket are ignored). */
export function bucketActivity(
	rows: FlowRow[],
	buckets: Bucket[],
	granularity: Granularity,
	keyFor: (date: string, g: Granularity) => string = bucketKeyFor
): number[] {
	const index = new Map<string, number>();
	buckets.forEach((b, i) => index.set(b.key, i));
	const sums = buckets.map(() => 0);
	for (const row of rows) {
		const i = index.get(keyFor(row.date, granularity));
		if (i !== undefined) sums[i] += row.amount;
	}
	return sums;
}

/** Balance at the end of each bucket: opening balance plus cumulative activity. */
export function accumulateBalance(activity: number[], opening: number): number[] {
	let running = opening;
	return activity.map((a) => (running += a));
}

export function applySign(values: number[], sign: 1 | -1): number[] {
	return sign === 1 ? values : values.map((v) => (v === 0 ? 0 : v * sign));
}

/** Escape a string for literal use inside a BQL regex (double-quoted string). */
export function escapeAccountRegex(account: string): string {
	return account.replace(/[.*+?^${}()|[\]\\"]/g, '\\$&');
}
