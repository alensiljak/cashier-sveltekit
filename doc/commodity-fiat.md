# Marking money in the book: `fiat: TRUE`

How the app decides which commodities are money and which are held quantities
(shares, fund units, coins), and why the answer lives in the book rather than in
the app.

## The problem

Beancount has no "this commodity is money" flag. Before this convention the app
guessed, three different ways:

| guess                                                        | where it lived                                 |
| ------------------------------------------------------------ | ---------------------------------------------- |
| A commodity held at cost is a security                       | `taxReport/currencies.ts` (`detectCurrencies`) |
| A commodity with ticker/ISIN/APIR is a security              | `prices/priceCurrencies.ts`                    |
| Fiat and crypto codes are ≤ 4 characters, tickers are longer | Income Statement, Expense Trend, Cash Flow     |

Each guess was wrong somewhere: `VTI` and `BND` are three characters, so the
length rule quietly treated them as money; a crypto position with no cost basis
looked like money to the cost-basis rule. Rather than patch three heuristics,
the book declares the answer.

## The convention

A `commodity` directive carrying `fiat: TRUE` is money. Everything else is a
quantity.

```beancount
2020-01-01 commodity EUR
  name: "Euro"
  fiat: TRUE

2020-01-01 commodity VTI
  name: "Vanguard Total Stock Market ETF"
  isin: "US9229087690"
  ticker: "VTI"
```

Notes:

- **Uppercase only.** Beancount booleans are `TRUE` / `FALSE`. `fiat: true` is a
  parse error (`P0012`, _"invalid token 'true' (booleans are written TRUE or
  FALSE)"_) and it drops the whole commodity directive. A quoted `fiat: "true"`
  parses as a string; the reader accepts it, so a slip does not silently
  demote a currency, but write the boolean.
- **Only currencies need the line.** Declaring it on every security would be
  noise; absence already means "a quantity".
- **`option "operating_currency"` counts as money** without an annotation. Those
  codes are already declared as the book's money, so requiring a second line
  only creates the bug where the primary currency is the one you forgot.
- **`fiat: FALSE` is legal** and merely states the default explicitly (it still
  marks the book as annotated).

## Where it is read

One module answers the question, so every surface agrees:
`src/lib/services/fiatCurrencies.ts`.

| consumer                                   | effect                                                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Account Tree (`routes/accounts/tree`)      | money shows 2 decimals, quantities keep 4. Tap an account for the exact figure in the Account Transactions header        |
| Income Statement, Expense Trend, Cash Flow | rows in a held quantity are skipped: `CONVERT` would multiply their units by the market price and inflate the totals     |
| Tax Summary                                | the currency picker lists the money                                                                                      |
| Price Download                             | money gets FX providers, everything else gets securities providers (`currencyClassifier` in `prices/priceCurrencies.ts`) |

`decimalsForCurrency()` and `isMoney()` are the only entry points; do not
reintroduce a `length`, cost-basis or identifier heuristic in a page.

## Books without the flag

A book that carries no `fiat` key anywhere predates the convention and gets a
fallback: money is the commodities that are _not_ held at cost, plus the
operating currencies (`legacyCurrencies` in the same module). The price
downloader has its own fallback, because it plans from _declared_ commodities —
including ones never traded — which the cost-basis rule cannot classify.

Both fallbacks exist only to keep unannotated books working. Once every book
carries flags they are one deletion, and the fallbacks are deliberately confined
to `fiatCurrencies.ts` and `currencyClassifier()`.

## Possible follow-on

Two decimals is wrong for money without a minor unit: yen renders `¥1,234.00`.
If that matters, add an optional override that wins over the flag —
`display-decimals: 0` — and keep it separate from `fiat`, so the flag still
answers only "is this money?".

## Demo data

`src/lib/demo/fixtures/commodities.bean` annotates `EUR`, `USD` and `AUD` and
leaves the securities unmarked, so the demo exercises both paths.
