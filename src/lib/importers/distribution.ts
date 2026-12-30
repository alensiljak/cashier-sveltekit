/**
 * Shared distribution decisions for the importers. Providers extract their own
 * rows and keep their own extras (IBKR's tax merging, N26's rules engine,
 * provider-specific warning texts); these are the decisions that must not
 * drift apart between providers.
 */
import { Posting, Xact } from '#lib/data/model';
import { Dec } from '#lib/utils/decimal';
import {
	accountSymbol,
	lastLeg,
	resolveAccount,
	type AccountResolution,
	type AccountRole,
	type BookFacts
} from '#lib/accountResolution/resolution';
import type { CommonDefaults } from '#lib/accountResolution/defaults';
import { PLACEHOLDER_ACCOUNT } from '#lib/utils/xactUtils';
import type { SymbolEntry, SymbolMap } from './symbols';
import { fillTemplate } from './templates';

/**
 * Transaction metadata key linking a distribution to its security. Reports read
 * it to link a distribution to the commodity. Every importer that resolves the
 * ISIN stamps it under this key (N26, Scalable, IBKR).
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
	/**
	 * The common account-resolution defaults (the middle resolution layer),
	 * loaded by the caller from settings (see accountResolution/defaults.ts).
	 */
	commonDefaults?: CommonDefaults;
	/**
	 * The provider's built-in default templates (the resolution layer below the
	 * common defaults). Never saved into a config; set by the importer itself.
	 */
	builtInDefaults?: Partial<Record<AccountRole, string>>;
	/** The open account names, for existence checking of resolved accounts. */
	accountNames?: string[];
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
export function resolveHeldSymbol(candidates: string[], env: DistributionEnv): string | undefined {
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
	const named = held.filter((c) => positions.get(c)!.some((a) => lastLeg(a) === accountSymbol(c)));
	const pick = unique(named);
	if (pick) return pick;
	return unique(held);
}

/**
 * The book symbol for a distribution row, or undefined when the security is not
 * (unambiguously) known. The caller decides the fallback and whether to warn:
 * the shared mapping falls back to the ISIN (or first candidate) and warns.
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

/** The payee of a distribution, from the payee template. Default `{symbol} distribution`. */
export function distributionPayee(symbol: string, template = '{symbol} distribution'): string {
	return fillTemplate(template, { symbol });
}

/** What a provider's distribution row carries into the shared mapping. */
export interface DistributionRow {
	/** The security's ISIN, when the provider reports one. */
	isin?: string;
	/** The provider's ticker, when it has one. */
	symbol?: string;
	/** The cash received, net of any withholding tax. */
	amount: number;
	currency: string;
	/** ISO date (YYYY-MM-DD). */
	date: string;
	note?: string;
	/** Withholding tax withheld from the distribution, when the provider reports it. */
	taxAmount?: number;
	/**
	 * The income account role, overriding the interest/distribution routing.
	 * IBKR's withholding-tax rows pass 'withholdingTax' to book on the tax account.
	 */
	incomeRole?: AccountRole;
}

/**
 * The shared distribution config base. Provider configs (`ScalableConfig`,
 * `IbkrConfig`, `N26Config`) extend it. All account templates are optional —
 * when undefined, the common defaults and heuristics of the shared account
 * resolution apply (see accountResolution/resolution.ts).
 */
export interface DistributionConfig {
	/** The broker name, driving `{broker}` in templates and the heuristics. */
	brokerName?: string;
	cashAccount?: string;
	distributionAccount?: string;
	interestAccount?: string;
	withholdingTaxAccount?: string;
	distributionPayee?: string;
	symbols?: SymbolEntry[];
}

/** The shared mapping's result: the transaction plus how the security resolved. */
export interface DistributionResult {
	xact: Xact;
	symbol: string;
	unknown: boolean;
	ambiguous: boolean;
}

/**
 * The broker's root account. Derived from the broker name first
 * (`Assets:Investments:{brokerName}`); without one, from the cash account
 * template by dropping its last leg (`Assets:Investments:Scalable:Cash:{currency}` ->
 * `Assets:Investments:Scalable`; a `Cash` leg left over from a `Cash:{currency}`
 * template is dropped as well, and the legacy `Cash-{currency}` form needs no
 * extra drop). The fallback root needs at least three legs, so a
 * bank account like `Assets:Bank-Accounts:N26` drops to a two-leg root and yields
 * none — the holdings heuristic then falls back to its lower tiers (see
 * `resolveHeldSymbol`). A root still containing an unfilled placeholder yields
 * none as well. Moved from `scalable/records.ts`, where it filled the config
 * defaults first.
 */
