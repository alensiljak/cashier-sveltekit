/**
 * Account template filling, shared by the importers. Templates may contain
 * `{broker}` (the configured broker name), `{currency}` and `{symbol}` (the book
 * symbol, with `.` and `_` written as `-` via `accountSymbol`, re-exported here
 * from the shared account-resolution module).
 */
import { accountSymbol } from '#lib/accountResolution/resolution';

export { accountSymbol };

/** Fills `{broker}`, `{currency}` and `{symbol}` in an account template. */
export function fillTemplate(
	template: string,
	values: { broker?: string; currency?: string; symbol?: string }
) {
	let result = template;
	if (values.broker !== undefined) result = result.replaceAll('{broker}', values.broker);
	if (values.currency !== undefined) result = result.replaceAll('{currency}', values.currency);
	if (values.symbol !== undefined) result = result.replaceAll('{symbol}', values.symbol);
	return result;
}

/**
 * Fills a template outside the shared resolver, falling back to `fallback`
 * when `{broker}` cannot be filled (no broker name configured). The shared
 * resolver falls through to the next layer in that case; explicit
 * provider-specific fields (e.g. IBKR's fees account) have no layers, so their
 * shipped default is the fallback — a placeholder is never left literal.
 */
export function fillTemplateOr(
	template: string,
	values: { broker?: string; currency?: string; symbol?: string },
	fallback: string
): string {
	const filled = fillTemplate(template, values);
	return filled.includes('{broker}') ? fillTemplate(fallback, values) : filled;
}
