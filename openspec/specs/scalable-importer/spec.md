# scalable-importer Specification

## Purpose

Lets users turn Scalable Capital MCP distribution records into ledger transactions directly from the Scalable data view, with duplicate detection against transactions already recorded in the book or the working set.

## Requirements

### Requirement: Importable distribution records

The Scalable data view SHALL offer Match and Create actions only on cash transactions whose transaction type is DISTRIBUTION, that are not pending, not cancellations, and have a SETTLED history entry. All other transactions SHALL remain view-only.

#### Scenario: Settled distribution is importable

- **WHEN** a row is a cash transaction with transaction type DISTRIBUTION, not pending, not a cancellation, and a SETTLED history entry
- **THEN** the row offers Match and Create actions

#### Scenario: Pending distribution is view-only

- **WHEN** a distribution row is marked pending
- **THEN** no Match or Create action is offered on it

#### Scenario: Cancellation is view-only

- **WHEN** a row is marked as a cancellation
- **THEN** no Match or Create action is offered on it

#### Scenario: Trade is view-only

- **WHEN** a row is a security trade rather than a cash distribution
- **THEN** no Match or Create action is offered on it

### Requirement: Distribution mapping

Creating from a distribution SHALL produce a transaction dated on the record's settlement date, with two postings: the configured cash account credited with the record's amount and currency, and the configured income account debited with the same amount. The transaction SHALL carry the record's ISIN and its Scalable transaction id as metadata, and its payee SHALL come from the configured payee template filled with the resolved book symbol.

#### Scenario: EUR distribution mapped

- **WHEN** a distribution of 5.08 EUR with ISIN IE00BZ163L38 is created and that ISIN resolves to book symbol VEMT
- **THEN** the transaction has postings +5.08 EUR on the cash account and -5.08 EUR on the income account, metadata with the ISIN and the Scalable transaction id, and the payee template filled with VEMT

#### Scenario: Unknown ISIN is flagged

- **WHEN** the record's ISIN matches no commodity in the book
- **THEN** the transaction is still produced with the ISIN as symbol fallback, flagged `!`, and a warning naming the ISIN is shown

#### Scenario: Tax details present are not silently dropped

- **WHEN** the record's tax details are not null
- **THEN** a warning is shown that tax details exist but are not booked, instead of silently booking the net amount

### Requirement: Record validation and ambiguous securities

Mapping SHALL skip a record with no ISIN, no currency, or an unreadable amount, with a warning. A dual-listed ISIN (several book symbols) SHALL NOT be treated as unknown: the transaction SHALL be booked under the first candidate symbol, flagged `!`, with a warning naming the candidates.

#### Scenario: Record without an ISIN

- **WHEN** the distribution record has no security ISIN
- **THEN** no transaction is produced and a warning tells the user to record it by hand

#### Scenario: Dual-listed ISIN

- **WHEN** the record's ISIN matches several book symbols
- **THEN** the transaction is booked under the first candidate, flagged `!`, and a warning names the candidates and the symbols override

### Requirement: Account templates from configuration

The cash and income accounts SHALL come from the Scalable importer configuration, with `{currency}` and `{symbol}` placeholders filled from the record and the resolved book symbol. A commodity whose `distribution` metadata is `interest` SHALL route the income posting to the configured interest account instead of the distribution account.

#### Scenario: Currency placeholder filled

- **WHEN** the cash account template is `Assets:Investments:Scalable:Cash-{currency}` and the record's currency is EUR
- **THEN** the cash posting is on `Assets:Investments:Scalable:Cash-EUR`

#### Scenario: Interest routing

- **WHEN** the resolved commodity carries `distribution: interest` metadata and an interest account is configured
- **THEN** the income posting is on the interest account rather than the distribution account

### Requirement: Create stages into the transaction editor

Create SHALL re-run the match before staging: an exact match SHALL block the create (no double booking), a loose fallback match SHALL warn but proceed (the editor is the override). Create SHALL then stage the mapped transaction in the transaction editor for confirmation. The working set SHALL NOT be written until the user confirms in the editor.

#### Scenario: Confirm writes to the working set

- **WHEN** the user taps Create on an unmatched distribution row
- **THEN** the transaction editor opens pre-filled with the mapped transaction, and confirming there appends it to the working set

#### Scenario: Exact match blocks the create

- **WHEN** the user taps Create on a row whose Scalable transaction id is already stamped on a recorded transaction
- **THEN** no editor opens and the row shows the matched state with the recorded transaction viewable

#### Scenario: Loose match warns but proceeds

- **WHEN** the user taps Create on a row with only a fallback (loose) match
- **THEN** a warning is shown and the editor opens pre-filled, so the user can override

#### Scenario: Leaving without confirming writes nothing

- **WHEN** the user opens the editor via Create and leaves without confirming
- **THEN** no transaction is added to the working set

### Requirement: Exact duplicate match by Scalable transaction id

Match SHALL search recorded transactions (book files and working set) for one carrying the same Scalable transaction id metadata as the row. A row with an exact match SHALL be marked as matched, SHALL offer a way to view the full recorded transaction, and SHALL NOT offer Create.

#### Scenario: Distribution already created from this view

- **WHEN** the row's Scalable transaction id is stored as metadata on a recorded transaction
- **THEN** the row is marked as matched and Create is not offered

#### Scenario: Viewing the matched record

- **WHEN** the user taps the matched marker on a row
- **THEN** the full recorded transaction, with all its postings, is shown

### Requirement: Fallback duplicate match

When no exact id match exists, Match SHALL fall back to recorded transactions with the same ISIN metadata, the same amount and currency on the configured cash account, and a date within 3 days of the record's settlement date. Matching SHALL stay one-to-one (see scenarios). Matched rows SHALL NOT offer Create; rows with no candidate SHALL offer Create.

#### Scenario: Hand-entered distribution matched

- **WHEN** a transaction recorded by hand carries the same ISIN metadata, the same amount on the cash account, and a date 2 days from the record's date
- **THEN** the row is marked as matched and Create is not offered

#### Scenario: Same ISIN but different amount

- **WHEN** a recorded transaction carries the same ISIN but a different amount
- **THEN** the row is not matched by the fallback

#### Scenario: No candidate recorded

- **WHEN** no recorded transaction matches by id or by the fallback rule
- **THEN** the row is unmatched and Create is offered

#### Scenario: Candidate stamped for another record

- **WHEN** a fallback candidate carries a Scalable transaction id different from the row's own (e.g. a cancel-and-rebook or an equal payout)
- **THEN** the candidate is skipped and the row is not matched by it

#### Scenario: Candidate already claimed by another row

- **WHEN** a fallback candidate is the recorded transaction another row already matched
- **THEN** the candidate is skipped, so one recorded transaction absorbs at most one row
