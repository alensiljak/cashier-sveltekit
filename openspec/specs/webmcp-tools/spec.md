# webmcp-tools Specification

## Purpose

Exposes Cashier's ledger and working-set data to browser AI agents as read-only page tools via the experimental WebMCP Model Context API, so an agent can query financial data through the app's own services instead of automating the UI.

## Requirements

### Requirement: Page tools register only when the browser supports the Model Context API

The app SHALL register its page tools only when the browser exposes the Model Context API, and SHALL behave identically to before when the API is absent: no errors and no degraded functionality.

#### Scenario: Browser without the Model Context API

- **WHEN** the app loads in a browser that does not expose the Model Context API
- **THEN** the app functions normally and no page tools are registered

#### Scenario: Browser with the Model Context API

- **WHEN** the app loads in a browser that exposes the Model Context API
- **THEN** the read-only page tools are registered and discoverable by agents

### Requirement: Read-only tool catalog

The app SHALL register the page tools `query_ledger` and `list_working_set`, each declared read-only, and SHALL NOT register any tool that mutates data.

#### Scenario: Agent discovers the tools

- **WHEN** an agent lists the page's registered tools
- **THEN** `query_ledger` and `list_working_set` are present, each marked read-only

### Requirement: query_ledger runs BQL against the loaded ledger

The `query_ledger` tool SHALL accept a BQL query string, load the ledger on demand when it is not loaded yet (book files plus the device working set), and return the result's columns, rows, and errors.

#### Scenario: Query before the ledger is loaded

- **WHEN** an agent calls `query_ledger` before any page has loaded the ledger
- **THEN** the ledger is loaded on demand and the query result is returned

#### Scenario: Valid query

- **WHEN** an agent calls `query_ledger` with a valid BQL query
- **THEN** the result contains that query's columns, rows, and errors

### Requirement: query_ledger rejects invalid input

The `query_ledger` tool SHALL reject a missing, empty, or non-string query without running it.

#### Scenario: Empty query

- **WHEN** an agent calls `query_ledger` with an empty query string
- **THEN** the call fails with a validation error and no query runs

### Requirement: list_working_set returns working-set transactions

The `list_working_set` tool SHALL return the device working-set transactions, each with its stable record id, the originating device, and the transaction details (date, payee, note, flag, postings, metadata).

#### Scenario: Empty working set

- **WHEN** an agent calls `list_working_set` and the working set is empty
- **THEN** an empty list is returned

#### Scenario: Populated working set

- **WHEN** an agent calls `list_working_set` and the working set holds transactions
- **THEN** each record includes its stable id, origin device, and transaction details

### Requirement: Tool results are JSON-serializable

Every tool result SHALL be JSON-serializable so any agent can consume it.

#### Scenario: Agent consumes a result

- **WHEN** an agent invokes any registered tool
- **THEN** the result serializes to JSON without loss

### Requirement: Read-only tools never mutate data

The read-only tools SHALL NOT modify the working set, the book files, or any settings, whatever the input.

#### Scenario: Repeated calls leave data unchanged

- **WHEN** an agent calls `query_ledger` or `list_working_set` any number of times with any input
- **THEN** the working set, book files, and settings are unchanged
