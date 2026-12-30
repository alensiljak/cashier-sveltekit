/**
 * Shared account resolution for investment features (distribution importers now,
 * trade entry next): given a broker and an account role, resolve the account
 * through four layers, most specific wins — provider-specific overrides, then
 * common config defaults, then built-in provider defaults, then book heuristics.
 *
 * Pure module (no services, no stores): callers supply the book facts, so every
 * decision is unit-testable without a ledger. The settings-backed common
 * defaults live in ./defaults.ts.
 *
 * A resolution carries its provenance (which layer produced it) and whether the
 * account is open in the book, so config screens can show guessed vs explicit
 * values and flag red any resolved account that does not exist.
 */

/** The account roles investment features resolve. Roles take a currency, a symbol, or neither. */
export type AccountRole =
	| 'cash'
	| 'security'
	| 'fees'
	| 'distribution'
	| 'interest'
	| 'withholdingTax'
	| 'capitalGains'
	| 'brokerInterest'
	| 'transfer';

/** Which layer produced a resolved account. */
export type ResolutionSource =
	| 'provider-override'
	| 'common-default'
	| 'built-in-default'
	| 'heuristic';

/** A resolved account, with its provenance and existence in the book. */
export interface AccountResolution {
	account: string;
	source: ResolutionSource;
	/** Whether the account is open in the book; undefined when no account names were supplied. */
	exists?: boolean;
}

/** The book facts heuristics and existence checking draw on; all optional. */
export interface BookFacts {
	/** Every open account name (existence checking and name heuristics). */
	accountNames?: string[];
	/** Commodity symbol -> accounts with an open position in it. */
	openPositions?: Map<string, string[]>;
	/** The broker's root account; scopes the heuristics to this broker's accounts. */
	brokerRoot?: string;
	/** Account -> usage count on fee postings of past transactions with this broker. */
	pastFeeAccounts?: Map<string, number>;
}

/** What resolving one account role for one broker needs. */
export interface ResolveAccountInput {
	brokerName: string;
	role: AccountRole;
	currency?: string;
	/** The book symbol, e.g. VGEB.DE. */
	symbol?: string;
	/** Provider-specific override templates, keyed by role. Highest precedence. */
	providerOverrides?: Partial<Record<AccountRole, string>>;
	/** Common default templates, keyed by role (see ./defaults.ts). */
	commonDefaults?: Partial<Record<AccountRole, string>>;
	/**
	 * Built-in provider default templates, keyed by role: the templates an importer
	 * ships. Below the common defaults, never written into a saved config.
	 */
	builtInDefaults?: Partial<Record<AccountRole, string>>;
	book?: BookFacts;
}

/** A symbol as it appears in an account name: `.` and `_` become `-`, spaces are dropped. */
export function accountSymbol(symbol: string): string {
	return symbol.replace(/ /g, '').replace(/[._]/g, '-');
}

/** The last leg of an account name. */
export function lastLeg(account: string): string {
	return account.slice(account.lastIndexOf(':') + 1);
}

/** Whether `account` is the root itself or under it (leg-scoped, not string-prefix). */
function underRoot(account: string, root: string | undefined): boolean {
	return root !== undefined && (account === root || account.startsWith(`${root}:`));
}

/** The single item, or undefined when zero or several. */
function unique(items: string[]): string | undefined {
	return items.length === 1 ? items[0] : undefined;
}

/**
 * Fills `{broker}`, `{currency}` and `{symbol}` in a role template. Returns undefined
 * when the template needs a value that was not supplied, so the layer falls through
 * to the next one instead of producing a literal placeholder.
 */
export function fillRoleTemplate(
	template: string,
	values: { broker: string; currency?: string; symbol?: string }
): string | undefined {
	let result = template;
	if (result.includes('{broker}')) {
		if (!values.broker) return undefined;
		result = result.replaceAll('{broker}', values.broker);
	}
	if (result.includes('{currency}')) {
		if (values.currency === undefined) return undefined;
		result = result.replaceAll('{currency}', values.currency);
	}
	if (result.includes('{symbol}')) {
		if (values.symbol === undefined) return undefined;
		result = result.replaceAll('{symbol}', accountSymbol(values.symbol));
	}
	return result;
}

/**
 * The fee account inferred from past transactions with this broker: the most-used
 * account, when the top count is unique. Undefined on a tie or no history.
 */
export function inferFeeAccount(
	pastFeeAccounts: Map<string, number> | undefined
): string | undefined {
	if (!pastFeeAccounts || pastFeeAccounts.size === 0) return undefined;
	let best: string | undefined;
	let bestCount = 0;
	let tied = false;
	for (const [account, count] of pastFeeAccounts) {
		if (count > bestCount) {
			best = account;
			bestCount = count;
			tied = false;
		} else if (count === bestCount) {
			tied = true;
		}
	}
	return tied ? undefined : best;
}

/**
 * Security account heuristic, strongest tier first, each deciding only when exactly
 * one candidate remains: held under the broker root, an account named after the
 * symbol, held anywhere.
 */
function heuristicSecurity(input: ResolveAccountInput): string | undefined {
	const { symbol, book } = input;
	if (!symbol || !book) return undefined;
	const held = book.openPositions?.get(symbol) ?? [];
	if (book.brokerRoot) {
		const pick = unique(held.filter((a) => underRoot(a, book.brokerRoot)));
		if (pick) return pick;
	}
	if (book.accountNames) {
		const leg = accountSymbol(symbol);
		const pick = unique(book.accountNames.filter((a) => lastLeg(a) === leg));
		if (pick) return pick;
	}
	return unique(held);
}

