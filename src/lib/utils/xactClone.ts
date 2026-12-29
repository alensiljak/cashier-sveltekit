/**
 * Clone mapping for quick-entry's "start from a past transaction" flow.
 *
 * Pure functions, unit-tested without components: the page fetches the full
 * postings of the chosen transaction via BQL (see cloneFetchQuery) and hands
 * the result here, which maps rows to Postings with their price/cost
 * annotations, decides the fallback, and builds the clone draft.
 *
 * Known BQL limitations (verified by spike, see the change's design.md):
 * - a `@@` total price reads back as the per-unit equivalent with no total
 *   flag, so it clones as a plain `@` price;
 * - `cost_date` is back-filled by booking even when never written, so cost
 *   dates are deliberately NOT cloned;
 * - a source leg whose amount was elided and absorbs several currencies
 *   interpolates into one row per currency, all sharing its `lineno` — those
 *   rows collapse back into a single blank-amount posting (see mapCloneRows).
 */
import { Posting, Xact } from '#lib/data/model';

/** BQL fetch returning every posting of one transaction, in source order. */
export function cloneFetchQuery(id: number): string {
	return (
		'SELECT account, number, currency, price, cost_number, cost_currency, cost_date, lineno' +
		` WHERE id = ${id} ORDER BY lineno`
	);
}

export interface CloneFetchResult {
	columns: string[];
	rows: unknown[][];
	errors?: unknown[];
}

function toNumber(value: unknown): number | undefined {
	if (value == null || value === '') return undefined;
	const n = typeof value === 'number' ? value : parseFloat(String(value));
	return Number.isNaN(n) ? undefined : n;
}

/** True when the posting carries a `@` price or `{}` cost annotation. */
export function isAnnotated(p: Posting): boolean {
	return p.priceAmount != null || p.costAmount != null;
}

/**
 * True when any error is a genuine query failure. Ledger-wide validation
 * errors (e.g. an unrelated account never opened) carry a source file and
 * ride along in every query result — they must not count as a failed fetch.
 * Same convention as loadAccount in accountsService.
 */
function hasFatalErrors(errors: unknown[] | undefined): boolean {
	return (errors ?? []).some((e) => !(e as { file?: unknown } | null)?.file);
}

/**
 * Maps the rows of cloneFetchQuery to Postings, preserving row order (the
 * query orders by lineno) and carrying each posting's own currency plus its
 * `@` price / `{}` cost annotation. Cost dates are dropped (see module doc).
 *
 * Rows sharing a `lineno` come from one source line — an elided leg that the
 * engine interpolated per currency. Each such group collapses back into a
 * single blank-amount posting: the interpolated amounts are engine-computed,
 * not user-written, and one bare posting re-interpolates to the same
 * per-currency rows on the next parse (verified against the engine).
 */
export function mapCloneRows(columns: string[], rows: unknown[][]): Posting[] {
	const accountIdx = columns.indexOf('account');
	const numberIdx = columns.indexOf('number');
	const currencyIdx = columns.indexOf('currency');
	const priceIdx = columns.indexOf('price');
	const costNumberIdx = columns.indexOf('cost_number');
	const costCurrencyIdx = columns.indexOf('cost_currency');
	const linenoIdx = columns.indexOf('lineno');

	const linenoCounts = new Map<unknown, number>();
	if (linenoIdx !== -1) {
		for (const row of rows) {
			const lineno = row[linenoIdx];
			linenoCounts.set(lineno, (linenoCounts.get(lineno) ?? 0) + 1);
		}
	}

	const postings: Posting[] = [];
	let prevLineno: unknown;
	let prevWasSplit = false;
	for (const row of rows) {
		const lineno = linenoIdx !== -1 ? row[linenoIdx] : undefined;
		const splitElidedLeg = linenoIdx !== -1 && (linenoCounts.get(lineno) ?? 0) > 1;
		// Same-lineno rows are adjacent (the query orders by lineno); emit only
		// the first row of a split group.
		if (splitElidedLeg && prevWasSplit && lineno === prevLineno) continue;

		const p = new Posting();
		p.account = String(row[accountIdx] ?? '');
		p.amount = splitElidedLeg ? undefined : toNumber(row[numberIdx]);
		// An elided leg had no written currency; leave it blank rather than
		// guess which interpolated currency it was.
		p.currency = splitElidedLeg ? '' : String(row[currencyIdx] ?? '');

		// `price` is an object {number, currency} or null. A @@ total price
		// arrives as the per-unit equivalent with no total flag — clone it as
		// a plain @ price (accepted limitation).
		const price = row[priceIdx] as { number?: unknown; currency?: unknown } | null | undefined;
		if (price && typeof price === 'object' && price.number != null && price.currency) {
			p.priceAmount = toNumber(price.number);
			p.priceCurrency = String(price.currency);
		}

		if (row[costNumberIdx] != null && row[costCurrencyIdx]) {
			p.costAmount = toNumber(row[costNumberIdx]);
			p.costCurrency = String(row[costCurrencyIdx]);
			// cost_date deliberately not mapped — see module doc.
		}
		postings.push(p);
		prevLineno = lineno;
		prevWasSplit = splitElidedLeg;
	}
	return postings;
}

/**
 * Picks the clone's postings: the full-fidelity mapped rows when the fetch
 * succeeded, otherwise the postings shown in the search result. `usedFallback`
 * tells the caller to warn that annotations may be missing.
 */
export function resolveClonePostings(
	fetchResult: CloneFetchResult | null,
	searchPostings: Posting[]
): { postings: Posting[]; usedFallback: boolean } {
	if (fetchResult && !hasFatalErrors(fetchResult.errors) && fetchResult.rows?.length) {
		return { postings: mapCloneRows(fetchResult.columns, fetchResult.rows), usedFallback: false };
	}
	return { postings: searchPostings, usedFallback: true };
}

/**
 * Blanks the amount of the last plain (un-annotated) posting so the ledger
 * auto-balances it — changing any other amount then stays balanced without
 * manual clearing. Annotated postings never lose their amount; when every
 * posting is annotated, nothing is elided. Returns fresh Posting copies.
 *
 * When a posting is already blank (an elided source leg, possibly split per
 * currency), the source's own elision is preserved and nothing further is
 * blanked — a second elided posting could leave two auto-balance postings in
 * one currency.
 */
export function elideLastPlainAmount(postings: Posting[]): Posting[] {
	const copies = postings.map((p) => Object.assign(new Posting(), p));
	if (copies.some((p) => p.amount == null)) return copies;
	for (let i = copies.length - 1; i >= 0; i--) {
		if (!isAnnotated(copies[i])) {
			copies[i].amount = undefined;
			break;
		}
	}
	return copies;
}

/**
 * Builds the clone draft: today's date, payee/note/flag copied from the
 * original, postings elided for auto-balance. Meta, tags and links are not
 * cloned in this version.
 */
export function buildClone(template: Xact, postings: Posting[], today: string): Xact {
	const clone = new Xact();
	clone.date = today;
	clone.payee = template.payee ?? '';
	clone.note = template.note ?? '';
	clone.flag = template.flag ?? '*';
	clone.postings = elideLastPlainAmount(postings);
	return clone;
}
