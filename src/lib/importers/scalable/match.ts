/**
 * Duplicate detection for Scalable distribution rows, built on the shared
 * recorded-transaction lookups (importers/existing.ts): exact by the stamped
 * Scalable transaction id first, then the ISIN + amount + date fallback for
 * distributions recorded by hand or without the id.
 *
 * Matching stays one-to-one: the fallback skips candidates stamped with a
 * different Scalable id (they belong to another record) and ids another row
 * already claimed (passed in as `excludeIds`).
 */
import { findRecordedByMeta, findRecordedDistribution, type RecordedMatch } from '../existing';
import { resolveCashAccount } from '../distribution';
import type { CommonDefaults } from '#lib/accountResolution/defaults';
import type { ScTransactionDetails } from './api';
import { scalableBuiltInDefaults, type ScalableConfig } from './config';
import { META_SCALABLE_ID, settlementDate } from './records';

/** The exact id is unique, so its search net is wide; the date only bounds the query. */
const EXACT_WINDOW_DAYS = 366;

export type MatchResult =
	| { status: 'exact'; match: RecordedMatch }
	| { status: 'fallback'; match: RecordedMatch }
	| { status: 'none' };

export interface MatchOptions {
	/** Fallback date window in days. Default 3. */
	windowDays?: number;
	/** Recorded transaction ids other rows already claimed; skipped by the fallback. */
	excludeIds?: Set<number>;
	/**
	 * The common account-resolution defaults (the middle resolution layer), so the
	 * fallback looks up the same cash account the mapping books on.
	 */
	commonDefaults?: CommonDefaults;
	/** The open account names, for the heuristic layer of the cash resolution. */
	accountNames?: string[];
	/** The broker root, scoping the cash heuristic. */
	accountRoot?: string;
}

/** ISO date `days` before/after `iso` (UTC arithmetic). */
function shiftIsoDate(iso: string, days: number): string {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().substring(0, 10);
}

/**
 * Searches the recorded ledger (book files and working set) for the transaction
 * this distribution record duplicates. Exact match on the stamped Scalable id
 * first; when that misses, the ISIN + amount + currency + date-window fallback
 * on the cash account resolved through the shared layers (see
 * `resolveCashAccount`), the same account the mapping books on.
 */
export async function matchDistribution(
	details: ScTransactionDetails,
	config: ScalableConfig,
	options: MatchOptions = {}
): Promise<MatchResult> {
	const t = details.transaction;
	const date = t ? settlementDate(t) : undefined;
	if (!t || !date) return { status: 'none' };

	if (t.id) {
		const exact = await findRecordedByMeta(
			META_SCALABLE_ID,
			t.id,
			shiftIsoDate(date, -EXACT_WINDOW_DAYS),
			shiftIsoDate(date, EXACT_WINDOW_DAYS)
		);
		if (exact.length > 0) return { status: 'exact', match: exact[0] };
	}

	const isin = t.security?.isin;
	const amount = parseFloat(t.cash?.amount ?? '');
	const currency = t.currency;
	if (!isin || !Number.isFinite(amount) || !currency) return { status: 'none' };

	// The same layered cash resolution the mapping books on (config override,
	// common defaults, built-in default): dedup must look where booking goes.
	const account = resolveCashAccount(
		config,
		{
			commonDefaults: options.commonDefaults,
			builtInDefaults: scalableBuiltInDefaults,
			accountNames: options.accountNames,
			accountRoot: options.accountRoot
		},
		currency
	);
	if (!account) return { status: 'none' };
	const loose = await findRecordedDistribution({
		isin,
		account,
		amount,
		currency,
		date,
		windowDays: options.windowDays,
		providerIdKey: META_SCALABLE_ID,
		providerId: t.id,
		excludeIds: options.excludeIds
	});
	if (loose.length > 0) return { status: 'fallback', match: loose[0] };
	return { status: 'none' };
}
