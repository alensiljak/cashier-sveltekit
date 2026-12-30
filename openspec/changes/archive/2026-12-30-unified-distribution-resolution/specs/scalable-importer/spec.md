# Spec Delta

## MODIFIED Requirements

### Requirement: Distribution mapping

Creating from a distribution SHALL produce a transaction dated on the record's settlement date, mapped according to the shared `distribution-resolution` capability. The transaction SHALL carry the record's ISIN and its Scalable transaction id as metadata.

#### Scenario: EUR distribution mapped

- **WHEN** a distribution of 5.08 EUR with ISIN IE00BZ163L38 is created and that ISIN resolves to book symbol VEMT
- **THEN** the transaction has postings +5.08 EUR on the cash account and -5.08 EUR on the income account, metadata with the ISIN and the Scalable transaction id, and the payee template filled with VEMT

#### Scenario: Unknown ISIN is flagged

- **WHEN** the record's ISIN matches no commodity in the book
- **THEN** the transaction is still produced with the ISIN as symbol fallback, flagged `!`, and a warning naming the ISIN is shown

#### Scenario: Tax details present are not silently dropped

- **WHEN** the record's tax details are not null
- **THEN** a warning is shown that tax details exist but are not booked, and the transaction is flagged `!` — Scalable never books withholding tax, with or without a configured account

### Requirement: Record validation and ambiguous securities

Mapping SHALL skip a record with no ISIN, no currency, or an unreadable amount, with a warning. Dual-listed ISIN resolution and ambiguous security handling SHALL follow the shared `distribution-resolution` capability.

#### Scenario: Record without an ISIN

- **WHEN** the distribution record has no security ISIN
- **THEN** no transaction is produced and a warning tells the user to record it by hand

#### Scenario: Dual-listed ISIN

- **WHEN** the record's ISIN matches several book symbols
- **THEN** the transaction is booked according to the shared holdings heuristic, flagged `!` when ambiguous, with a warning naming the candidates

### Requirement: Account templates from configuration

The cash and income accounts SHALL be derived according to the shared `distribution-resolution` capability, which delegates account resolution to the shared `account-resolution` layers (provider-specific overrides, common config defaults, built-in provider defaults, book heuristics). A commodity whose `distribution` metadata is `interest` SHALL route the income posting to the configured interest account instead of the distribution account.

#### Scenario: Currency placeholder filled

- **WHEN** the cash account template is `Assets:Investments:Scalable:Cash-{currency}` and the record's currency is EUR
- **THEN** the cash posting is on `Assets:Investments:Scalable:Cash-EUR`

#### Scenario: Interest routing

- **WHEN** the resolved commodity carries `distribution: interest` metadata and an interest account is configured
- **THEN** the income posting is on the interest account rather than the distribution account
