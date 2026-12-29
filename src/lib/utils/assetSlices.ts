/**
 * Asset pie slice model: turns per-account value rows into chart-ready pie slices plus a
 * total, as a pure function. Each account is truncated to its first two `:`-separated
 * segments (`Assets:Cash:Bank` → `Assets:Cash`) and values are summed per truncated name,
 * so the pie shows one slice per top-level asset account. Slices are labeled with the
 * second segment only (`Cash`) while `key` keeps the full truncated name for uniqueness.
 *
 * Unlike expenseSlices, there is no drill-down, no "Other" folding and no tree: the card
 * is display-only and every tap navigates to the balance-sheet report.
 */

import type { Slice } from '#lib/utils/expenseSlices';

export interface AssetValueRow {
	account: string;
	value: number;
}

export interface AssetSliceView {
	slices: Slice[];
	total: number;
}

/** Truncates an account name to its first two `:`-separated segments. */
function truncateAccount(account: string): string {
	const parts = account.split(':');
	return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : account;
}

/** The display label for a truncated account: its second segment, or the name itself. */
function sliceLabel(truncated: string): string {
	const parts = truncated.split(':');
	return parts.length >= 2 ? parts[1] : truncated;
}

/**
 * Builds pie slices from per-account value rows. Accounts are grouped by their first two
 * segments and summed; only positive sums get a slice (a doughnut cannot draw zero or
 * negative arcs, and including them would distort every percentage — same rule as
 * expenseSlices.getSliceView). The total is the sum of the shown slices, so percents
 * sum to 100. Slices are sorted by value descending. Empty input yields no slices and
 * a zero total without division errors.
 */
export function buildAssetSlices(rows: AssetValueRow[]): AssetSliceView {
	const totals = new Map<string, number>();
	for (const { account, value } of rows) {
		const key = truncateAccount(account);
		totals.set(key, (totals.get(key) ?? 0) + value);
	}

	const positive = [...totals.entries()].filter(([, value]) => value > 0);
	const total = positive.reduce((sum, [, v]) => sum + v, 0);

	const slices: Slice[] = positive
		.sort((a, b) => b[1] - a[1])
		.map(([key, value]) => ({
			key,
			label: sliceLabel(key),
			value,
			percent: total > 0 ? (value / total) * 100 : 0,
			hasChildren: false,
			isOther: false
		}));

	return { slices, total };
}
