/*
    Shape of a transaction, used to pick the simplest row template that can show it.
*/
import type { Posting, Xact } from '#lib/data/model';

/** `full` means no compact template applies and every posting must be shown. */
export type XactShape = 'from-to' | 'split' | 'split-mirror' | 'full';

const ACCOUNT_TYPES = ['Assets', 'Liabilities', 'Equity', 'Income', 'Expenses'];

/**
 * Whether a posting carries any cost or price annotation (amount, currency, or date).
 * Exported for the journal row component's cleanliness check.
 */
export function hasAnnotation(posting: Posting): boolean {
	return (
		posting.costAmount != null ||
		posting.priceAmount != null ||
		Boolean(posting.costCurrency || posting.costDate || posting.priceCurrency)
	);
}

/**
 * Classify a transaction by the signs of its posting amounts alone: negative postings are
 * sources, positive ones are destinations. Cost/price annotations and multiple currencies
 * do not affect the shape — compact templates render them inline. Anything unclear is `full`.
 */
export function classifyXact(xact: Xact): XactShape {
	const postings = xact.postings ?? [];
	if (xact.balanceAssertion || postings.length === 0) return 'full';
	// Missing amounts and amounts without a currency are not displayable compactly.
	if (postings.some((p) => p.amount == null || !p.currency)) return 'full';

	const sources = postings.filter((p) => p.amount! < 0).length;
	const destinations = postings.filter((p) => p.amount! > 0).length;
	// Zero and NaN amounts have no direction.
	if (sources + destinations !== postings.length) return 'full';

	if (sources === 1 && destinations === 1) return 'from-to';
	if (sources === 1 && destinations > 1) return 'split';
	if (sources > 1 && destinations === 1) return 'split-mirror';
	return 'full';
}

/** `Expenses:Groceries:Milk` → `Groceries:Milk`. Names without a type prefix are unchanged. */
export function shortenAccountName(account: string): string {
	const [first, ...rest] = account.split(':');
	return ACCOUNT_TYPES.includes(first) && rest.length > 0 ? rest.join(':') : account;
}
