# journal-row-display Specification

## Purpose

Lets the Device Journal list render each transaction with the simplest row template that fits its shape — the flow amount in the header for simple rows, and a marker-free list with To accounts on top and From accounts at the bottom, every line showing its signed amount — while keeping the full posting detail one tap away and as the fallback for anything unclear.

## Requirements

### Requirement: Row shape classification

The Device Journal list SHALL classify each transaction by its posting amounts: negative postings are sources, positive postings are destinations. The classification SHALL select which row template renders the transaction.

#### Scenario: Simple payment classified as one-to-one

- **WHEN** a transaction has exactly one negative posting and one positive posting, both with amounts in the same currency and no cost or price annotations
- **THEN** it is rendered with the simple row template

#### Scenario: Split classified as one-to-many

- **WHEN** a transaction has exactly one negative posting and several positive postings, all amounts in the same currency with no cost or price annotations
- **THEN** it is rendered with the split template

#### Scenario: Mirror split classified as many-to-one

- **WHEN** a transaction has several negative postings and exactly one positive posting, all amounts in the same currency with no cost or price annotations
- **THEN** it is rendered with the split template, mirrored (single destination listed first, sources after it; every line shows its signed amount)

### Requirement: Simple row template

For a transaction with exactly one source and one destination, the row SHALL display the flow amount exactly once in the header — signed and coloured by direction as on the home card (red for money out, green for money in, yellow for transfers between own accounts) — and SHALL list the destination account first and the source account last, each on its own line with a shortened account name, without From/To labels or arrows. Neither line SHALL show an amount.

#### Scenario: Simple expense payment

- **WHEN** the journal shows a transaction with postings `-4.50 USD Assets:Bank:Checking` and `+4.50 USD Expenses:Groceries:Milk`
- **THEN** the header shows `-4.50 USD` in red and the row lists `Groceries:Milk` first and `Bank:Checking` last, neither line showing an amount

#### Scenario: Account transfer

- **WHEN** the journal shows a transaction with postings `-500.00 USD Assets:Bank:Checking` and `+500.00 USD Assets:Bank:Savings`
- **THEN** the header shows `500.00 USD` in yellow and the row lists `Bank:Savings` first and `Bank:Checking` last, neither line showing an amount

### Requirement: Split template

For a transaction with one source and multiple destinations (or the mirror case), the row SHALL list destination accounts first and source accounts last, without From/To labels or arrows, and SHALL show every posting's amount on its line — signed as stored and coloured by sign (red negative, green positive), as in the full rendering. No line SHALL be left without its amount. The header SHALL NOT repeat the total.

#### Scenario: Salary with withheld tax

- **WHEN** the journal shows a transaction with postings `-3500.00 USD Income:Salary`, `+3100.00 USD Assets:Bank:Checking`, and `+400.00 USD Expenses:Tax`
- **THEN** the row lists `Bank:Checking 3,100.00 USD` and `Tax 400.00 USD` first (green), then `Salary -3,500.00 USD` last (red); amounts use the app number format, with thousands separators

#### Scenario: Mirrored split

- **WHEN** the journal shows a transaction with several source postings and one destination posting
- **THEN** the row lists the single destination with its signed amount first, then each source with its signed amount last

### Requirement: Full-detail fallback

Any transaction that does not match a clear shape SHALL render with the existing full posting-by-posting rendering. This includes transactions with elided or missing amounts, cost or price annotations, postings in more than one currency, multiple sources and multiple destinations, no postings (balance assertions), or any shape the classification is unsure about.

#### Scenario: Elided amount

- **WHEN** a transaction has a posting with no amount (auto-balance elision)
- **THEN** the row renders with the full posting-by-posting rendering, showing the account name only for the elided posting (no amount, no currency), as in the beancount source

#### Scenario: Investment transaction with cost annotation

- **WHEN** a transaction has a posting with a cost or price annotation
- **THEN** the row renders with the full posting-by-posting rendering, including the annotation

#### Scenario: Multi-currency transaction

- **WHEN** a transaction's postings use more than one currency
- **THEN** the row renders with the full posting-by-posting rendering

#### Scenario: Multiple sources and multiple destinations

- **WHEN** a transaction has several source postings and several destination postings
- **THEN** the row renders with the full posting-by-posting rendering, showing every account with its amount as usual

#### Scenario: Balance assertion

- **WHEN** a record is a balance assertion with no postings
- **THEN** it renders with the existing assertion line

### Requirement: Account name shortening

Account names in the row labels SHALL strip the leftmost segment when that segment is a top-level account type (`Assets`, `Liabilities`, `Equity`, `Income`, `Expenses`). Account names without a type prefix SHALL be shown unchanged.

#### Scenario: Expense account shortened

- **WHEN** a label shows `Expenses:Groceries:Milk`
- **THEN** it displays as `Groceries:Milk`

#### Scenario: Deep asset account shortened

- **WHEN** a label shows `Assets:Bank:Bank-Name:Cash:EUR`
- **THEN** it displays as `Bank:Bank-Name:Cash:EUR`

#### Scenario: Account without type prefix unchanged

- **WHEN** a label shows an account whose leftmost segment is not a top-level account type
- **THEN** it displays unchanged

### Requirement: Account name colours

Account names in the compact row templates SHALL be coloured by account type, using the same colour scheme as the Accounts list, so that Income, Expenses, Assets and Liabilities accounts are visually distinct.

#### Scenario: Mixed-type simple row

- **WHEN** a simple row shows an Assets source and an Expenses destination
- **THEN** each account name carries its type colour from the Accounts-list scheme

### Requirement: Header and metadata preserved

Every row template SHALL preserve the existing header information — date, flag indicator, payee, note, and device-origin badge — and SHALL display metadata lines below the template content when the transaction has metadata.

#### Scenario: Flagged transaction with note and metadata

- **WHEN** a transaction rendered with the simple row template has a `!` flag, a note, a device-origin badge, and metadata entries
- **THEN** the row shows all of them, in the same form as the full rendering

### Requirement: Full detail remains one tap away

Tapping a row rendered with any template SHALL open the same full transaction detail as today, so no information is lost by the compact templates.

#### Scenario: Tap on a compact row

- **WHEN** the user taps a row rendered with the simple row or split template
- **THEN** the full transaction detail opens, showing every posting with its signed amount

### Requirement: Other views keep their current rendering

Views other than the Device Journal list SHALL keep their current transaction rendering apart from the elided-amount rendering; the existing full row component SHALL remain available as the fallback.

#### Scenario: Same transaction in search results

- **WHEN** the user views a simple payment in transaction search or any other list that uses the existing row component
- **THEN** it renders with the full posting-by-posting rendering, exactly as before this change
