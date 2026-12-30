import type { Xact } from '#lib/data/model';
import type { CommonDefaults } from '#lib/accountResolution/defaults';

/**
 * A bank-statement importer: turns the text of an exported file into
 * transactions. Pure and synchronous, so it can run on the main thread or in a worker.
 *
 * Config must be JSON-serializable (regexes are stored as strings) so it can be
 * kept in Settings or as JSON in OPFS.
 */
export interface Importer<TConfig = unknown> {
	/** Stable key, used to look up saved config. */
	readonly id: string;
	/** Display name. */
	readonly name: string;
	/**
	 * 'file' (default) importers read an exported statement file; 'api' importers
	 * fetch from a live endpoint instead. For 'api' importers the Importers page
	 * offers the data view (`viewRoute`) instead of a file picker, and
	 * `identify`/`extract` are never called (they return nothing).
	 */
	readonly source?: 'file' | 'api';
	/** Route of the data/reports view, for `source: 'api'`. */
	readonly viewRoute?: string;
	/** Whether the config holds a `rules` list (see rules.ts), so the review screen can offer rule editing. */
	readonly usesRules?: boolean;
	/** Template shown when the importer is configured for the first time. */
	readonly defaultConfig: TConfig;
	/**
	 * The account the imported file belongs to; used to find already-recorded transactions.
	 * `ctx` carries the book facts (e.g. the common defaults) so the account resolves
	 * through the same layers as the import itself.
	 */
	account(config: TConfig, ctx?: ImportContext): string;
	/** Whether this importer can handle the file, judged by its content (file names are arbitrary). */
	identify(text: string): boolean;
	/** Parse the file into transactions. Unknown counter-accounts are left on the placeholder account. */
	extract(text: string, config: TConfig, ctx?: ImportContext): ImportedXact[];
	/**
	 * Own duplicate strategy, for files that touch many accounts. Without it the default
	 * (one bank account, +-3 days, see dedup.ts) applies.
	 */
	readonly dedup?: ImporterDedup<TConfig>;
}

export interface ImporterDedup<TConfig = unknown> {
	/**
	 * Whether a recorded transaction (with all its postings) can be a duplicate, e.g. it
	 * touches the broker's accounts. `ctx` carries the book facts (e.g. the common
	 * defaults) so relevance matches the accounts the import books on.
	 */
	isRelevant(config: TConfig, xact: Xact, ctx?: ImportContext): boolean;
	match(
		candidates: Xact[],
		existing: Xact[]
	): { results: DedupResult[]; unmatchedExisting: Xact[] };
}

/**
 * A transaction exactly as it will be saved, plus what the review screen shows
 * about where it came from. `details` is never written to the transaction.
 */
export interface ImportedXact {
	xact: Xact;
	/** Label/value pairs for the Details pane: original names, value date, applied rules, etc. */
	details: [string, string][];
	/** Source strings that rules are matched against (e.g. payee, payment reference). */
	matchText: string[];
	/** Positions in the rule list of the rules that changed this row, for editing them from the review. */
	appliedRules?: number[];
}

/** Facts about the books, and switches, that importers may use; supplied by the caller so importers stay pure. */
export interface ImportContext {
	/** ISIN -> commodity symbol, from the book's commodity directives. */
	isinToSymbol?: Record<string, string>;
	/**
	 * Every (commodity symbol, ISIN) pair of the book. Unlike `isinToSymbol` it keeps dual listings:
	 * one ISIN traded under several symbols (e.g. DGSE.MI and WTED.DE).
	 */
	symbolIsins?: [symbol: string, isin: string][];
	/**
	 * Commodity symbol -> its `distribution` metadata (e.g. `interest`), which routes the income
	 * of its distributions to a different account.
	 */
	distributionKinds?: Record<string, string>;
	/**
	 * Commodity symbol -> accounts with an open position in it. Enables the holdings
	 * heuristic that resolves a dual-listed ISIN to the listing actually held.
	 */
	openPositions?: Map<string, string[]>;
	/**
	 * The common account-resolution defaults (see accountResolution/defaults.ts), so
	 * import-time resolution uses the same layers as the config screens.
	 */
	commonDefaults?: CommonDefaults;
	/** The open account names, for existence checking of resolved accounts. */
	accountNames?: string[];
	/**
	 * Out-parameter: the importer appends a message for every record it skipped or could not
	 * fully handle, so the review screen can tell the user. Skipped records are not created.
	 */
	warnings?: string[];
	/** Set to false to see the raw records: payee and account rules are skipped. Default true. */
	applyRules?: boolean;
}

/** A candidate transaction and, if one was found, the existing transaction it duplicates. */
export interface DedupResult {
	xact: Xact;
	duplicateOf?: Xact;
}
