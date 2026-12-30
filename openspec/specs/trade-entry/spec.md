# trade-entry Specification

## Purpose

Lets the user enter a security Buy trade through a guided form started from quick entry, producing a transaction draft whose postings are balanced by construction — the cash leg in the annotation currency, not the security's currency.

## Requirements

### Requirement: Buy template entry point

The quick-entry screen SHALL offer a "Buy" action alongside the existing "Blank transaction" and "Note" actions, which opens the guided Buy trade form.

#### Scenario: Start a Buy from quick entry

- **WHEN** the user taps the "Buy" action on the quick-entry screen
- **THEN** the guided Buy trade form opens

### Requirement: Buy form inputs

The Buy form SHALL capture a security (shares) account, a cash account, a quantity, a price per share with its currency, an annotation style (`@` price or `{}` cost, default `{}`), the transaction date (default today), and an optional fee amount with its account. The price currency SHALL default to the book's operating currency.

#### Scenario: Defaults

- **WHEN** the Buy form opens
- **THEN** the date is today, the price currency is the book's operating currency, and the annotation style is `{}` cost

### Requirement: Account picker sources

The security account choices SHALL be all accounts under the configured root investment account, including accounts with no current position. The cash account choices SHALL be the book's asset accounts, and the fee account choices its expense accounts.

#### Scenario: Security account picker

- **WHEN** the user opens the security account picker
- **THEN** all accounts under the root investment account are offered, including ones with a zero position

#### Scenario: Cash account picker

- **WHEN** the user opens the cash account picker
- **THEN** the book's asset accounts are offered

#### Scenario: Fee account picker

- **WHEN** the user opens the fee account picker
- **THEN** the book's expense accounts are offered

### Requirement: Commodity symbol determination

The Buy form SHALL determine the commodity symbol (e.g. VGEB.DE) from the chosen security account's current holdings when that account holds exactly one non-operating-currency commodity; otherwise — zero holdings (first purchase) or several — it SHALL offer an explicit commodity picker populated from the book's commodity directives.

#### Scenario: Single holding derives the symbol

- **WHEN** the chosen security account holds exactly one commodity, VGEB.DE
- **THEN** the form uses VGEB.DE without asking

#### Scenario: First purchase asks for the symbol

- **WHEN** the chosen security account holds no position yet
- **THEN** the form shows a commodity picker and requires a choice before confirmation

### Requirement: Input validation gates confirmation

The Buy form SHALL NOT allow confirmation until the security account, cash account, commodity, quantity, and price are set, the quantity and price are greater than zero, and the fee (when entered) is zero or greater; invalid or missing input SHALL keep the confirm control disabled and indicate what is missing.

#### Scenario: Invalid quantity blocks confirmation

- **WHEN** the user enters a quantity of 0 or a negative price
- **THEN** the confirm control stays disabled and the offending field is indicated

#### Scenario: Complete input enables confirmation

- **WHEN** all required fields are valid
- **THEN** the confirm control is enabled

### Requirement: Ledger must be loaded

When the full ledger is not loaded, the Buy form SHALL show a notice and SHALL keep the confirm control disabled, because account and commodity lists cannot be produced.

#### Scenario: Ledger not loaded

- **WHEN** the user opens the Buy form while the full ledger is not loaded
- **THEN** a notice is shown and confirmation is disabled

### Requirement: Generated postings balance by construction

On confirmation, the system SHALL generate a draft with a shares leg `+quantity SECURITY` carrying the chosen annotation, a cash leg in the annotation currency whose amount is left blank for auto-balance, and — when a fee is entered — a `+fee` leg to the fee account in the same currency. The draft SHALL NOT produce a balance validation error.

#### Scenario: Buy without fee, `@` annotation

- **WHEN** the user confirms a Buy of 23 VGEB.DE at 21.323 EUR with `@` and no fee
- **THEN** the draft has a shares leg `23 VGEB.DE @ 21.323 EUR` and a cash leg with a blank amount in EUR

#### Scenario: Buy with `{}` cost annotation

- **WHEN** the user confirms a Buy of 23 VGEB.DE at 21.323 EUR with `{}` cost
- **THEN** the draft has a shares leg `23 VGEB.DE {21.323 EUR}` and a cash leg with a blank amount in EUR

#### Scenario: Buy with fee

- **WHEN** the user confirms a Buy with a fee of 1 EUR
- **THEN** the draft additionally has a fee leg `+1 EUR` to the fee account (positive, as expenses are debits), and the cash leg auto-balances to `-(qty × price + fee)` in EUR

#### Scenario: Generated draft validates

- **WHEN** the generated draft is checked by the transaction editor's live validation
- **THEN** no "does not balance" issue is reported

### Requirement: Generated draft opens in the standard editor

The generated draft SHALL be handed to the standard transaction editor (`/tx`) as a new, unsaved transaction, where the user can review, adjust, and save it like any other entry.

#### Scenario: Adjust after generation

- **WHEN** the user changes the quantity in the editor after the draft was generated
- **THEN** the draft behaves like any manually edited transaction (the blank cash amount auto-balances)
