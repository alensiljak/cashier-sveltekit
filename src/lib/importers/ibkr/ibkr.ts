import type { ImportedXact, Importer } from '../types';
import { brokerAccountRoot, layeredCashTemplate } from '../distribution';
import { ibkrBuiltInDefaults, ibkrCashAccount, ibkrFieldDefaults, type IbkrConfig } from './config';
import { cashTransactions } from './cashTransactions';
import { isFlexQuery, parseFlexQuery } from './flexXml';
import { balances } from './balances';
import { matchIbkr } from './dedup';
import { trades } from './trades';
import { fillTemplate } from '../templates';
import { SymbolMap, type SymbolEntry } from '../symbols';

/**
 * Interactive Brokers Flex Query (XML). Work in progress: so far only cash transactions are
 * imported (phase 4). Trades, balance assertions and dedup follow.
 *
 * The default config seeds only the provider-specific fields. The shared-role
 * templates (cash, distribution, interest, withholding tax, payee) are deliberately
 * absent: they live in the built-in-defaults layer of the shared resolution and are
 * never written into a saved config, so the common defaults apply to a freshly
 * configured importer.
 */
export const ibkrImporter: Importer<IbkrConfig> = {
	id: 'ibkr',
	name: 'Interactive Brokers (Flex XML)',
	defaultConfig: {
		stockAccount: ibkrFieldDefaults.stockAccount,
		capitalGainAccount: ibkrFieldDefaults.capitalGainAccount,
		brokerInterestAccount: ibkrFieldDefaults.brokerInterestAccount,
		feesAccount: ibkrFieldDefaults.feesAccount,
		transferAccounts: { EUR: 'Assets:Bank-Accounts:N26' },
		symbols: []
	},

	// Used to look up recorded transactions; the cash account of the first transfer currency.
	account(config, ctx) {
		const currency = Object.keys(config.transferAccounts ?? {})[0] ?? 'EUR';
		return ibkrCashAccount(
			config,
			{ commonDefaults: ctx?.commonDefaults, accountNames: ctx?.accountNames },
			currency
		);
	},

	identify: isFlexQuery,

	dedup: {
		// Anything that touches the broker's cash or stock accounts.
		isRelevant(config, xact, ctx) {
			// Prefixes of the cash and stock account templates with {broker} filled.
			// The cash template comes through the shared layers (config, common
			// defaults, built-in), so relevance matches the account the import books
			// on. A template whose {broker} cannot be filled is skipped rather than
			// cut at the placeholder (which would widen the match to other brokers
			// or to everything); an empty prefix never matches.
			const cash = layeredCashTemplate(config, {
				commonDefaults: ctx?.commonDefaults,
				builtInDefaults: ibkrBuiltInDefaults
			});
			const prefixes = [cash, config.stockAccount]
				.filter((t): t is string => !!t)
				.map((t) => fillTemplate(t, { broker: config.brokerName }))
				.filter((t) => !t.includes('{broker}'))
				.map((t) => t.split('{')[0])
				.filter((prefix) => prefix.length > 0);
			return xact.postings.some((p) => prefixes.some((prefix) => p.account.startsWith(prefix)));
		},
		match: matchIbkr
	},

	extract(text, config, ctx = {}) {
		const warnings = ctx.warnings ?? [];
		const entries: SymbolEntry[] = [
			...(ctx.symbolIsins ?? []).map(([symbol, isin]): SymbolEntry => [symbol, isin]),
			...(config.symbols ?? [])
		];
		const symbols = new SymbolMap(entries);
		const distributionKinds = ctx.distributionKinds;

		const result: ImportedXact[] = [];
		for (const statement of parseFlexQuery(text)) {
			result.push(
				...cashTransactions(statement.cashTransactions, {
					config,
					symbols,
					distributionKinds,
					openPositions: ctx.openPositions,
					accountRoot: brokerAccountRoot(
						config.brokerName,
						layeredCashTemplate(config, {
							commonDefaults: ctx.commonDefaults,
							builtInDefaults: ibkrBuiltInDefaults
						})
					),
					commonDefaults: ctx.commonDefaults,
					builtInDefaults: ibkrBuiltInDefaults,
					accountNames: ctx.accountNames,
					warnings
				})
			);
			// Trades and balance assertions resolve the cash account through the same
			// layers as the cash rows (task 9.18): the common defaults must reach them,
			// or they book and assert on a different account than the rows do.
			const cashLayers = {
				commonDefaults: ctx.commonDefaults,
				builtInDefaults: ibkrBuiltInDefaults,
				accountNames: ctx.accountNames
			};
			result.push(...trades(statement.trades, { config, symbols, ...cashLayers, warnings }));
			if (config.sections?.assertions !== false)
				result.push(...balances(statement, { config, symbols, ...cashLayers, warnings }));
			if (statement.corporateActions.length > 0)
				warnings.push(
					`${statement.corporateActions.length} corporate actions not imported (not supported).`
				);
		}
		return result;
	}
};
