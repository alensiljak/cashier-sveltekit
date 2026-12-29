# Spec Delta

## ADDED Requirements

### Requirement: Account selection assigns posting currency

When the user picks an account for a posting, the posting's currency SHALL be set from that account's balance currency. When the account cannot be loaded, the posting SHALL keep its existing currency if it has one, and SHALL fall back to the book's default currency when its currency is empty — whether unset or an empty string.

#### Scenario: Account with known balance currency

- **WHEN** the user picks an account whose balance is in EUR for a posting
- **THEN** the posting's currency is set to EUR

#### Scenario: Lookup fails, posting currency empty

- **WHEN** the user picks an account that cannot be loaded and the posting's currency is blank or unset
- **THEN** the posting's currency is set to the book's default currency

#### Scenario: Lookup fails, posting currency already set

- **WHEN** the user picks an account that cannot be loaded and the posting already has a currency
- **THEN** the posting keeps its existing currency
