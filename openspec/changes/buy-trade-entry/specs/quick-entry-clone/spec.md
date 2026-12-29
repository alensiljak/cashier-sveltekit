# Spec Delta

## Purpose

Cloning a past transaction from quick entry as the starting point of a new draft, preserving the original's postings in full detail — amounts, per-posting currencies, price/cost annotations, and posting order.

## ADDED Requirements

### Requirement: Clone preserves price and cost annotations

A cloned transaction SHALL carry each posting's price annotation (`@`/`@@` amount and currency, including the total-price flag) and cost annotation (`{}` amount, currency, and date), not only the account, amount, and currency.

#### Scenario: Clone a Buy trade

- **WHEN** the user clones a past transaction whose shares leg reads `23 VGEB.DE @ 21.323 EUR`
- **THEN** the draft's shares leg keeps the `@ 21.323 EUR` price annotation

#### Scenario: Clone a cost-annotated posting

- **WHEN** the user clones a past transaction whose posting carries a `{21.323 EUR, 2025-01-15}` cost annotation
- **THEN** the draft's posting keeps that cost amount, currency, and date

### Requirement: Clone preserves posting order

The postings of a cloned transaction SHALL appear in the same order as in the original transaction.

#### Scenario: Order preserved

- **WHEN** the user clones a past transaction whose cash leg precedes its shares leg
- **THEN** the draft lists the cash leg first and the shares leg second

### Requirement: Clone preserves per-posting currencies

Each posting of a cloned transaction SHALL keep its own currency from the original, including postings in different currencies within one transaction.

#### Scenario: Mixed-currency transaction

- **WHEN** the user clones a past Buy trade with a VGEB.DE shares leg and an EUR cash leg
- **THEN** the draft's shares leg is in VGEB.DE and its cash leg is in EUR

### Requirement: Clone leaves only the last amount blank

The clone SHALL copy every posting's amount except the last posting's, which SHALL be left blank so the ledger auto-balances it; all other values SHALL be copied unchanged.

#### Scenario: Last amount elided

- **WHEN** the user clones a two-posting transaction
- **THEN** the first posting keeps its amount and the last posting's amount is blank

#### Scenario: Earlier amounts copied

- **WHEN** the user clones a three-posting transaction
- **THEN** the first two postings keep their amounts and only the last posting's amount is blank
