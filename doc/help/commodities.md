# Commodities

The Commodities page lists every commodity declared in your book, showing its symbol and, when available, its name.

Tap a commodity to open its [Commodity Detail](/help/commodity-detail) page.

Use the search bar at the top to filter the list by symbol.

## Marking what is money

Beancount does not say which commodities are money, so Cashier reads it from the book. Add `fiat: TRUE` to a currency's `commodity` directive:

```beancount
2020-01-01 commodity EUR
  name: "Euro"
  fiat: TRUE

2020-01-01 commodity VTI
  name: "Vanguard Total Stock Market ETF"
  ticker: "VTI"
```

Anything marked is money; anything else — a share, a fund unit, a coin — is a held quantity. You only need the line on currencies, and the codes in your book's `operating_currency` option count as money without being marked.

Write it in capitals: `fiat: true` does not parse. If your book carries no `fiat` line at all, Cashier falls back to spotting money as the commodities you do not hold at cost.

The marking decides:

- **Account Tree** shows money to two decimals and quantities to four; tap an account to see the exact balance.
- **Expense reports** skip held quantities, whose units would otherwise be converted at market price and inflate the totals.
- **Tax Summary** offers the money as report currencies.
- **Price Download** sends money to exchange-rate providers and everything else to securities providers.