export function brokerAccountRoot(
	brokerName: string | undefined,
	cashAccountTemplate?: string
): string | undefined {
	const name = brokerName?.trim();
	if (name) return `Assets:Investments:${name}`;
	const cash = cashAccountTemplate?.trim();
	if (!cash) return undefined;
	const i = cash.lastIndexOf(':');
	if (i <= 0) return undefined;
	let root = cash.substring(0, i);
	// A `Cash:{currency}` template carries the currency one leg deeper than the
	// legacy `Cash-{currency}` form: drop the leftover `Cash` leg too, so the
	// root is the broker's account, not the cash parent's.
	if (lastLeg(root) === 'Cash') {
		const j = root.lastIndexOf(':');
		if (j <= 0) return undefined;
		root = root.substring(0, j);
	}
	if (root.includes('{')) return undefined;
	return (root.match(/:/g) ?? []).length >= 2 ? root : undefined;
}

/** The config's account templates as role -> template for the shared resolution. */
function providerOverrides(config: DistributionConfig): Partial<Record<AccountRole, string>> {
	return {
		cash: config.cashAccount,
		distribution: config.distributionAccount,
		interest: config.interestAccount,
		withholdingTax: config.withholdingTaxAccount
	};
}

/**
 * The resolution layers a path outside `resolveDistribution` consults for the
 * cash account: the common defaults, the provider's built-in defaults, and the
 * book facts the heuristic layer draws on. Everything optional — a missing
 * layer simply falls through to the next one.
 */
export interface ResolutionLayers {
	commonDefaults?: CommonDefaults;
	builtInDefaults?: Partial<Record<AccountRole, string>>;
	accountNames?: string[];
	accountRoot?: string;
}

/**
 * The cash account for a currency, resolved through the same shared layers as
 * `resolveDistribution` (provider override > common default > built-in default
 * > heuristic), with `{broker}` and `{currency}` filled. Every path that books
 * or looks up the cash leg outside the resolver — IBKR deposits, fees,
 * interest, trades, balance assertions, `account()` and duplicate matching,
 * Scalable's fallback matching — must use this helper, so all of them agree
 * with the resolver (a common cash default redirects booking and lookup
 * together, and balance assertions keep passing). A template whose
 * placeholders cannot be filled falls through to the next layer, so a
 * placeholder is never left literal. Returns undefined when no layer produces
 * an account.
 */
export function resolveCashAccount(
	config: DistributionConfig,
	layers: ResolutionLayers,
	currency: string
): string | undefined {
	return resolveAccount({
		brokerName: config.brokerName ?? '',
		role: 'cash',
		currency,
		providerOverrides: { cash: config.cashAccount },
		commonDefaults: layers.commonDefaults,
		builtInDefaults: layers.builtInDefaults,
		book: { accountNames: layers.accountNames, brokerRoot: layers.accountRoot }
	})?.account;
}

/**
 * The cash account template selected through the shared template layers
 * (provider override > common default > built-in default), with `{broker}`
 * filled when the broker name is set. A template still containing `{broker}`
 * is skipped — the layer falls through, as in the resolver, so the placeholder
 * is never left literal. `{currency}`/`{symbol}` may remain: the broker-root
 * derivation drops the leg carrying them (and the `Cash` leg of a
 * `Cash:{currency}` template). Used wherever the broker root is derived outside
 * the resolver, so the config form and the importers derive it consistently.
 */
export function layeredCashTemplate(
	config: DistributionConfig,
	layers: ResolutionLayers
): string | undefined {
	for (const template of [
		config.cashAccount,
		layers.commonDefaults?.cash,
		layers.builtInDefaults?.cash
	]) {
		if (!template) continue;
		if (template.includes('{broker}')) {
			const broker = config.brokerName?.trim();
			if (!broker) continue;
			return template.replaceAll('{broker}', broker);
		}
		return template;
	}
	return undefined;
}

/** A role as it reads in a warning message. */
const ROLE_LABEL: Record<AccountRole, string> = {
	cash: 'cash',
	security: 'security',
	fees: 'fee',
	distribution: 'distribution income',
	interest: 'interest income',
	withholdingTax: 'withholding tax',
	capitalGains: 'capital gains',
	brokerInterest: 'broker interest',
	transfer: 'transfer'
};

/** Resolves one account role for the distribution, delegating to the shared module. */
function resolveRole(
	role: AccountRole,
	symbol: string,
	row: DistributionRow,
	config: DistributionConfig,
	env: DistributionEnv
): AccountResolution | undefined {
	const book: BookFacts = {
		accountNames: env.accountNames,
		openPositions: env.openPositions,
		brokerRoot: env.accountRoot
	};
	return resolveAccount({
		brokerName: config.brokerName ?? '',
		role,
		currency: row.currency,
		symbol,
		providerOverrides: providerOverrides(config),
		commonDefaults: env.commonDefaults,
		builtInDefaults: env.builtInDefaults,
		book
	});
}

/**
 * The income account role: the interest account when the security is tagged
 * `distribution: interest` and one resolves, otherwise the distribution account.
 */
