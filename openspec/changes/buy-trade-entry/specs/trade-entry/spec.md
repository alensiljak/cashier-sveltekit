# Spec Delta

## Purpose

Lets the user enter a security Buy trade through a guided form started from quick entry, producing a transaction draft whose postings are balanced by construction — the cash leg in the price currency, not the security's currency.

## ADDED Requirements

### Requirement: Buy template entry point

The quick-entry screen SHALL offer a "Buy" action alongside the existing "Blank transaction" and "Note" actions, which opens the guided Buy trade form.

#### Scenario: Start a Buy from quick entry

- **WHEN** the user taps the "Buy" action on the quick-entry screen
- **THEN** the guided Buy trade form opens

### Requirement: Buy form inputs

The Buy form SHALL capture a security (shares) account, a cash account, a quantity, a price per share with its currency, the transaction date (defaulting to today), and an optional fee amount with its account. The price currency SHALL default to the book's operating currency. The security account choices SHALL be the accounts under the configured root investment account; the cash account choices SHALL be the book's asset accounts.

#### Scenario: Defaults

- **WHEN** the Buy form opens
- **THEN** the date is today and the price currency is the book's operating currency

#### Scenario: Choose accounts

- **WHEN** the user opens the security account picker
- **THEN** the accounts under the root investment account are offered
- **WHEN** the user opens the cash account picker
- **THEN** the book's asset accounts are offered

### Requirement: Generated postings balance by construction

On confirmation, the system SHALL generate a transaction draft with a shares leg of `+quantity SECURITY @ price CCY`, a cash leg in the price currency `CCY` whose amount is left blank so the ledger auto-balances it, and — when a fee is entered — a fee leg of `-fee CCY` to the fee account. The generated draft SHALL NOT produce a balance validation error.

#### Scenario: Buy without fee

- **WHEN** the user confirms a Buy of 23 VGEB.DE at 21.323 EUR with no fee
- **THEN** the draft has a shares leg `23 VGEB.DE @ 21.323 EUR` and a cash leg with a blank amount in EUR

#### Scenario: Buy with fee

- **WHEN** the user confirms a Buy with a fee of 1 EUR
- **THEN** the draft additionally has a fee leg `-1 EUR` to the fee account, and the cash leg still auto-balances

#### Scenario: Generated draft validates

- **WHEN** the generated draft is checked by the transaction editor's live validation
- **THEN** no "does not balance" issue is reported

### Requirement: Generated draft opens in the standard editor

The generated draft SHALL be handed to the standard transaction editor (`/tx`) as a new, unsaved transaction, where the user can review, adjust, and save it like any other entry.

#### Scenario: Adjust after generation

- **WHEN** the user changes the quantity in the editor after the draft was generated
- **THEN** the draft behaves like any manually edited transaction (the blank cash amount auto-balances)
