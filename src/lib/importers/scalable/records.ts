/**
 * Maps a Scalable Capital MCP distribution record to a ledger transaction,
 * delegating the shared mapping to `resolveDistribution`
 * (importers/distribution.ts). Pure: no MCP client and no ledger access — the
 * caller supplies the book context (symbol pairs, distribution kinds) and
 * collects the warnings.
 */
import type { Xact } from '#lib/data/model';
import { Dec } from '#lib/utils/decimal';
import {
	resolveDistribution,
	type DistributionConfig,
	type DistributionEnv
} from '../distribution';
import { buildSymbolMap, type SymbolMap } from '../symbols';
import type { ScTransactionDetails } from './api';
import { scalableBuiltInDefaults, type ScalableConfig } from './config';

/** Metadata key stamping the Scalable transaction id — the exact match key. */
export const META_SCALABLE_ID = 'scalable-id';

/** What the mapping needs: the config, the book context, and the warnings out-param. */
export interface ScalableMappingEnv extends DistributionEnv {
	config: ScalableConfig;
	warnings: string[];
}

/** The symbol map for the mapping: book pairs plus config overrides, config wins per ISIN. */
export function scalableSymbolMap(
	bookPairs: [string, string][],
	config: ScalableConfig
): SymbolMap {
	return buildSymbolMap(bookPairs, config.symbols);
}

/**
 * Whether a details record is an importable distribution: a settled, non-cancelled,
 * non-pending DISTRIBUTION cash transaction. Everything else stays view-only.
 */
export function isImportableDistribution(details: ScTransactionDetails): boolean {
	const t = details.transaction;
	if (!t) return false;
	if (t.kind !== 'cash') return false;
	if (t.cash?.transactionType !== 'DISTRIBUTION') return false;
	if (t.isPending || t.isCancellation) return false;
	return (t.history ?? []).some((h) => h.state === 'SETTLED');
}

/** The settlement date: the SETTLED history entry's day, else the last event's day. */
export function settlementDate(
	t: NonNullable<ScTransactionDetails['transaction']>
): string | undefined {
	const settled = (t.history ?? []).find((h) => h.state === 'SETTLED');
	const iso = settled?.timestamp ?? t.lastEventAt;
	return iso ? iso.substring(0, 10) : undefined;
}

/**
 * Maps an importable distribution record to the transaction as it would be saved.
 * The shared pipeline (symbol resolution, unknown/ambiguous handling, warnings,
 * flag, payee, account derivation, `isin` metadata) is `resolveDistribution`'s;
 * Scalable keeps what is its own: the importability predicate, the settlement
 * date, the record validation, the MCP id stamping, and the tax details
 * warning with its `!` flag.
 *
 * The config's own templates are the provider overrides; Scalable's shipped
 * templates go in as the built-in-defaults layer below the common defaults, so a
 * common default wins over them and nothing built-in is ever saved.
 *
 * Returns undefined (with a warning) when the record cannot be mapped.
 */
export function mapDistribution(
	details: ScTransactionDetails,
	env: ScalableMappingEnv
): Xact | undefined {
	const t = details.transaction;
	if (!t || !isImportableDistribution(details)) return undefined;

	const date = settlementDate(t);
	const rawAmount = t.cash?.amount;
	if (!date || !rawAmount) {
		env.warnings.push(`Distribution ${t.id ?? ''} has no settlement date or amount; skipped.`);
		return undefined;
	}
	const currency = t.currency;
	if (!currency) {
		env.warnings.push(`Distribution ${t.id ?? ''} on ${date} has no currency; skipped.`);
		return undefined;
	}
	let amount: Dec;
	try {
		amount = Dec.parse(rawAmount);
	} catch {
		env.warnings.push(
			`Distribution ${t.id ?? ''} on ${date} has an unreadable amount "${rawAmount}"; skipped.`
		);
		return undefined;
	}
	const isin = t.security?.isin;
	if (!isin) {
		env.warnings.push(
			`Distribution ${t.id ?? ''} on ${date} has no ISIN; skipped — record it by hand so it can be linked to the security.`
		);
		return undefined;
	}

	// The config as saved (its templates are the provider overrides); Scalable's
	// shipped templates join as the built-in-defaults layer, below the common defaults.
	const config: DistributionConfig = env.config;

	const result = resolveDistribution(
		{
			isin,
			amount: amount.toNumber(),
			currency,
			date,
			note: t.cash?.description ?? ''
		},
		config,
		{ ...env, builtInDefaults: scalableBuiltInDefaults },
		env.warnings
	);

	// Scalable-specific: tax details are not booked (Scalable has no built-in
	// withholding account and never passes a tax amount); warn instead of
	// dropping them silently, and flag the transaction so the unbooked tax is
	// visible in review.
	const xact = result.xact;
	if (t.cash?.taxDetails) {
		env.warnings.push(
			`Tax details are present on the ${date} distribution of ${result.symbol} but are not booked; review the record in Scalable.`
		);
		xact.flag = '!';
	}

	if (t.id) xact.meta[META_SCALABLE_ID] = t.id;
	return xact;
}
