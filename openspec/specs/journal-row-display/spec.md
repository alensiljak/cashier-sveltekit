# journal-row-display Specification

## Purpose

Lets the Device Journal list render each transaction with the simplest row template that fits its shape — the flow amount in the header for simple rows, and a marker-free list with To accounts on top and From accounts at the bottom, every line showing its signed amount — while keeping the full posting detail one tap away and as the fallback for anything unclear.

## Requirements

### Requirement: Row shape classification

The Device Journal list SHALL classify each transaction by its posting amounts alone: negative postings are sources, positive postings are destinations. Cost or price annotations and the number of distinct currencies across postings SHALL NOT affect the classification. The classification SHALL select the row's shape; for one-to-one rows, a separate cleanliness rule (single currency, no cost or price annotations) then selects between the simple row template and the split-style line rendering.

#### Scenario: Simple payment classified as one-to-one

- **WHEN** a transaction has exactly one negative posting and one positive posting, both with amounts
- **THEN** it is classified as one-to-one and rendered with a compact row template

#### Scenario: Split classified as one-to-many

- **WHEN** a transaction has exactly one negative posting and several positive postings, all with amounts
- **THEN** it is classified as one-to-many and rendered with the split template

#### Scenario: Mirror split classified as many-to-one

- **WHEN** a transaction has several negative postings and exactly one positive posting, all with amounts
- **THEN** it is classified as many-to-one and rendered with the split template, mirrored (single destination listed first, sources after it; every line shows its signed amount)

#### Scenario: Multi-currency payment still classified one-to-one

- **WHEN** a transaction has exactly one negative and one positive posting whose amounts are in different currencies
- **THEN** it is classified as one-to-one, not sent to the full-detail fallback

#### Scenario: Annotated split still classified one-to-many

- **WHEN** a transaction has one negative posting carrying a price annotation and several positive postings
- **THEN** it is classified as one-to-many, not sent to the full-detail fallback

### Requirement: Simple row template

For a transaction with exactly one source and one destination whose postings share a single currency and carry no cost or price annotations, the row SHALL display the flow amount exactly once in the header — signed and coloured by direction as on the home card (red for money out, green for money in, yellow for transfers between own accounts) — and SHALL list the destination account first and the source account last, each on its own line with a shortened account name, without From/To labels or arrows. Neither line SHALL show an amount.

#### Scenario: Simple expense payment

- **WHEN** the journal shows a transaction with postings `-4.50 USD Assets:Bank:Checking` and `+4.50 USD Expenses:Groceries:Milk`
- **THEN** the header shows `-4.50 USD` in red and the row lists `Groceries:Milk` first and `Bank:Checking` last, neither line showing an amount

#### Scenario: Account transfer

- **WHEN** the journal shows a transaction with postings `-500.00 USD Assets:Bank:Checking` and `+500.00 USD Assets:Bank:Savings`
- **THEN** the header shows `500.00 USD` in yellow and the row lists `Bank:Savings` first and `Bank:Checking` last, neither line showing an amount

### Requirement: Split template

For a transaction with one source and multiple destinations (or the mirror case), the row SHALL list destination accounts first and source accounts last, without From/To labels or arrows, and SHALL show every posting's amount on its line — signed as stored, in its own currency, and coloured by sign (red negative, green positive) — with any cost or price annotation shown inline in gray next to the amount, as in the full rendering. No line SHALL be left without its amount. The header SHALL NOT repeat the total.

#### Scenario: Salary with withheld tax

- **WHEN** the journal shows a transaction with postings `-3500.00 USD Income:Salary`, `+3100.00 USD Assets:Bank:Checking`, and `+400.00 USD Expenses:Tax`
- **THEN** the row lists `Bank:Checking 3,100.00 USD` and `Tax 400.00 USD` first (green), then `Salary -3,500.00 USD` last (red); amounts use the app number format, with thousands separators

#### Scenario: Mirrored split

- **WHEN** the journal shows a transaction with several source postings and one destination posting
- **THEN** the row lists the single destination with its signed amount first, then each source with its signed amount last

#### Scenario: Multi-currency distribution with a priced source

- **WHEN** the journal shows a transaction with postings `+1.83 EUR Assets:Savings:Trade-Republic`, `+0.69 EUR Expenses:Tax:Withholding:EUR`, and `-2.69 USD @@ 2.52 EUR Income:Distributions:Trade-Republic:VGEM-DE`
- **THEN** the row renders with the split template: the two destination lines with their green EUR amounts first, then the source line `-2.69 USD` in red with `@@ 2.52 EUR` in gray beside it; no header total

