/**
 * The book's money, by declaration.
 *
 * Beancount has no "this commodity is money" flag, so the app asks the book: a
 * `commodity` directive carrying `fiat: TRUE` is money, and every other
 * commodity is a quantity — a share, a fund unit, a coin. Codes listed in
 * `option "operating_currency"` count as money too: they are already the book's
 * declared money, and asking for a second annotation for them only produces the
 * bug where the primary currency is the one you forgot.
 *
 * The declared flags are the single source of truth: this module is the only
 * place that answers "is this money?", so display precision (Account Tree), the
 * report filters that skip held quantities, and the FX/security split in the
 * price downloader all agree.
 *
 * Books that carry no `fiat` flag at all predate the convention and get a
 * fallback instead: the commodities that are *not* held at cost, which is how
 * the app used to separate money from securities. That fallback lives here and
 * nowhere else, so it is one deletion once every book is annotated.
 *
 * See doc/commodity-fiat.md for the convention and its parse pitfalls.
 */

import fullLedgerService from '#lib/services/ledgerWorkerClient';
import { detectCurrencies } from '#lib/taxReport/currencies';

export interface FiatCurrencies {
	/** The book's money: commodities marked `fiat: TRUE`, plus its operating currencies. */
	currencies: ReadonlySet<string>;
	/**
	 * False when no commodity carries a `fiat` flag, so `currencies` came from the
	 * legacy fallback. Only the price downloader needs to know, because it plans
	 * from *declared* commodities — including ones that were never traded, which
	 * the cost-basis fallback cannot see.
	 */
	declared: boolean;
}

/** Fraction digits for money; a held quantity keeps its full precision. */
const MONEY_DECIMALS = 2;
const QUANTITY_DECIMALS = 4;

/**
 * Read the flag leniently. `fiat: TRUE` parses as a boolean, while a quoted
 * `fiat: "true"` parses as that string — treat the likely intent as a yes
 * rather than silently ignoring it.
 */
export function isFiatFlag(value: unknown): boolean {
	return value === true || value === 'true' || value === 'TRUE';
}

/** Whether the directive carries a `fiat` key at all, whatever its value. */
function hasFiatKey(meta: Record<string, unknown> | undefined): boolean {
	return meta != null && 'fiat' in meta;
}

/**
 * Classify declared commodities. Pure, so the rule is testable without a ledger.
 */
export function fiatFromCommodities(
	commodities: { currency: string; meta?: Record<string, unknown> }[],
	operatingCurrencies: string[] = []
): FiatCurrencies {
	const currencies = new Set<string>(operatingCurrencies);
	let declared = false;
	for (const commodity of commodities) {
		if (!commodity.currency || !hasFiatKey(commodity.meta)) continue;
		declared = true;
		if (isFiatFlag(commodity.meta?.fiat)) currencies.add(commodity.currency);
	}
	return { currencies, declared };
}

/** Whether `currency` is money (2 decimals, never skipped as a held quantity). */
export function isMoney(fiat: FiatCurrencies, currency: string): boolean {
	return fiat.currencies.has(currency);
}

/** Fraction digits to display for `currency`. */
export function decimalsForCurrency(fiat: FiatCurrencies, currency: string): number {
	return isMoney(fiat, currency) ? MONEY_DECIMALS : QUANTITY_DECIMALS;
}

/**
 * Fallback for a book without `fiat` flags: currencies are the commodities that
 * are not held at cost (see {@link detectCurrencies}), plus the operating ones.
 */
async function legacyCurrencies(operatingCurrencies: string[]): Promise<Set<string>> {
	const result = await fullLedgerService.query(
		'SELECT currency, cost_currency GROUP BY currency, cost_currency'
	);
	if (result?.errors?.length) return new Set(operatingCurrencies);
	const columns = result?.columns ?? [];
	const currencyIdx = columns.indexOf('currency');
	const costIdx = columns.indexOf('cost_currency');
	if (currencyIdx === -1) return new Set(operatingCurrencies);
	const usages = ((result?.rows ?? []) as unknown[][]).map((row) => ({
		currency: String(row[currencyIdx] ?? ''),
		costCurrency: costIdx === -1 ? null : ((row[costIdx] as string | null) ?? null)
	}));
	return new Set(detectCurrencies(usages, operatingCurrencies));
}

/**
 * Read the book's money. Call after `fullLedgerService.ensureLoaded()`.
 */
export async function loadFiatCurrencies(): Promise<FiatCurrencies> {
	const [commodities, operatingCurrencies] = await Promise.all([
		fullLedgerService.getCommodityDirectives(),
		fullLedgerService.getOperatingCurrencies()
	]);

	const flagged = fiatFromCommodities(commodities, operatingCurrencies);
	if (flagged.declared) return flagged;

	return { currencies: await legacyCurrencies(operatingCurrencies ?? []), declared: false };
}
