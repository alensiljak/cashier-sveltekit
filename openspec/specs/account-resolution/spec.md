# account-resolution Specification

## Purpose

Shared account resolution for investment features (distribution importers now, trade entry next): given a broker and an account role, resolve the account from book heuristics, built-in provider defaults, common config defaults, and provider-specific overrides, with provenance and existence visible to the user.

## Requirements

### Requirement: Broker name selection

The system SHALL let the user pick the broker by name, offering names extracted from the book's existing account names (the leg after `Assets:Investments:`), with a free-text fallback when no such accounts exist.

#### Scenario: Broker names offered from book accounts

- **WHEN** the book has accounts `Assets:Investments:IB:Cash:EUR` and `Assets:Investments:Scalable:Cash:EUR`
- **THEN** the picker offers "IB" and "Scalable" as broker name choices

#### Scenario: No investment accounts, free-text fallback

- **WHEN** the book has no `Assets:Investments:*` accounts
- **THEN** the picker accepts a free-text broker name

### Requirement: Layered account resolution

The system SHALL resolve an account role for a broker through four layers, most specific winning: provider-specific overrides over common config defaults over built-in provider defaults over book heuristics. Built-in provider defaults for the shared distribution roles (the templates an importer ships, e.g. Scalable's `Assets:Investments:Scalable:Cash:{currency}`) SHALL never be written into a saved config; they apply only when no override and no common default produce a value.

#### Scenario: Provider-specific fields outside the shared roles

- **WHEN** an importer has provider-specific fields outside the shared distribution roles (e.g. IBKR's `stockAccount`, `feesAccount`)
- **THEN** those fields may ship defaults in the importer's defaultConfig

#### Scenario: Provider override wins

- **WHEN** the provider config sets an explicit cash account
- **THEN** that account is used, regardless of common defaults, built-in defaults, and heuristics

#### Scenario: Common default applies when no override exists

- **WHEN** no provider override exists and a common default template (e.g. a cash account template) is configured
- **THEN** the common default, filled with the broker name, is used — even when the provider ships a built-in default for that role

#### Scenario: Built-in default applies when no override or common default exists

- **WHEN** neither a provider override nor a common default produces a value and the provider ships a built-in default template for the role
- **THEN** the built-in default, filled with the broker name, is used, and the config screen shows it as guessed, not explicit

#### Scenario: Heuristic fallback

- **WHEN** no template layer produces a value
- **THEN** a book heuristic is used (e.g. the account under the broker root holding the symbol, or an account named after the symbol)

### Requirement: Cash account heuristic

The system SHALL resolve the cash role, when no template layer produces a value, to the broker's `Cash:{currency}` sub-account under the broker root (e.g. `Assets:Investments:IB:Cash:EUR` for EUR), deciding only when exactly one candidate matches. The legacy single-leg form `Cash-{currency}` (e.g. `Assets:Investments:IB:Cash-EUR`) SHALL still be matched as a lower tier, so existing books keep resolving until their accounts are renamed; the `Cash:{currency}` form SHALL win when both exist.

#### Scenario: Cash sub-account picked under the broker root

- **WHEN** the book has `Assets:Investments:IB:Cash:EUR` under the broker root `Assets:Investments:IB` and no template layer produces a cash account
- **THEN** the cash role resolves to `Assets:Investments:IB:Cash:EUR` as a heuristic

#### Scenario: Legacy Cash-{currency} form still matched

- **WHEN** the book has only the legacy `Assets:Investments:IB:Cash-EUR` under the broker root and no template layer produces a cash account
- **THEN** the cash role resolves to `Assets:Investments:IB:Cash-EUR` as a heuristic

#### Scenario: New form preferred over legacy

- **WHEN** the book has both `Assets:Investments:IB:Cash:EUR` and `Assets:Investments:IB:Cash-EUR` under the broker root
- **THEN** the cash role resolves to `Assets:Investments:IB:Cash:EUR`

### Requirement: Config screens for defaults and overrides

The system SHALL provide a config screen for the common config defaults and a config screen for provider-specific overrides, each showing the resolved value per account role.

#### Scenario: Common defaults screen

- **WHEN** the user opens the common defaults config screen
- **THEN** each account role shows its template and the user can edit and save it

#### Scenario: Provider overrides screen

- **WHEN** the user opens a provider's config screen
- **THEN** each account role shows the value resolved for that provider and the user can save an explicit override

### Requirement: Existence flagging

The system SHALL flag red, in the config screens, any resolved account that is not open in the book, and SHALL let the user replace it by picking an existing account and saving it as an explicit override. Existence SHALL be checked by filling templates with the book's default currency and, for `{symbol}` templates, with each commodity symbol held under the broker root. When no position information is available, `{symbol}` templates SHALL NOT be flagged.

#### Scenario: Currency template flagged when default-currency account not open

- **WHEN** a currency template filled with the book's default currency is not an open account in the book
- **THEN** the config screen flags it red

#### Scenario: Symbol template flagged only when no held symbol resolves

- **WHEN** a `{symbol}` template produces an open account for no commodity symbol held under the broker root
- **THEN** the config screen flags it red

#### Scenario: Non-existent derived account flags red

- **WHEN** the resolved cash account for broker N26 (derived from a template or heuristic) is not an open account in the book
- **THEN** the config screen flags it red

#### Scenario: Symbol template checked against held symbols

- **WHEN** a `{symbol}` template resolves to an account that is open for one held symbol but not another
- **THEN** the config screen does not flag it red

#### Scenario: User replaces a flagged account

- **WHEN** the user picks the correct existing account (e.g. the N26 bank account) and saves it
- **THEN** the explicit value is stored as an override and the red flag clears

### Requirement: Resolution provenance

The system SHALL record, for each resolved account, which layer produced it (heuristic, built-in default, common default, or provider override), so config screens can distinguish guessed values from explicit ones. Built-in defaults SHALL be shown as guessed, never as explicit.

#### Scenario: Guessed value shown as guessed

- **WHEN** a role's account comes from a heuristic, a built-in default, or a common default
- **THEN** the config screen marks it as guessed, not explicitly saved

#### Scenario: Explicit value shown as explicit

- **WHEN** a role's account comes from a provider override
- **THEN** the config screen marks it as explicit

### Requirement: Broker root derivation

The system SHALL derive the broker root as `Assets:Investments:{brokerName}` when the broker name is set; otherwise it SHALL be derived from the resolved cash account by dropping its last leg — and, for a `Cash:{currency}` account, the leftover `Cash` leg as well — requiring at least three legs so that bank accounts (e.g. `Assets:Bank-Accounts:N26`) yield no root. The root SHALL scope the holdings heuristics to the broker's accounts.

#### Scenario: Root from broker name

- **WHEN** the config sets `brokerName: "IB"`
- **THEN** the broker root is `Assets:Investments:IB` and the holdings heuristic scopes to accounts under it

#### Scenario: Root derived from cash account without broker name

- **WHEN** no broker name is set and the resolved cash account is `Assets:Investments:Scalable:Cash:EUR`
- **THEN** the broker root is `Assets:Investments:Scalable`

#### Scenario: Bank account yields no broker root

- **WHEN** no broker name is set and the resolved cash account is `Assets:Bank-Accounts:N26`
- **THEN** no broker root is derived and the holdings heuristic falls back to lower tiers (account named after symbol, held anywhere)

### Requirement: Fee account inference

The system SHALL infer the fee account from past transactions with the broker: the most-used account on fee postings, when the top usage count is unique. On a tie or with no history, no account SHALL be inferred and resolution SHALL fall through to the next layer.

#### Scenario: Unique most-used fee account

- **WHEN** past transactions with the broker used `Expenses:Investments:IB:Fees` three times and any other account once
- **THEN** the fee role resolves to `Expenses:Investments:IB:Fees` as a heuristic

#### Scenario: Tied usage infers nothing

- **WHEN** two accounts were each used twice on fee postings
- **THEN** no fee account is inferred from history

### Requirement: Resolution inputs at import time

The system SHALL supply the common config defaults and the open account names to every import path (file import review, IBKR, N26, Scalable), so that account resolution at import time uses the same layers as the config screens. A guessed account shown in a config screen SHALL be the account booked at import.

#### Scenario: Common default applied at import

- **WHEN** a common cash default template is configured and the provider sets no override
- **THEN** an imported distribution books its cash leg on the common-default account, not on a placeholder
