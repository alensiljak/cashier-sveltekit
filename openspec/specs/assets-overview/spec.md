# assets-overview Specification

## Purpose

Gives users a glanceable, up-to-date picture of what they own: gross asset values grouped by the account level below Assets, valued in the base currency, presented as a pie chart on the home screen.

## Requirements

### Requirement: Pie groups gross assets by the account level below Assets

The pie SHALL show one slice per first-level account below `Assets` (for example `Assets:Cash`), each slice summing all positions in that account and its sub-accounts. Liability and equity accounts SHALL NOT appear as slices.

#### Scenario: Grouping

- **WHEN** the ledger contains `Assets:Cash:Bank`, `Assets:Cash:Wallet` and `Assets:Investments:Broker`
- **THEN** the pie shows two slices, one for `Assets:Cash` (summing both cash accounts) and one for `Assets:Investments`

#### Scenario: Liabilities excluded

- **WHEN** the ledger contains liability accounts with balances
- **THEN** no liability appears as a slice and liabilities do not reduce slice values

### Requirement: Slice values are converted to the base currency

Each slice's value SHALL be converted to the user's base currency using current prices, as of the current date.

#### Scenario: Conversion example

- **WHEN** an account holds 100 USD, current prices value 1 USD at 0.90 EUR, and the base currency is EUR
- **THEN** that holding contributes 90 EUR to its slice

### Requirement: Unconvertible holdings are excluded with a warning

When no price path to the base currency exists, conversion returns the amount in its original currency. Such holdings SHALL be excluded from slices and the total, and the card SHALL show a warning naming the affected accounts.

#### Scenario: Missing price

- **WHEN** an account holds a commodity with no price path to the base currency
- **THEN** its value is excluded from slices and total, and a warning naming the account is shown

#### Scenario: Nothing convertible

- **WHEN** no holding can be valued in the base currency
- **THEN** the card shows no slices, a zero total and the warning, without an error message

#### Scenario: Mixed inventory

- **WHEN** an account holds both base-currency positions and positions with no price path to the base currency
- **THEN** the base-currency positions count toward the slice and the unconvertible positions are named in the warning

### Requirement: Only positive values get slices

Accounts whose summed value is zero or negative SHALL NOT get a slice. The displayed total SHALL be the sum of the shown slices.

#### Scenario: Zero balance excluded

- **WHEN** an account's summed value is zero
- **THEN** it has no slice and does not affect the total

#### Scenario: Negative balance excluded

- **WHEN** an account's summed value is negative (for example an overdraft)
- **THEN** it has no slice and the total is the sum of the remaining positive slices

### Requirement: Slices are labeled with the second account segment

Each slice SHALL be labeled with the second account segment only (for example `Cash` for `Assets:Cash`). An account with no second segment SHALL be labeled with its full name.

#### Scenario: Second-segment label

- **WHEN** a slice groups `Assets:Investments:Broker`
- **THEN** its label reads `Investments`, not the full account name

#### Scenario: Bare root account

- **WHEN** a slice groups an account with no second segment, such as `Assets`
- **THEN** its label reads `Assets`

### Requirement: Slices are ordered by value

The pie SHALL order slices by value, largest first.

#### Scenario: Descending value order

- **WHEN** slices have values 100, 500 and 300
- **THEN** they are displayed in the order 500, 300, 100

### Requirement: Slice names and values are visible without hover

The card SHALL show each slice's name, amount and percentage of the total without requiring pointer hover.

#### Scenario: Legend lists every slice

- **WHEN** the card renders with three slices
- **THEN** each slice has a legend row with its color, name, amount and percentage

### Requirement: Card shows the total asset value

The card SHALL display the total of the shown slices together with the base currency.

#### Scenario: Total matches slice sum

- **WHEN** the pie shows slices of 500 and 300 in EUR
- **THEN** the card displays a total of 800 EUR

### Requirement: Any tap on the card opens the balance sheet report

Tapping anywhere on the card — body, ring or legend row — SHALL navigate to the balance sheet report, exactly once per tap. Slices have no separate action.

#### Scenario: Card body tap

- **WHEN** the user taps the card body
- **THEN** the balance sheet report opens

#### Scenario: Slice tap

- **WHEN** the user taps a slice or its legend row
- **THEN** the balance sheet report opens, with exactly one navigation for the tap

### Requirement: Loading, empty and error states are distinct

While data is loading the card SHALL show a loading indicator, not a zero total. A failed query SHALL show an error message. When there is nothing to show, the card SHALL show a zero total with no slices and no error message.

#### Scenario: Loading

- **WHEN** the card's data has not finished loading
- **THEN** a loading indicator is shown instead of the chart and total

#### Scenario: Query failure

- **WHEN** the ledger query returns errors and no result columns
- **THEN** an error message is shown

#### Scenario: Nothing to show

- **WHEN** the ledger has no asset positions, or all values are zero or excluded
- **THEN** the card shows a zero total, no slices and no error message

### Requirement: Card participates in home card settings

The assets card SHALL appear in Home Settings, where the user can show or hide it and reorder it like the other home cards. It SHALL NOT be visible by default; the user enables it in Home Settings.

#### Scenario: Listed in Home Settings

- **WHEN** the user opens Home Settings
- **THEN** the assets card is listed with a visibility checkbox and can be reordered

#### Scenario: Hidden by default

- **WHEN** the app is freshly initialized with the default card list
- **THEN** the assets card is not shown on the home screen until the user enables it in Home Settings

#### Scenario: Hidden card

- **WHEN** the user unchecks the assets card in Home Settings
- **THEN** the card is not rendered on the home screen
