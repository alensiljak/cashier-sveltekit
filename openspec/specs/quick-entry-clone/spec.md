# quick-entry-clone Specification

## Purpose

Cloning a past transaction from quick entry as the starting point of a new draft, preserving the original's postings in detail — amounts, per-posting currencies, price/cost annotations, and posting order — within the documented BQL limitations.

## Requirements

### Requirement: Clone preserves price annotations

A cloned transaction SHALL carry each posting's `@` price annotation (amount and currency), not only the account, amount, and currency. A `@@` total-price annotation SHALL clone as the equivalent per-unit `@` price; the total-price flag is not recoverable from BQL and is accepted as lost.

#### Scenario: Clone a Buy trade

- **WHEN** the user clones a past transaction whose shares leg reads `23 VGEB.DE @ 21.323 EUR`
- **THEN** the draft's shares leg keeps the `@ 21.323 EUR` price annotation

#### Scenario: Total price normalizes to per-unit

- **WHEN** the user clones a past transaction whose posting reads `3 VGEB.DE @@ 99 EUR`
- **THEN** the draft's posting carries `@ 33 EUR` (per-unit equivalent) and still balances

### Requirement: Clone preserves cost annotations

A cloned transaction SHALL carry each posting's `{}` cost annotation amount and currency. Cost dates are NOT cloned: BQL cannot distinguish a date the user wrote from one back-filled by booking, so the clone omits the cost date rather than risk carrying a stale lot date.

#### Scenario: Clone a cost-annotated posting

- **WHEN** the user clones a past transaction whose posting carries a `{21.323 EUR}` cost annotation
- **THEN** the draft's posting keeps the cost amount and currency, without a cost date

### Requirement: Clone preserves posting order

The postings of a cloned transaction SHALL appear in the same order as in the original transaction, fetched with a deterministic ordering by source line number.

#### Scenario: Order preserved

- **WHEN** the user clones a past transaction whose cash leg precedes its shares leg
- **THEN** the draft lists the cash leg first and the shares leg second

### Requirement: Clone preserves per-posting currencies

Each posting of a cloned transaction SHALL keep its own currency from the original, including postings in different currencies within one transaction.

#### Scenario: Mixed-currency transaction

- **WHEN** the user clones a past Buy trade with a VGEB.DE shares leg and an EUR cash leg
- **THEN** the draft's shares leg is in VGEB.DE and its cash leg is in EUR

### Requirement: Clone elides only a plain posting's amount

The clone SHALL leave exactly one posting's amount blank so the ledger auto-balances it: a plain posting without price or cost annotation (the last such posting when several exist). An annotated posting SHALL keep its amount. When every posting is annotated, no amount is elided.

#### Scenario: Plain cash leg elided

- **WHEN** the user clones a two-posting Buy trade whose cash leg is plain and listed last
- **THEN** the shares leg keeps its amount and annotation, and the cash leg's amount is blank

#### Scenario: Annotated last posting keeps its amount

- **WHEN** the user clones a transaction whose last posting carries a `@` or `{}` annotation
- **THEN** that posting keeps its amount and a different plain posting (if any) is elided instead

#### Scenario: All postings annotated

- **WHEN** the user clones a transaction where every posting carries an annotation
- **THEN** no amount is elided and all amounts are copied unchanged

### Requirement: Clone copies header fields and warns on fallback

The clone SHALL copy the original's payee, note, and flag, and use today's date. Transaction meta, tags, and links are NOT cloned in this version. When the full posting fetch fails, the clone SHALL fall back to the postings shown in the search result and SHALL warn the user that annotations may be missing.

#### Scenario: Header fields copied

- **WHEN** the user clones a past transaction with a payee and note
- **THEN** the draft carries that payee and note with today's date

#### Scenario: Fetch fails

- **WHEN** the full posting fetch for the chosen transaction fails
- **THEN** the draft is built from the search-result postings and a warning about possibly missing annotations is shown