/**
 * Cash account heuristic: the broker's `Cash:{currency}` sub-account under its
 * root (`...:Cash:EUR`), then — as a lower tier, so existing books keep
 * resolving until their accounts are renamed — the legacy single-leg form
 * `Cash-{currency}` (`...:Cash-EUR`).
 */
function heuristicCash(input: ResolveAccountInput): string | undefined {
	const { currency, book } = input;
	if (!currency || !book?.accountNames || !book.brokerRoot) return undefined;
	const under = book.accountNames.filter((a) => underRoot(a, book.brokerRoot));
	const current = unique(under.filter((a) => a.endsWith(`:Cash:${currency}`)));
	if (current) return current;
	return unique(under.filter((a) => lastLeg(a) === `Cash-${currency}`));
}

/**
 * Fee account heuristic: inferred from past transactions with this broker, then a
 * `Fees` account under the broker root, then an Expenses account naming the broker.
 */
function heuristicFees(input: ResolveAccountInput): string | undefined {
	const { brokerName, book } = input;
	if (!book) return undefined;
	const inferred = inferFeeAccount(book.pastFeeAccounts);
	if (inferred) return inferred;
	if (!book.accountNames) return undefined;
	if (book.brokerRoot) {
		const pick = unique(
			book.accountNames.filter((a) => underRoot(a, book.brokerRoot) && lastLeg(a) === 'Fees')
		);
		if (pick) return pick;
	}
	// An Expenses account naming the broker — whole legs only, so "IB" does not
	// match "Expenses:Library", and an empty broker name matches nothing.
	const needle = brokerName.trim().toLowerCase();
	if (!needle) return undefined;
	return unique(
		book.accountNames.filter(
			(a) => a.startsWith('Expenses:') && a.split(':').some((leg) => leg.toLowerCase() === needle)
		)
	);
}

/** Roles without a book heuristic resolve through the template layers only. */
const noHeuristic = (): undefined => undefined;

const HEURISTICS: Record<AccountRole, (input: ResolveAccountInput) => string | undefined> = {
	cash: heuristicCash,
	security: heuristicSecurity,
	fees: heuristicFees,
	distribution: noHeuristic,
	interest: noHeuristic,
	withholdingTax: noHeuristic,
	capitalGains: noHeuristic,
	brokerInterest: noHeuristic,
	transfer: noHeuristic
};

/**
 * Resolves one account role for a broker. Layers, most specific wins:
 * 1. provider-specific override template,
 * 2. common default template,
 * 3. built-in provider default template,
 * 4. book heuristic.
 * Returns undefined when no layer produces a value. A template whose placeholders
 * cannot be filled (e.g. `{currency}` without a currency) falls through to the
 * next layer.
 */
export function resolveAccount(input: ResolveAccountInput): AccountResolution | undefined {
	const { role, brokerName, currency, symbol, book } = input;
	const values = { broker: brokerName, currency, symbol };
	const openAccounts = book?.accountNames ? new Set(book.accountNames) : undefined;
	const finish = (account: string, source: ResolutionSource): AccountResolution => ({
		account,
		source,
		exists: openAccounts ? openAccounts.has(account) : undefined
	});

	const override = input.providerOverrides?.[role];
	if (override) {
		const account = fillRoleTemplate(override, values);
		if (account) return finish(account, 'provider-override');
	}
	const fallback = input.commonDefaults?.[role];
	if (fallback) {
		const account = fillRoleTemplate(fallback, values);
		if (account) return finish(account, 'common-default');
	}
	const builtIn = input.builtInDefaults?.[role];
	if (builtIn) {
		const account = fillRoleTemplate(builtIn, values);
		if (account) return finish(account, 'built-in-default');
	}
	const heuristic = HEURISTICS[role](input);
	if (heuristic) return finish(heuristic, 'heuristic');
	return undefined;
}

/**
 * The broker names offered for picking: the leg after `Assets:Investment:` of every
 * account under it, deduplicated and sorted. Empty when the book has no such
 * accounts — the caller then offers a free-text input.
 */
export function extractBrokerNames(
	accountNames: string[],
	parent = 'Assets:Investment'
): string[] {
	const prefix = `${parent}:`;
	const names = new Set<string>();
	for (const name of accountNames) {
		if (!name.startsWith(prefix)) continue;
		const leg = name.slice(prefix.length).split(':')[0];
		if (leg) names.add(leg);
	}
	return [...names].sort();
}

/** Importer id -> the substring its broker name likely contains. */
const IMPORTER_BROKER_HINTS: Record<string, string> = {
	ibkr: 'ib',
	scalable: 'scalable',
	n26: 'n26'
};

/** Lowercase with special characters removed — 'N-26', 'N 26' and 'n26' compare equal. */
function normalizeName(s: string): string {
	return s.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** The likeliest broker name for an importer, when one of the candidates matches. */
export function suggestBrokerName(importerId: string, candidates: string[]): string | undefined {
	const hint = normalizeName(IMPORTER_BROKER_HINTS[importerId] ?? importerId);
	if (!hint) return undefined;
	// Exact normalized match first ('n26' ↔ 'N-26'), then the looser substring match.
	return (
		candidates.find((c) => normalizeName(c) === hint) ??
		candidates.find((c) => normalizeName(c).includes(hint))
	);
}