function resolveIncomeRole(
	symbol: string,
	row: DistributionRow,
	config: DistributionConfig,
	env: DistributionEnv,
	warnings: string[]
): AccountResolution | undefined {
	// An explicit role (IBKR's withholding-tax rows) wins over the routing.
	if (row.incomeRole) return resolveRole(row.incomeRole, symbol, row, config, env);
	if (isInterestDistribution(symbol, env)) {
		const interest = resolveRole('interest', symbol, row, config, env);
		if (interest) return interest;
		const message = `${symbol} is tagged distribution: interest, but no interest account resolves; booked on the distribution account.`;
		if (!warnings.includes(message)) warnings.push(message);
	}
	return resolveRole('distribution', symbol, row, config, env);
}

/**
 * The shared distribution mapping: symbol resolution (with the holdings heuristic
 * for dual-listed ISINs), unknown/ambiguous distinction with warnings, flag setting,
 * payee, account derivation delegating to the shared account resolution, and the
 * `isin` metadata. Providers keep what is theirs (row parsing, tax merging, id
 * stamping, rules) and assemble their own extras around the returned transaction.
 *
 * An unresolvable cash or income account leaves the posting on the placeholder
 * account, flagged `!` with a warning. Any non-zero reported withholding tax —
 * including a negative one (a refund) — is booked as a third posting when a
 * withholding tax account resolves, the income leg then carrying the gross
 * (net + tax, in exact decimal arithmetic); otherwise it is warned about and the
 * transaction is flagged `!`, never silently dropped.
 */
export function resolveDistribution(
	row: DistributionRow,
	config: DistributionConfig,
	env: DistributionEnv,
	warnings: string[]
): DistributionResult {
	const resolved = resolveBookSymbol({ isin: row.isin, symbol: row.symbol }, env);
	const candidates = env.symbols.candidates({ isin: row.isin, symbol: row.symbol });
	const unknown = resolved === undefined && candidates.length === 0;
	const ambiguous = resolved === undefined && candidates.length > 1;
	// Unknown securities fall back to the ISIN (the spec's unified rule); a row
	// without an ISIN falls back to its ticker, then to 'UNKNOWN'.
	const symbol = resolved ?? (ambiguous ? candidates[0] : (row.isin ?? row.symbol ?? 'UNKNOWN'));

	if (unknown) {
		warnings.push(
			`Unknown security ${row.isin ? `ISIN ${row.isin}` : `symbol ${row.symbol ?? '?'}`} on ${row.date}: add the ISIN to the commodity in the book, or to the importer's symbols.`
		);
	} else if (ambiguous) {
		warnings.push(
			`ISIN ${row.isin} is listed under several symbols (${candidates.join(', ')}) on ${row.date}; booked as ${symbol}. Record the holding under the right symbol, or add a symbols override to choose another.`
		);
	}

	const cash = resolveRole('cash', symbol, row, config, env);
	if (!cash) {
		warnings.push(
			`No cash account resolves for ${config.brokerName || 'this broker'} on ${row.date}; the posting is left on the placeholder account.`
		);
	}
	const income = resolveIncomeRole(symbol, row, config, env, warnings);
	if (!income) {
		const role = row.incomeRole ?? 'distribution';
		warnings.push(
			`No ${ROLE_LABEL[role]} account resolves for ${symbol} on ${row.date}; the posting is left on the placeholder account.`
		);
	}

	// Any non-zero tax — including a negative one (a refund) — is booked or warned
	// about, never silently ignored.
	const taxAmount = row.taxAmount;
	const hasTax = taxAmount != null && !Dec.of(taxAmount).isZero();
	let tax: AccountResolution | undefined;
	if (hasTax) {
		tax = resolveRole('withholdingTax', symbol, row, config, env);
		if (!tax) {
			warnings.push(
				`Tax details are present on the ${row.date} distribution of ${symbol} but no withholding tax account resolves; the tax is not booked.`
			);
		}
	}

	const xact = new Xact();
	xact.date = row.date;
	xact.payee = distributionPayee(symbol, config.distributionPayee);
	xact.note = row.note ?? '';
	xact.flag = unknown || ambiguous || !cash || !income || (hasTax && !tax) ? '!' : '*';
	if (row.isin) xact.meta[META_ISIN] = row.isin;

	const cashPosting = new Posting();
	cashPosting.account = cash?.account ?? PLACEHOLDER_ACCOUNT;
	cashPosting.amount = row.amount;
	cashPosting.currency = row.currency;

	const incomePosting = new Posting();
	incomePosting.account = income?.account ?? PLACEHOLDER_ACCOUNT;
	// When the tax is booked, the income leg carries the gross (net + tax), summed
	// in exact decimal arithmetic so no floating-point noise creeps in.
	incomePosting.amount = tax
		? Dec.of(row.amount).add(Dec.of(taxAmount!)).neg().toNumber()
		: -row.amount;
	incomePosting.currency = row.currency;

	// The receiving side (the positive posting) goes first.
	xact.postings = [cashPosting, incomePosting];

	if (tax) {
		const taxPosting = new Posting();
		taxPosting.account = tax.account;
		taxPosting.amount = taxAmount!;
		taxPosting.currency = row.currency;
		xact.postings.push(taxPosting);
	}

	return { xact, symbol, unknown, ambiguous };
}
