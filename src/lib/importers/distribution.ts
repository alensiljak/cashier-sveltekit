/**
 * Shared distribution decisions for the importers. Providers extract their own
 * rows and keep their own extras (IBKR's tax merging, N26's rules engine,
 * provider-specific warning texts); these are the decisions that must not
 * drift apart between providers.
 */
import type { SymbolMap } from './symbols';
import { fillTemplate } from './templates';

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
}

/**
 * The book symbol for a distribution row, or undefined when the security is not
 * (unambiguously) known. The caller decides the fallback and whether to warn:
 * IBKR flags the transaction and warns, N26 falls back to the ISIN silently.
 */
export function resolveBookSymbol(
	row: { isin?: string; symbol?: string },
	env: DistributionEnv
): string | undefined {
	return env.symbols.resolve({ isin: row.isin, symbol: row.symbol });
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
