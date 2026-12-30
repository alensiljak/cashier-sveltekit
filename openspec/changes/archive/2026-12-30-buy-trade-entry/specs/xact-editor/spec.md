# Spec Delta

## ADDED Requirements

### Requirement: Account selection assigns posting currency

When the user picks an account for a posting, the posting's currency SHALL be set from that account's declared balance currency when the account exists in the ledger. When the account does not exist in the ledger or the lookup fails, the posting SHALL keep its existing currency when it is non-empty, and SHALL fall back to the book's default currency when its currency is empty — whether unset or an empty string. A missing account SHALL NOT overwrite an existing currency with the default.

#### Scenario: Account with known balance currency

- **WHEN** the user picks an account that exists in the ledger whose balance is in EUR
- **THEN** the posting's currency is set to EUR

#### Scenario: Missing account, posting currency empty

- **WHEN** the user picks an account that does not exist in the ledger and the posting's currency is blank or unset
- **THEN** the posting's currency is set to the book's default currency

#### Scenario: Missing account, posting currency already set

- **WHEN** the user picks an account that does not exist in the ledger and the posting already has a currency
- **THEN** the posting keeps its existing currency

#### Scenario: Lookup error, posting currency already set

- **WHEN** the account lookup fails with an error and the posting already has a currency
- **THEN** the posting keeps its existing currency
