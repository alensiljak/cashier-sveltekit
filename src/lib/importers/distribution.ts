/**
 * Shared distribution decisions for the importers. Providers extract their own
 * rows and keep their own extras (IBKR's tax merging, N26's rules engine,
 * provider-specific warning texts); these are the decisions that must not
 * drift apart between providers.
 */
import type { SymbolMap } from './symbols';
import { accountSymbol, fillTemplate } from './templates';

/**
 * Transaction metadata key linking a distribution to its security. Reports read
 * it to link a distribution to the commodity. Importers that resolve the ISIN
 * write it under this key (N26, Scalable); IBKR keeps the ISIN in the review
 * details only.
 */
export const META_ISIN = 'isin';

/** What the shared decisions need from the book and the importer config. */
export interface DistributionEnv {
	/** ISIN/ticker -> book symbol, from the book's `isin` metadata plus config overrides. */
	symbols: SymbolMap;
	/** Book symbol -> the commodity's `distribution` metadata (e.g. `interest`). */
	distributionKinds?: Record<string, string>;
	/**
	 * Commodity symbol -> accounts with an open position in it (see
	 * `existing.ts` `loadOpenPositions`). Enables the holdings heuristic that
	 * resolves a dual-listed ISIN to the listing actually held.
	 */
	openPositions?: Map<string, string[]>;
	/**
	 * The importing broker's root account (e.g. `Assets:Investments:Scalable`),
	 * scoping the holdings heuristic to this broker's accounts.
	 */
	accountRoot?: string;
}

/** The last leg of an account name. */
function lastLeg(account: string): string {
	return account.slice(account.lastIndexOf(':') + 1);
}

/**
 * Holdings heuristic for a dual-listed ISIN: of the candidate book symbols, pick
 * the listing the book actually holds. Tiers, strongest first, each deciding only
 * when exactly one candidate remains:
 * 1. held in an account under the broker root (`env.accountRoot`),
 * 2. held in an account named after the symbol (last leg = `accountSymbol`),
 * 3. held anywhere.
 * Returns undefined when no tier decides uniquely (or no positions are known).
 */
export function resolveHeldSymbol(
	candidates: string[],
	env: DistributionEnv
): string | undefined {
	const positions = env.openPositions;
	if (!positions || candidates.length < 2) return undefined;
	const held = candidates.filter((c) => (positions.get(c)?.length ?? 0) > 0);
	if (held.length === 0) return undefined;
	const unique = (symbols: string[]): string | undefined =>
		symbols.length === 1 ? symbols[0] : undefined;

	const root = env.accountRoot;
	if (root) {
		const under = held.filter((c) =>
			positions.get(c)!.some((a) => a === root || a.startsWith(`${root}:`))
		);
		const pick = unique(under);
		if (pick) return pick;
	}
	const named = held.filter((c) =>
		positions.get(c)!.some((a) => lastLeg(a) === accountSymbol(c))
	);
	const pick = unique(named);
	if (pick) return pick;
	return unique(held);
}

/**
 * The book symbol for a distribution row, or undefined when the security is not
 * (unambiguously) known. The caller decides the fallback and whether to warn:
 * IBKR flags the transaction and warns, N26 falls back to the ISIN silently.
 *
 * A dual-listed ISIN (several book symbols, no ticker to pick one) falls back to
 * the holdings heuristic: the listing the book actually holds.
 */
export function resolveBookSymbol(
	row: { isin?: string; symbol?: string },
	env: DistributionEnv
): string | undefined {
	const resolved = env.symbols.resolve({ isin: row.isin, symbol: row.symbol });
	if (resolved !== undefined) return resolved;
	const candidates = env.symbols.candidates({ isin: row.isin, symbol: row.symbol });
	if (candidates.length > 1) return resolveHeldSymbol(candidates, env);
	return undefined;
}

/** Whether the security's distributions are booked as interest, per its commodity metadata. */
export function isInterestDistribution(symbol: string, env: DistributionEnv): boolean {
	return env.distributionKinds?.[symbol] === 'interest';
}

/**
 * The income account template for a distribution: the interest account when the
 * security is tagged `distribution: interest` and one is configured, otherwise
 * the distribution account. Filling the template is the caller's — providers
 * differ in how they render the symbol into an account name.
 */
export function incomeAccountTemplate(
	symbol: string,
	accounts: { distributionAccount: string; interestAccount?: string },
	env: DistributionEnv
): string {
	return isInterestDistribution(symbol, env) && accounts.interestAccount
		? accounts.interestAccount
		: accounts.distributionAccount;
}

/** The payee of a distribution, from the payee template. Default `{symbol} distribution`. */
export function distributionPayee(symbol: string, template = '{symbol} distribution'): string {
	return fillTemplate(template, { symbol });
}
