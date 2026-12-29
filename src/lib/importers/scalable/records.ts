/**
 * Maps a Scalable Capital MCP distribution record to a ledger transaction,
 * built on the shared distribution decisions (importers/distribution.ts).
 * Pure: no MCP client and no ledger access — the caller supplies the book
 * context (symbol pairs, distribution kinds) and collects the warnings.
 */
import { Posting, Xact } from '#lib/data/model';
import { Dec } from '#lib/utils/decimal';
import {
	distributionPayee,
	incomeAccountTemplate,
	META_ISIN,
	resolveBookSymbol,
	type DistributionEnv
} from '../distribution';
import { buildSymbolMap, type SymbolMap } from '../symbols';
import { accountSymbol, fillTemplate } from '../templates';
import type { ScTransactionDetails } from './api';
import { accountTemplates, type ScalableConfig } from './config';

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
 * The broker's root account, derived from the cash account template by dropping
 * its last leg (`Assets:Investments:Scalable:Cash-{currency}` ->
 * `Assets:Investments:Scalable`). Requires at least two legs, so a bare
 * `Assets:Cash` template yields no root. Scopes the holdings heuristic (see
 * `distribution.ts` `resolveHeldSymbol`) to this broker's accounts: the listing
 * held under the root wins a dual-listed ISIN.
 */
export function brokerAccountRoot(config: ScalableConfig): string | undefined {
	const cash = accountTemplates(config).cashAccount.trim();
	const i = cash.lastIndexOf(':');
	if (i <= 0) return undefined;
	const root = cash.substring(0, i);
	return root.includes(':') ? root : undefined;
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
 * Maps an importable distribution record to the transaction as it would be saved:
 * the cash account credited and the income account debited with the record's amount
 * and currency, the payee template filled, and `isin` + `scalable-id` metadata.
 * Returns undefined (with a warning) when the record cannot be mapped.
 *
 * An unknown ISIN falls back to the ISIN as symbol, flagged `!` with a warning.
 * Non-null tax details are not booked; they warn instead of being dropped silently.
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

	const templates = accountTemplates(env.config);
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
	// Resolve the book symbol, distinguishing an unknown ISIN from a dual listing.
	// A dual listing resolves via the holdings heuristic when the env carries
	// open positions; only an undecided one lands here.
	const resolved = resolveBookSymbol({ isin }, env);
	const candidates = env.symbols.candidates({ isin });
	const ambiguous = resolved === undefined && candidates.length > 1;
	const unknown = resolved === undefined && candidates.length === 0;
	const symbol = resolved ?? (ambiguous ? candidates[0] : isin);
	if (unknown) {
		env.warnings.push(
			`Unknown security (ISIN ${isin}) on ${date}: add the ISIN to the commodity in the book, or to the importer's symbols.`
		);
	} else if (ambiguous) {
		env.warnings.push(
			`ISIN ${isin} is listed under several symbols (${candidates.join(', ')}) on ${date}; booked as ${symbol}. Record the holding under the right symbol, or add a symbols override to choose another.`
		);
	}
	if (t.cash?.taxDetails) {
		env.warnings.push(
			`Tax details are present on the ${date} distribution of ${symbol} but are not booked; review the record in Scalable.`
		);
	}

	const incomeTemplate = incomeAccountTemplate(symbol, templates, env);
	const xact = new Xact();
	xact.date = date;
	xact.payee = distributionPayee(symbol, templates.distributionPayee);
	xact.note = t.cash?.description ?? '';
	xact.flag = unknown || ambiguous ? '!' : '*';
	xact.meta[META_ISIN] = isin;
	if (t.id) xact.meta[META_SCALABLE_ID] = t.id;

	const cash = new Posting();
	cash.account = fillTemplate(templates.cashAccount, { currency });
	cash.amount = amount.toNumber();
	cash.currency = currency;
	const income = new Posting();
	income.account = fillTemplate(incomeTemplate, {
		currency,
		symbol: accountSymbol(symbol)
	});
	income.amount = amount.neg().toNumber();
	income.currency = currency;
	// The receiving side (the positive posting) goes first.
	xact.postings = [cash, income];
	return xact;
}
