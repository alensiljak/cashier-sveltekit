import type { AccountRole } from '#lib/accountResolution/resolution';
import type { DistributionConfig, ResolutionLayers } from '../distribution';
import { resolveCashAccount } from '../distribution';
import { fillTemplate } from '../templates';
import type { SymbolEntry } from '../symbols';

/**
 * JSON-serializable, so it can live in Settings or OPFS.
 *
 * Account templates may contain `{currency}`, `{symbol}` (the book symbol, with `.` and `_`
 * written as `-`) and `{broker}` (the configured broker name). Extends the shared
 * distribution config base: account derivation delegates to the shared account
 * resolution, where unset templates fall back to the common defaults, the built-in
 * defaults below and the heuristics.
 *
 * Shared and exported as plain text: never add a secret here (see importers/config.ts).
 */
export interface IbkrConfig extends DistributionConfig {
	/** Holdings of one security, e.g. `Assets:Investments:IB:Stocks:{symbol}`. */
	stockAccount: string;
	/** Realized gains on sales. */
	capitalGainAccount: string;
	/** Interest the broker pays or charges on cash balances. */
	brokerInterestAccount: string;
	/** Commissions and fees. */
	feesAccount: string;
	/** Where deposits come from / withdrawals go to, by currency: `{ EUR: 'Assets:Bank:EUR' }`. */
	transferAccounts: Record<string, string>;
	/**
	 * Symbol overrides and additions to what the book's `isin` metadata provides:
	 * `[ticker, isin]` or `[ticker, bookSymbol, isin]`.
	 */
	symbols?: SymbolEntry[];
	/** Which sections of the report to import. Missing entries default to included. */
	sections?: IbkrSections;
}

export interface IbkrSections {
	/** Balance assertions (cash and open positions). */
	assertions?: boolean;
}

/**
 * The account templates IBKR ships, as the built-in-defaults layer of the shared
 * resolution (below the common defaults). Never written into a saved config.
 */
export const ibkrBuiltInDefaults = {
	cash: 'Assets:Investments:IB:Cash:{currency}',
	distribution: 'Income:Investments:Dividend:IB:{symbol}',
	interest: 'Income:Investments:Interest:IB:{symbol}',
	withholdingTax: 'Expenses:Investments:IB:WithholdingTax'
} as const satisfies Partial<Record<AccountRole, string>>;

/**
 * The shipped defaults of IBKR's provider-specific fields (outside the shared
 * resolution roles). They seed the default config and serve as the fallback
 * when a template's `{broker}` cannot be filled (see templates.ts
 * `fillTemplateOr`).
 */
export const ibkrFieldDefaults = {
	stockAccount: 'Assets:Investments:IB:Stocks:{symbol}',
	capitalGainAccount: 'Income:Investments:CapitalGain:IB',
	brokerInterestAccount: 'Income:Investments:Interest:IB',
	feesAccount: 'Expenses:Investments:IB:Fees'
} as const;

/**
 * The cash account for a currency outside the shared resolver (deposits, fees,
 * interest, trades, balance assertions, duplicate matching): resolved through
 * the same layers as the resolver — the config's template, then the common
 * defaults, then the built-in default — so booking and lookup always agree.
 * Falls back to the filled built-in default, which needs only the currency, so
 * a placeholder is never left literal.
 */
export function ibkrCashAccount(
	config: IbkrConfig,
	layers: ResolutionLayers,
	currency: string
): string {
	const resolved = resolveCashAccount(
		config,
		{ ...layers, builtInDefaults: layers.builtInDefaults ?? ibkrBuiltInDefaults },
		currency
	);
	return resolved ?? fillTemplate(ibkrBuiltInDefaults.cash, { currency });
}
