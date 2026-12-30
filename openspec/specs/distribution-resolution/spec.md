# distribution-resolution Specification

## Purpose

Shared distribution mapping for all importers: resolves a provider's distribution row (ISIN, ticker, amount, currency) to a ledger transaction with the correct book symbol, accounts, payee, and warnings. Consolidates logic previously duplicated across N26, Scalable Capital, and IBKR importers.

## Requirements

### Requirement: Symbol resolution with holdings heuristic

The system SHALL resolve a distribution row's ISIN (and optional provider ticker) to a book commodity symbol, using the book's open positions to disambiguate dual-listed ISINs.

#### Scenario: Single symbol match

- **WHEN** a distribution row has ISIN IE00BZ163L38 and the book has exactly one commodity with that ISIN (VEMT)
- **THEN** the resolved symbol is VEMT

#### Scenario: Dual-listed ISIN resolved by holdings

- **WHEN** a distribution row has ISIN IE00B3VVMM84 and the book has two commodities with that ISIN (e.g. VWCE.DE and VWCE.MI), and the book holds a position in VWCE.DE under the broker's root account
- **THEN** the resolved symbol is VWCE.DE

#### Scenario: Dual-listed ISIN with no position information

- **WHEN** a distribution row has an ISIN matching several book symbols and no open position information is available
- **THEN** the resolution is ambiguous and the first candidate symbol is used, flagged for review

#### Scenario: Unknown ISIN

- **WHEN** a distribution row has an ISIN that matches no commodity in the book
- **THEN** the resolution is unknown and the ISIN itself is used as the symbol fallback

### Requirement: Unknown and ambiguous handling

The system SHALL distinguish between unknown securities (ISIN matches no book commodity) and ambiguous securities (ISIN matches several book symbols but the holdings heuristic cannot decide). Unknown securities SHALL fall back to the ISIN as symbol. Ambiguous securities SHALL fall back to the first candidate symbol. Both SHALL be flagged `!` and SHALL produce a descriptive warning naming the ISIN and, for ambiguous cases, the candidate symbols.

#### Scenario: Unknown security produces warning and flag

- **WHEN** a distribution row has ISIN IE00XXXXXX99 that matches no book commodity
- **THEN** the transaction uses IE00XXXXXX99 as symbol, is flagged `!`, and a warning names the ISIN and suggests adding it to the book or importer config

#### Scenario: Ambiguous security produces warning and flag

- **WHEN** a distribution row has an ISIN matching symbols VWCE.DE and VWCE.MI, and no position decides between them
- **THEN** the transaction uses VWCE.DE (first candidate), is flagged `!`, and a warning names both candidates

#### Scenario: Resolved security has no warning

- **WHEN** a distribution row resolves unambiguously to a book symbol
- **THEN** the transaction is flagged `*` and no warning is produced

### Requirement: Account derivation via shared resolution

The system SHALL derive the distribution's accounts (cash, income, interest, withholding tax) through the shared `account-resolution` capability, including its layered resolution (provider overrides, common config defaults, built-in provider defaults, book heuristics) and its broker root derivation. Template placeholders SHALL be filled as `{broker}`, `{currency}`, and `{symbol}` everywhere, including outside the shared resolver (deposits, fees, interest, trades, duplicate matching).

#### Scenario: Provider override wins

- **WHEN** the importer config sets `distributionAccount: Income:Dividends:{symbol}`
- **THEN** the income posting uses `Income:Dividends:VWCE-DE` instead of any defaulted or heuristic value

#### Scenario: Common default template fills broker and currency

- **WHEN** no override exists and the common cash account template is `Assets:Investments:{broker}:Cash-{currency}` with broker "IB" and currency EUR
- **THEN** the cash account is `Assets:Investments:IB:Cash-EUR`

#### Scenario: Built-in default applies below common defaults

- **WHEN** no override and no common default exist and the provider ships a built-in cash template
- **THEN** the built-in default is used and shown as guessed, never saved into the config

#### Scenario: Broker placeholder filled outside the resolver

- **WHEN** a provider template containing `{broker}` is used for a non-distribution row (e.g. an IBKR deposit or fee) or for duplicate matching
- **THEN** `{broker}` is filled with the configured broker name, never left literal

### Requirement: Broker name selection delegated

The system SHALL obtain the broker name through the shared `account-resolution` capability's broker name selection, and SHALL show derived account templates in the config form as guessed values with their provenance, saving nothing unless the user enters an explicit value.

#### Scenario: Broker picked in config form

- **WHEN** the user selects broker name "IB" in the config form
- **THEN** the account templates resolve with "IB" and are shown as guessed values, saving nothing unless the user types an explicit value

### Requirement: Interest distribution routing

