/*
    Integration: the open-positions BQL (existing.ts OPEN_POSITIONS_BQL) against
    the real ledger engine (WASM), parsed by openPositionsFromRows. String-level
    tests cannot show that the engine reads units(position) the way we intend.
*/
import { beforeAll, describe, expect, it } from 'vitest';
import { OPEN_POSITIONS_BQL, openPositionsFromRows } from '#lib/importers/existing';
import { ensureInitialized, queryMultiFile } from '#lib/services/rustledger';

const BOOK = `
option "operating_currency" "EUR"

2020-01-01 open Assets:Investments:Scalable-Capital:Shares:VGEB-DE
2020-01-01 open Assets:Investments:Scalable-Capital:Cash-EUR
2020-01-01 open Assets:Investments:Degiro:ETF
2020-01-01 open Income:Dividends

2020-01-01 commodity VGEB.DE
  isin: "IE00BKM4GZ66"
2020-01-01 commodity VETY.AS
  isin: "IE00BKM4GZ66"

2024-01-02 * "Buy VGEB"
  Assets:Investments:Scalable-Capital:Shares:VGEB-DE  10 VGEB.DE {100 EUR}
  Assets:Investments:Scalable-Capital:Cash-EUR        -1000 EUR

2024-01-03 * "Buy VETY"
  Assets:Investments:Degiro:ETF                       5 VETY.AS {200 EUR}
  Assets:Investments:Scalable-Capital:Cash-EUR        -1000 EUR

2024-02-03 * "Sell VETY"
  Assets:Investments:Degiro:ETF                       -5 VETY.AS {200 EUR}
  Assets:Investments:Scalable-Capital:Cash-EUR         1000 EUR

2024-03-01 * "Dividend"
  Assets:Investments:Scalable-Capital:Cash-EUR         50 EUR
  Income:Dividends                                    -50 EUR

2024-03-02 * "Split"
  Assets:Investments:Scalable-Capital:Shares:VGEB-DE  10 VGEB.DE
  Assets:Investments:Scalable-Capital:Shares:VGEB-DE  -10 VGEB.DE
`;

beforeAll(async () => {
	await ensureInitialized();
});

describe('OPEN_POSITIONS_BQL', () => {
	it('lists open commodity positions per account, dropping closed ones and cash', () => {
		const result = queryMultiFile({ 'book.bean': BOOK }, 'book.bean', OPEN_POSITIONS_BQL);
		expect(result.errors).toEqual([]);
		const held = openPositionsFromRows(
			result.columns,
			result.rows as unknown[][],
			new Set(['VGEB.DE', 'VETY.AS'])
		);
		// 10 bought + 10/-10 split (plain, cost-less postings) = 10 held.
		expect(held.get('VGEB.DE')).toEqual(['Assets:Investments:Scalable-Capital:Shares:VGEB-DE']);
		// Bought and sold: zero balance, dropped.
		expect(held.has('VETY.AS')).toBe(false);
		// EUR is not a known commodity symbol, left out.
		expect(held.has('EUR')).toBe(false);
	});
});
