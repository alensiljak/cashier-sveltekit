# Spec Delta

## Purpose

Lets the Device Journal list render each transaction with the simplest row template that fits its shape — a single From → To line for simple payments and transfers, a split list for multi-destination transactions — while keeping the full posting detail one tap away and as the fallback for anything unclear.

## ADDED Requirements

### Requirement: Row shape classification
The Device Journal list SHALL classify each transaction by its posting amounts: negative postings are sources, positive postings are destinations. The classification SHALL select which row template renders the transaction.

#### Scenario: Simple payment classified as one-to-one
- **WHEN** a transaction has exactly one negative posting and one positive posting, both with amounts in the same currency and no cost or price annotations
- **THEN** it is rendered with the From → To template

#### Scenario: Split classified as one-to-many
- **WHEN** a transaction has exactly one negative posting and several positive postings, all amounts in the same currency with no cost or price annotations
- **THEN** it is rendered with the split template

#### Scenario: Mirror split classified as many-to-one
- **WHEN** a transaction has several negative postings and exactly one positive posting, all amounts in the same currency with no cost or price annotations
- **THEN** it is rendered with the split template, mirrored (sources listed, single destination)

### Requirement: From → To template
For a transaction with exactly one source and one destination, the row SHALL display the amount exactly once, as an absolute value with its currency, and SHALL identify the source and the destination with From/To wording using shortened account names. The mirrored pair of signed amounts SHALL NOT be displayed.

#### Scenario: Simple expense payment
- **WHEN** the journal shows a transaction with postings `-4.50 USD Assets:Bank:Checking` and `+4.50 USD Expenses:Groceries:Milk`
- **THEN** the row shows the amount `4.50 USD` once, the source as "From Bank:Checking", and the destination as "To Groceries:Milk"

#### Scenario: Account transfer
- **WHEN** the journal shows a transaction with postings `-500.00 USD Assets:Bank:Checking` and `+500.00 USD Assets:Bank:Savings`
- **THEN** the row shows the amount `500.00 USD` once, with "From Bank:Checking" and "To Bank:Savings"

### Requirement: Split template
For a transaction with one source and multiple destinations (or the mirror case), the row SHALL identify the single side by its shortened account name and SHALL list each posting on the multi-posting side with its own amount. The single side's amount SHALL NOT be repeated, since it is the sum of the listed amounts.

#### Scenario: Salary with withheld tax
- **WHEN** the journal shows a transaction with postings `-3500.00 USD Income:Salary`, `+3100.00 USD Assets:Bank:Checking`, and `+400.00 USD Expenses:Tax`
- **THEN** the row shows "From Salary" and lists "To Bank:Checking 3100.00 USD" and "To Tax 400.00 USD"

### Requirement: Full-detail fallback
Any transaction that does not match a clear shape SHALL render with the existing full posting-by-posting rendering. This includes transactions with elided or missing amounts, cost or price annotations, postings in more than one currency, multiple sources and multiple destinations, no postings (balance assertions), or any shape the classification is unsure about.

#### Scenario: Elided amount
- **WHEN** a transaction has a posting with no amount (auto-balance elision)
- **THEN** the row renders with the full posting-by-posting rendering

#### Scenario: Investment transaction with cost annotation
- **WHEN** a transaction has a posting with a cost or price annotation
- **THEN** the row renders with the full posting-by-posting rendering, including the annotation

#### Scenario: Multi-currency transaction
- **WHEN** a transaction's postings use more than one currency
- **THEN** the row renders with the full posting-by-posting rendering

#### Scenario: Balance assertion
- **WHEN** a record is a balance assertion with no postings
- **THEN** it renders with the existing assertion line

### Requirement: Account name shortening
Account names in the From/To labels SHALL strip the leftmost segment when that segment is a top-level account type (`Assets`, `Liabilities`, `Equity`, `Income`, `Expenses`). Account names without a type prefix SHALL be shown unchanged.

#### Scenario: Expense account shortened
- **WHEN** a label shows `Expenses:Groceries:Milk`
- **THEN** it displays as `Groceries:Milk`

#### Scenario: Deep asset account shortened
- **WHEN** a label shows `Assets:Bank:Bank-Name:Cash:EUR`
- **THEN** it displays as `Bank:Bank-Name:Cash:EUR`

#### Scenario: Account without type prefix unchanged
- **WHEN** a label shows an account whose leftmost segment is not a top-level account type
- **THEN** it displays unchanged

### Requirement: Header and metadata preserved
Every row template SHALL preserve the existing header information — date, flag indicator, payee, note, and device-origin badge — and SHALL display metadata lines below the template content when the transaction has metadata.

#### Scenario: Flagged transaction with note and metadata
- **WHEN** a transaction rendered with the From → To template has a `!` flag, a note, a device-origin badge, and metadata entries
- **THEN** the row shows all of them, in the same form as the full rendering

### Requirement: Full detail remains one tap away
Tapping a row rendered with any template SHALL open the same full transaction detail as today, so no information is lost by the compact templates.

#### Scenario: Tap on a compact row
- **WHEN** the user taps a row rendered with the From → To or split template
- **THEN** the full transaction detail opens, showing every posting with its signed amount

### Requirement: Other views keep their current rendering
Views other than the Device Journal list SHALL keep their current transaction rendering; the existing full row component SHALL remain unchanged and available as the fallback.

#### Scenario: Same transaction in search results
- **WHEN** the user views a simple payment in transaction search or any other list that uses the existing row component
- **THEN** it renders with the full posting-by-posting rendering, exactly as before this change