### Requirement: Multi-currency and annotated one-to-one rows

A one-to-one transaction whose postings use more than one currency or carry a cost or price annotation SHALL render without a header flow amount, using the split-style line presentation: the destination line first and the source line last, each line showing its posting's amount as stored in its own currency, signed and coloured by sign, so that both values are visible and the multi-currency nature of the transaction is apparent.

#### Scenario: Foreign-currency card payment

- **WHEN** the journal shows a transaction with postings `-100.00 USD @@ 92.55 EUR Liabilities:Card` and `+92.55 EUR Expenses:Travel`
- **THEN** the row shows no header amount; it lists `Travel 92.55 EUR` first (green) and `Card -100.00 USD` last (red) with `@@ 92.55 EUR` in gray beside it

#### Scenario: Transfer between currency accounts

- **WHEN** the journal shows a transaction with postings `-500.00 EUR @@ 550.00 USD Assets:Bank:EUR` and `+550.00 USD Assets:Bank:USD`
- **THEN** the row shows no header amount; it lists `Bank:USD 550.00 USD` first (green) and `Bank:EUR -500.00 EUR` last (red) with `@@ 550 USD` in gray beside it

### Requirement: Annotations visible in compact rows

A posting with any cost or price field set (amount, currency, or date) counts as annotated. Its cost amount or price SHALL show inline next to its amount in the compact row templates, in the same gray monospace form as the full rendering. No cost amount or price annotation SHALL be hidden by a compact template.

#### Scenario: Cost annotation on a one-to-one buy

- **WHEN** the journal shows a transaction with postings `+4 BND {71.45 EUR} Assets:Investments:BND` and `-285.80 EUR Assets:Bank:Cash`
- **THEN** the row renders without a header amount (multi-currency one-to-one), listing the BND line first with `4.00 BND` and `{71.45 EUR}` in gray, then the cash line `-285.80 EUR` in red

#### Scenario: Price annotation on a split source

- **WHEN** a split row's source posting carries a total-price annotation
- **THEN** the source line shows its signed amount in red with the `@@` annotation in gray beside it, as in the full rendering

### Requirement: Full-detail fallback

Any transaction that does not match a clear shape SHALL render with the existing full posting-by-posting rendering. This includes transactions with elided or missing amounts, zero amounts, postings with an amount but no currency, multiple sources and multiple destinations, no postings (balance assertions), or any shape the classification is unsure about. Cost or price annotations and multiple currencies alone SHALL NOT send a transaction to the fallback.

#### Scenario: Elided amount

- **WHEN** a transaction has a posting with no amount (auto-balance elision)
- **THEN** the row renders with the full posting-by-posting rendering, showing the account name only for the elided posting (no amount, no currency), as in the beancount source

#### Scenario: Amount without currency

- **WHEN** a transaction has a posting with an amount but no currency
- **THEN** the row renders with the full posting-by-posting rendering, as the shape is not clearly displayable in a compact template

#### Scenario: Multiple sources and multiple destinations

- **WHEN** a transaction has several source postings and several destination postings
- **THEN** the row renders with the full posting-by-posting rendering, showing every account with its amount as usual

#### Scenario: Balance assertion

- **WHEN** a record is a balance assertion with no postings
- **THEN** it renders with the existing assertion line

#### Scenario: Investment transaction with cost annotation

- **WHEN** a transaction has a posting with a cost or price annotation but an otherwise clear shape
- **THEN** it does NOT render with the full fallback; the matching compact template renders it with the annotation inline in gray

#### Scenario: Multi-currency transaction

- **WHEN** a transaction's postings use more than one currency but the source/destination shape is clear
- **THEN** it does NOT render with the full fallback; it renders with the matching compact template, each line showing its amount in its own currency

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

- **WHEN** the user taps a row rendered with any compact template (simple row, split-style one-to-one lines, or split template)
- **THEN** the full transaction detail opens, showing every posting with its signed amount

### Requirement: Other views keep their current rendering

Views other than the Device Journal list SHALL keep their current transaction rendering apart from the elided-amount rendering; the existing full row component SHALL remain available as the fallback.

#### Scenario: Same transaction in search results

- **WHEN** the user views a simple payment in transaction search or any other list that uses the existing row component
- **THEN** it renders with the full posting-by-posting rendering, exactly as before this change
