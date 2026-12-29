/**
 * Scalable Capital importer configuration. JSON-serializable, stored in the
 * user settings under `importer.scalable`, so it syncs between devices and is
 * part of backups.
 *
 * The MCP access token is deliberately NOT part of this config: it is a
 * credential and lives in device-only settings (see token.ts), so it is never
 * exported or synced.
 *
 * Shared and exported as plain text: never add a secret here (see importers/config.ts).
 *
 * Account templates may contain `{currency}` and `{symbol}` (the book symbol,
 * with `.` and `_` written as `-`; see importers/templates.ts).
 */
import type { SymbolEntry } from '../symbols';

export interface ScalableConfig {
	/** Broker portfolio to read. Needed only when the account has several. */
	portfolioId?: string;
	/** Cash in one currency, e.g. `Assets:Investments:Scalable:Cash-{currency}`. */
	cashAccount?: string;
	/** Dividends and fund distributions of any kind, e.g. `Income:Investments:Dividend:Scalable:{symbol}`. */
	distributionAccount?: string;
	/**
	 * Income account for securities whose commodity carries `distribution: "interest"`
	 * metadata, e.g. `Income:Investments:Interest:Scalable:{symbol}`. Without it they
	 * use `distributionAccount`.
	 */
	interestAccount?: string;
	/** Payee template for distributions. Default `{symbol} distribution`. */
	distributionPayee?: string;
	/**
	 * Symbol overrides and additions to what the book's `isin` metadata provides:
	 * `[ticker, isin]` or `[ticker, bookSymbol, isin]`.
	 */
	symbols?: SymbolEntry[];
}

export const scalableDefaultConfig: ScalableConfig = {
	cashAccount: 'Assets:Investments:Scalable:Cash-{currency}',
	distributionAccount: 'Income:Investments:Dividend:Scalable:{symbol}',
	distributionPayee: '{symbol} distribution',
	symbols: []
};

/**
 * The account templates with defaults applied. Saved configs from before the
 * account templates existed hold only `portfolioId`, so defaults are filled in
 * here rather than assumed present everywhere the config is read.
 *
 * `interestAccount` passes through unchanged: unlike the others it has no
 * default, so a commodity tagged `distribution: interest` routes to the
 * distribution account until the user configures one (clearing the field
 * disables the routing again).
 */
export function accountTemplates(config: ScalableConfig): {
	cashAccount: string;
	distributionAccount: string;
	interestAccount?: string;
	distributionPayee: string;
} {
	return {
		cashAccount: config.cashAccount ?? scalableDefaultConfig.cashAccount!,
		distributionAccount: config.distributionAccount ?? scalableDefaultConfig.distributionAccount!,
		interestAccount: config.interestAccount,
		distributionPayee: config.distributionPayee ?? scalableDefaultConfig.distributionPayee!
	};
}
