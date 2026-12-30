# Spec Delta

## Purpose

Shared account resolution for investment features (distribution importers now, trade entry next): given a broker and an account role, resolve the account from book heuristics, common config defaults, and provider-specific overrides, with provenance and existence visible to the user.

## ADDED Requirements

### Requirement: Broker name selection

The system SHALL let the user pick the broker by name, offering names extracted from the book's existing account names (the leg after `Assets:Investments:`), with a free-text fallback when no such accounts exist.

#### Scenario: Broker names offered from book accounts

- **WHEN** the book has accounts `Assets:Investments:IB:Cash-EUR` and `Assets:Investments:Scalable:Cash-EUR`
- **THEN** the picker offers "IB" and "Scalable" as broker name choices

#### Scenario: No investment accounts, free-text fallback

- **WHEN** the book has no `Assets:Investments:*` accounts
- **THEN** the picker accepts a free-text broker name

### Requirement: Layered account resolution

The system SHALL resolve an account role for a broker through three layers, most specific winning: provider-specific overrides over common config defaults over book heuristics.

#### Scenario: Provider override wins

- **WHEN** the provider config sets an explicit cash account
- **THEN** that account is used, regardless of common defaults and heuristics

#### Scenario: Common default applies when no override exists

- **WHEN** no provider override exists and a common default template (e.g. a cash account template) is configured
- **THEN** the common default, filled with the broker name, is used

#### Scenario: Heuristic fallback

- **WHEN** neither provider overrides nor common defaults produce a value
- **THEN** a book heuristic is used (e.g. the account under the broker root holding the symbol, or an account named after the symbol)

### Requirement: Config screens for defaults and overrides

The system SHALL provide a config screen for the common config defaults and a config screen for provider-specific overrides, each showing the resolved value per account role.

#### Scenario: Common defaults screen

- **WHEN** the user opens the common defaults config screen
- **THEN** each account role shows its template and the user can edit and save it

#### Scenario: Provider overrides screen

- **WHEN** the user opens a provider's config screen
- **THEN** each account role shows the value resolved for that provider and the user can save an explicit override

### Requirement: Existence flagging

The system SHALL flag red, in the config screens, any resolved account that is not open in the book, and SHALL let the user replace it by picking an existing account and saving it as an explicit override.

#### Scenario: Non-existent derived account flags red

- **WHEN** the resolved cash account for broker N26 (derived from a template or heuristic) is not an open account in the book
- **THEN** the config screen flags it red

#### Scenario: User replaces a flagged account

- **WHEN** the user picks the correct existing account (e.g. the N26 bank account) and saves it
- **THEN** the explicit value is stored as an override and the red flag clears

### Requirement: Resolution provenance

The system SHALL record, for each resolved account, which layer produced it (heuristic, common default, or provider override), so config screens can distinguish guessed values from explicit ones.

#### Scenario: Guessed value shown as guessed

- **WHEN** a role's account comes from a heuristic or a common default
- **THEN** the config screen marks it as guessed, not explicitly saved

#### Scenario: Explicit value shown as explicit

- **WHEN** a role's account comes from a provider override
- **THEN** the config screen marks it as explicit
