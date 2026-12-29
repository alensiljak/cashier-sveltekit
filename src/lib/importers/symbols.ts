/**
 * Maps what a provider reports (a ticker and/or an ISIN) to the commodity symbol used in the book.
 * Shared by the importers; built from the book's `isin` metadata plus the importer config's
 * symbol overrides.
 *
 * Two traps this handles, both seen in real statements:
 * - The same ISIN can be listed under several book symbols for different exchanges
 *   (DGSE.MI / WTED.DE), so the ISIN alone can be ambiguous and a ticker has to pick one.
 * - A provider can report the same ticker ("SDIV") for two different ISINs (a US and an Irish
 *   listing). A ticker match is therefore trusted only if its ISIN also matches.
 */

/** `[ticker, isin]`, or `[ticker, bookSymbol, isin]` when the book symbol differs from the ticker. */
export type SymbolEntry = [string, string] | [string, string, string];

export interface SymbolRow {
	symbol?: string;
	isin?: string;
}

export class SymbolMap {
	/** book symbol -> ISIN */
	private readonly isinOf = new Map<string, string>();
	/** ISIN -> book symbols, in the order registered */
	private readonly symbolsOf = new Map<string, string[]>();
	/** provider ticker -> book symbol */
	private readonly bookSymbolOf = new Map<string, string>();

	constructor(entries: readonly SymbolEntry[]) {
		for (const entry of entries) {
			const [ticker, bookSymbol, isin] =
				entry.length === 2 ? [entry[0], entry[0], entry[1]] : entry;
			this.isinOf.set(bookSymbol, isin);
			const list = this.symbolsOf.get(isin) ?? [];
			// The same pair can come from both the book and the config.
			if (!list.includes(bookSymbol)) list.push(bookSymbol);
			this.symbolsOf.set(isin, list);
			this.bookSymbolOf.set(ticker, bookSymbol);
		}
	}

	/** The book symbol for the row, or undefined when it is not (unambiguously) known. */
	resolve(row: SymbolRow): string | undefined {
		const candidates = this.candidates(row);
		if (candidates.length === 1) return candidates[0];
		const ticker = row.symbol;
		if (ticker) return candidates.find((s) => s.includes(ticker));
		return undefined;
	}

	/**
	 * All book symbols that could match the row: the ticker-verified candidate when
	 * the ticker's ISIN agrees, otherwise every symbol registered for the ISIN
	 * (several for a dual listing). Empty when the security is unknown.
	 */
	candidates(row: SymbolRow): string[] {
		const ticker = row.symbol;
		if (ticker) {
			const candidate = this.bookSymbolOf.get(ticker);
			if (candidate !== undefined && this.isinOf.get(candidate) === row.isin) return [candidate];
		}
		return (row.isin && this.symbolsOf.get(row.isin)) || [];
	}
}

/**
 * Builds a SymbolMap from the book's `[symbol, isin]` pairs plus config overrides,
 * where an override replaces the book's pairs for the same ISIN (config wins).
 * Overrides come as `SymbolEntry` rows and/or an ISIN -> symbol map.
 */
export function buildSymbolMap(
	bookPairs: [string, string][],
	entries: SymbolEntry[] = [],
	isinToSymbol: Record<string, string> = {}
): SymbolMap {
	const isinOf = (e: SymbolEntry) => (e.length === 2 ? e[1] : e[2]);
	const overridden = new Set([...entries.map(isinOf), ...Object.keys(isinToSymbol)]);
	return new SymbolMap([
		...bookPairs
			.filter(([, isin]) => !overridden.has(isin))
			.map(([symbol, isin]): SymbolEntry => [symbol, symbol, isin]),
		...entries,
		...Object.entries(isinToSymbol).map(([isin, symbol]): SymbolEntry => [symbol, symbol, isin])
	]);
}