The system SHALL route the income posting of a distribution to the configured interest account when the resolved commodity carries `distribution: interest` metadata and an interest account is configured. Otherwise the income posting SHALL use the distribution account.

#### Scenario: Interest-tagged commodity routes to interest account

- **WHEN** the resolved commodity has `distribution: interest` metadata and the config has an interest account template
- **THEN** the income posting is on the interest account

#### Scenario: Non-interest commodity uses distribution account

- **WHEN** the resolved commodity has no `distribution` metadata or a value other than `interest`
- **THEN** the income posting is on the distribution account

#### Scenario: Interest-tagged commodity without interest account configured

- **WHEN** the resolved commodity has `distribution: interest` metadata but no interest account is configured
- **THEN** the income posting is on the distribution account and a warning notes the missing interest account

### Requirement: Withholding tax account

The system SHALL support a `withholdingTaxAccount` template in the importer configuration for brokers that charge withholding tax on distributions. When booked, the tax SHALL be a separate posting on the withholding tax account and the income leg SHALL carry the gross (net received plus tax). Tax details SHALL NOT be silently dropped: when no withholding tax account resolves, a warning SHALL be shown and the transaction SHALL be flagged for review.

#### Scenario: Separate tax row booked and merged (IBKR)

- **WHEN** a provider reports withholding tax as separate rows (IBKR) and the tax row's account resolves
- **THEN** the tax is booked on the withholding tax account and merged into the distribution

#### Scenario: Withholding tax booked when account configured

- **WHEN** a distribution row includes a withholding tax amount and the config has a `withholdingTaxAccount` template
- **THEN** the transaction has a third posting on the withholding tax account for the tax amount, and the income leg carries the gross (net plus tax)

#### Scenario: Tax details present without withholding tax account

- **WHEN** a distribution row includes tax details and no withholding tax account resolves
- **THEN** a warning is shown that tax details exist but are not booked, and the transaction is flagged `!`

#### Scenario: Separate tax row without a resolving account stays flagged after merge

- **WHEN** an IBKR withholding-tax row's account does not resolve and it is merged into its dividend
- **THEN** the merged transaction keeps the `!` flag and the warning

#### Scenario: Provider that never books tax flags instead (Scalable)

- **WHEN** a Scalable record carries tax details and Scalable books no withholding tax (it has no built-in withholding account and never passes a tax amount)
- **THEN** the transaction is flagged `!` in addition to the warning, so unbooked tax is visible in review

### Requirement: Payee from template

The system SHALL compute the transaction payee from the configured payee template, filling `{symbol}` with the resolved book symbol. The default template SHALL be `{symbol} distribution`.

#### Scenario: Default payee template

- **WHEN** no payee template is configured and the resolved symbol is VEMT
- **THEN** the payee is `VEMT distribution`

#### Scenario: Custom payee template

- **WHEN** the payee template is `Dividend: {symbol}` and the resolved symbol is VEMT
- **THEN** the payee is `Dividend: VEMT`

### Requirement: ISIN metadata stamping

The system SHALL stamp the resolved transaction with the row's ISIN as metadata under the key `isin`, so reports can link distributions to their security.

#### Scenario: ISIN stamped on transaction

- **WHEN** a distribution row with ISIN IE00BZ163L38 is mapped
- **THEN** the resulting transaction carries metadata `isin: IE00BZ163L38`

### Requirement: N26 config migration

The system SHALL migrate saved N26 configs on load: `isinToSymbol` entries SHALL become `symbols` entries (`[symbol, isin]`); legacy `dividendAccount`/`dividendPayee` SHALL be dropped when equal to the built-in default, otherwise moved to `distributionAccount`/`distributionPayee` (new field wins). Deprecated fields SHALL be dropped from the loaded config; migration SHALL be idempotent and remain readable for one release cycle. Config screens SHALL show the migrated shape.

#### Scenario: Legacy config migrated on load

- **WHEN** a saved N26 config holds `isinToSymbol: { "IE00BZ163M45": "VWRL" }`
- **THEN** the loaded config has `symbols: [["VWRL", "IE00BZ163M45"]]` and no `isinToSymbol`

#### Scenario: Legacy dividend account equal to built-in default is dropped

- **WHEN** a saved N26 config holds `dividendAccount: "Income:Dividends:{symbol}"` (the built-in default)
- **THEN** the loaded config has no `dividendAccount` and no `distributionAccount` from it, so lower resolution layers (common defaults, heuristics) apply

#### Scenario: Legacy dividend account with a custom value is moved

- **WHEN** a saved N26 config holds `dividendAccount: "Income:Custom-Dividends"` and no `distributionAccount`
- **THEN** the loaded config has `distributionAccount: "Income:Custom-Dividends"` and no `dividendAccount`

#### Scenario: Migration is idempotent

- **WHEN** an already-migrated config is loaded again
- **THEN** it passes through unchanged
