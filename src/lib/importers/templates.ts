/**
 * Account template filling, shared by the importers. Templates may contain
 * `{currency}` and `{symbol}` (the book symbol, with `.` and `_` written as `-`
 * via `accountSymbol`).
 */

/** Fills `{currency}` and `{symbol}` in an account template. */
export function fillTemplate(template: string, values: { currency?: string; symbol?: string }) {
	let result = template;
	if (values.currency !== undefined) result = result.replaceAll('{currency}', values.currency);
	if (values.symbol !== undefined) result = result.replaceAll('{symbol}', values.symbol);
	return result;
}

/** A symbol as it appears in an account name: `.` and `_` become `-`, spaces are dropped. */
export function accountSymbol(symbol: string): string {
	return symbol.replace(/ /g, '').replace(/[._]/g, '-');
}
