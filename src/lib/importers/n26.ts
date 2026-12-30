import { Posting, Xact } from '#lib/data/model';
import { PLACEHOLDER_ACCOUNT } from '#lib/utils/xactUtils';
import type { AccountRole } from '#lib/accountResolution/resolution';
import { parseCsv } from './csv';
import {
	brokerAccountRoot,
	resolveDistribution,
	type DistributionConfig,
	type DistributionEnv
} from './distribution';
import { allRules, compileRules, describeRule, evaluateRules, type RuleConfig } from './rules';
import { buildSymbolMap } from './symbols';
import type { ImportedXact, Importer } from './types';

const HEADER_START = '"Booking Date","Value Date","Partner Name"';
const ISIN_RE = /\bISIN\s+([A-Z]{2}[A-Z0-9]{9}\d)\b/;
const DIVIDEND_RE = /cash dividend/i;

/**
 * JSON-serializable, so it can live in Settings or OPFS.
 *
 * Shared and exported as plain text: never add a secret here (see importers/config.ts).
 *
 * Extends the shared distribution config base: account derivation delegates to the
 * shared account resolution (`resolveDistribution`), where unset templates fall back
 * to the common defaults, the built-in defaults below and the heuristics.
 */
export interface N26Config extends DistributionConfig, RuleConfig {
	/**
	 * The N26 bank account: the cash leg of every row, and the account duplicate
	 * detection matches on (see `account()` below).
	 */
	cashAccount?: string;
	/** Account currency. Default EUR. */
	currency?: string;
	/** Account for uncategorized incoming payments. Default is the placeholder account. */
	defaultIncome?: string;
	/** Account for uncategorized outgoing payments. Default is the placeholder account. */
	defaultExpense?: string;
}

/**
 * The account templates N26 ships, as the built-in-defaults layer of the shared
 * resolution (below the common defaults). Never written into a saved config.
 */
export const n26BuiltInDefaults = {
	distribution: 'Income:Dividends:{symbol}'
} as const satisfies Partial<Record<AccountRole, string>>;

function posting(account: string, amount: number, currency: string): Posting {
	const p = new Posting();
	p.account = account;
	p.amount = amount;
	p.currency = currency;
	return p;
}

export const n26Importer: Importer<N26Config> = {
	id: 'n26',
	name: 'N26 (CSV)',
	usesRules: true,
	defaultConfig: {
		cashAccount: 'Assets:Bank-Accounts:N26',
		currency: 'EUR',
		distributionPayee: '{symbol} distribution',
		symbols: [],
		rules: []
	},
	account: (config) => config.cashAccount ?? '',

	identify(text) {
		return text.replace(/^﻿/, '').startsWith(HEADER_START);
	},

	extract(text, config, ctx = {}) {
		const currency = config.currency ?? 'EUR';
		const rules = ctx.applyRules === false ? [] : compileRules(allRules(config));
		const warnings = ctx.warnings ?? [];
		// Book pairs first, config overrides win per ISIN. Callers that pass no pairs
		// (only the ISIN -> symbol map) are supported as well.
		const bookPairs: [string, string][] =
			ctx.symbolIsins ??
			Object.entries(ctx.isinToSymbol ?? {}).map(([isin, symbol]) => [symbol, isin]);
		const symbols = buildSymbolMap(bookPairs, config.symbols);
		// The bank account yields no broker root (see brokerAccountRoot): without a
		// broker name the holdings heuristic stays undecided and dual-listed ISINs
		// warn. Setting the broker name scopes the position check to that root.
		const env: DistributionEnv = {
			symbols,
			distributionKinds: ctx.distributionKinds,
			openPositions: ctx.openPositions,
			accountRoot: brokerAccountRoot(config.brokerName, config.cashAccount),
			commonDefaults: ctx.commonDefaults,
			builtInDefaults: n26BuiltInDefaults,
			accountNames: ctx.accountNames
		};

		return parseCsv(text).map((row): ImportedXact => {
			const amount = Number(row['Amount (EUR)']);
			const reference = row['Payment Reference'].trim();
			const partner = row['Partner Name'].trim();
			const matchText = [partner, reference].filter(Boolean);

			const xact = new Xact();
			xact.date = row['Booking Date'];

			const details: [string, string][] = [['Original payee', partner]];
			if (reference) details.push(['Reference', reference]);
			if (row['Value Date'] !== row['Booking Date'])
				details.push(['Value date', row['Value Date']]);
			const origCurrency = row['Original Currency'];
			if (origCurrency && origCurrency !== currency) {
				details.push(['Original amount', `${row['Original Amount']} ${origCurrency}`]);
				details.push(['Exchange rate', row['Exchange Rate']]);
			}

			const isin = DIVIDEND_RE.test(reference) ? ISIN_RE.exec(reference)?.[1] : undefined;
			let defaultPayee = partner;
			let defaultAccount =
				amount < 0
					? (config.defaultExpense ?? PLACEHOLDER_ACCOUNT)
					: (config.defaultIncome ?? PLACEHOLDER_ACCOUNT);
			let cashAccount = config.cashAccount ?? '';
			let resolvedFlag: string | undefined;
			if (isin) {
				// The shared pipeline: symbol resolution (holdings heuristic for dual
				// listings), unknown/ambiguous warnings, flag, payee, account derivation
				// and the isin metadata. The bank account is always the cash-leg
				// override: duplicate detection matches on the same account.
				const distConfig: DistributionConfig = {
					brokerName: config.brokerName,
					cashAccount: config.cashAccount,
					distributionAccount: config.distributionAccount,
					interestAccount: config.interestAccount,
					withholdingTaxAccount: config.withholdingTaxAccount,
					distributionPayee: config.distributionPayee
				};
				const result = resolveDistribution(
					{ isin, amount, currency, date: row['Booking Date'], note: '' },
					distConfig,
					env,
					warnings
				);
				defaultPayee = result.xact.payee ?? partner;
				defaultAccount = result.xact.postings[1]?.account ?? PLACEHOLDER_ACCOUNT;
				cashAccount = result.xact.postings[0]?.account ?? config.cashAccount ?? '';
				resolvedFlag = result.xact.flag;
				Object.assign(xact.meta, result.xact.meta);
				xact.note = '';
				details.push(['ISIN', isin]);
				// The symbol first, so a new rule is prefilled with something readable.
				matchText.unshift(result.symbol);
			} else {
				xact.note = reference;
			}

			// Rules apply to distributions too, e.g. to send a bond fund to an interest account.
			const outcome = evaluateRules(rules, matchText);
			xact.payee = outcome.payee ?? defaultPayee;
			const counterAccount = outcome.account ?? defaultAccount;
			// Still on the placeholder account, or flagged by the shared mapping: mark for review.
			xact.flag = counterAccount === PLACEHOLDER_ACCOUNT || resolvedFlag === '!' ? '!' : '*';

			const appliedRules: number[] = [];
			if (outcome.payeeRule) {
				details.push(['Payee rule', describeRule(outcome.payeeRule, outcome.payee!)]);
				appliedRules.push(outcome.payeeRule.index);
			}
			if (outcome.accountRule) {
				details.push(['Account rule', describeRule(outcome.accountRule, outcome.account!)]);
				if (!appliedRules.includes(outcome.accountRule.index)) {
					appliedRules.push(outcome.accountRule.index);
				}
			}

			// The receiving side (the positive posting) goes first.
			const bank = posting(cashAccount, amount, currency);
			const counter = posting(counterAccount, -amount, currency);
			xact.postings = amount < 0 ? [counter, bank] : [bank, counter];
			return { xact, details, matchText, appliedRules };
		});
	}
};
