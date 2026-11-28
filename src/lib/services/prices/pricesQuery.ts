/*
	BQL access for the /ledger/prices page.

	Builds the paged `prices` query, maps result rows, and computes cursor
	pagination. The `prices` table exposes (date, currency, amount) where
	`currency` is the priced security and `amount` is the {number, currency}
	quote; BQL has no OFFSET, so paging is cursor-based on (date, currency).

	The engine call takes an injected `queryFn` (same pattern as
	securityReturns) so tests can run the whole flow against the real WASM.
*/
import { bqlStringLiteralOrNeverMatch, escapeRegExp } from '#lib/utils/bql';

export type PriceRow = { date: string; security: string; amount: number; currency: string };

/** Pagination cursor: the last loaded row's (date, security) sort key. */
export type PricesCursor = { date: string; security: string };

export type PricesFilter = { date?: string; security?: string; currency?: string };

/** Rows fetched from the WASM engine per page. */
export const PRICES_PAGE_SIZE = 30;

export type QueryFn = (query: string) => Promise<{
	columns: string[];
	rows: unknown[][];
	errors: unknown[];
}>;

/** Case-insensitive literal-substring clause on a BQL string expression. */
function substringClause(columnExpr: string, value: string): string {
	return `${columnExpr} ~ ${bqlStringLiteralOrNeverMatch('(?i)' + escapeRegExp(value.trim()))}`;
}

/**
 * The full paged query: newest first (date DESC, then security and amount as
 * tie-breakers), filters ANDed into WHERE, and a LIMIT of pageSize + 1 +
 * dupSeen — the +1 detects whether more rows exist, dupSeen re-fetches rows
 * sharing the cursor's (date, security) key so same-day duplicates are not
 * lost at a page boundary (the caller drops them again).
 */
export function buildPricesQuery(
	filter: PricesFilter,
	cursor: PricesCursor | null,
	dupSeen: number,
	pageSize: number
): string {
	const clauses: string[] = [];
	const d = filter.date?.trim() ?? '';
	// BQL date literals are unquoted; the date input only yields '' or YYYY-MM-DD.
	if (/^\d{4}-\d{2}-\d{2}$/.test(d)) clauses.push(`date = ${d}`);
	if (filter.security?.trim()) clauses.push(substringClause('currency', filter.security));
	if (filter.currency?.trim()) clauses.push(substringClause('currency(amount)', filter.currency));
	if (cursor) {
		const sec = bqlStringLiteralOrNeverMatch(cursor.security);
		clauses.push(
			`((date < ${cursor.date}) OR (date = ${cursor.date} AND currency < ${sec}) OR (date = ${cursor.date} AND currency = ${sec}))`
		);
	}
	let query = 'SELECT date, currency, amount FROM prices';
	if (clauses.length > 0) query += ` WHERE ${clauses.join(' AND ')}`;
	query += ` ORDER BY date DESC, currency DESC, amount DESC LIMIT ${pageSize + 1 + dupSeen}`;
	return query;
}

/** Maps raw BQL rows to PriceRow; `amount` cells arrive as {number, currency}. */
export function mapPriceRows(columns: string[], rows: unknown[][]): PriceRow[] {
	const dateIdx = columns.indexOf('date');
	const securityIdx = columns.indexOf('currency');
	const amountIdx = columns.indexOf('amount');
	return rows.map((row) => {
		const amt = row[amountIdx] as { number?: unknown; currency?: unknown } | null;
		return {
			date: String(row[dateIdx] ?? ''),
			security: String(row[securityIdx] ?? ''),
			amount: amt?.number != null ? parseFloat(String(amt.number)) : NaN,
			currency: String(amt?.currency ?? '')
		};
	});
}

/** How many already-loaded rows share the cursor's (date, security) key. */
export function dupCount(loaded: PriceRow[], cursor: PricesCursor): number {
	return loaded.filter((r) => r.date === cursor.date && r.security === cursor.security).length;
}

/**
 * Fetches one page older than `cursor` (or the newest page when null) for the
 * given filter. Returns at most pageSize rows and whether more remain.
 */
export async function fetchPricesPage(
	queryFn: QueryFn,
	filter: PricesFilter,
	loaded: PriceRow[],
	cursor: PricesCursor | null,
	pageSize = PRICES_PAGE_SIZE
): Promise<{ page: PriceRow[]; more: boolean }> {
	const dupSeen = cursor ? dupCount(loaded, cursor) : 0;
	const result = await queryFn(buildPricesQuery(filter, cursor, dupSeen, pageSize));
	const errs = result?.errors ?? [];
	if (errs.length > 0) {
		throw new Error((errs as { message: string }[]).map((e) => e.message).join('\n'));
	}
	let page = mapPriceRows(result?.columns ?? [], (result?.rows ?? []) as unknown[][]);
	if (cursor) page = page.slice(dupSeen);
	const more = page.length > pageSize;
	return { page: more ? page.slice(0, pageSize) : page, more };
}
