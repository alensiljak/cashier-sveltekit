# Spec Delta

## Purpose

Lets the user download the Interactive Brokers Flex Query report from within Cashier and review it through the existing IBKR import flow, without an external script or manual file handling.

## ADDED Requirements

### Requirement: Download the Flex report

The system SHALL fetch the user's Flex Query report from Interactive Brokers using the stored token and query ID, for a statement start date that defaults to 60 days before today and can be changed by the user.

#### Scenario: Successful download

- **GIVEN** a token and query ID are saved
- **WHEN** the user starts a download
- **THEN** the system requests the statement, waits for it to be generated, retrieves it and shows the progress stages

#### Scenario: Custom start date

- **WHEN** the user sets a start date before downloading
- **THEN** the request uses that date instead of the default

### Requirement: Report Interactive Brokers errors

The system SHALL treat any non-success response from Interactive Brokers as a failed download and show the error code and message it returned.

#### Scenario: Request rejected

- **WHEN** Interactive Brokers answers the request with a status other than success
- **THEN** the download stops and the user sees the error code and message

#### Scenario: Statement still being generated

- **WHEN** Interactive Brokers reports that the statement is not ready yet
- **THEN** the system retries after a short delay, up to a fixed limit, before failing

#### Scenario: Cancelled by the user

- **WHEN** the user cancels a running download
- **THEN** no further requests are sent and nothing is saved

### Requirement: Stage the downloaded report

The system SHALL save each successfully downloaded report under `.cashier/downloads/ibkr/` in OPFS, named by date, before importing it.

#### Scenario: Report saved

- **WHEN** a download succeeds
- **THEN** the report file exists in the staging folder and is excluded from ledger export and scan

#### Scenario: Retry without downloading

- **GIVEN** an earlier download was saved but its import was abandoned
- **WHEN** the user chooses the saved report
- **THEN** the system opens the review screen from the saved file without contacting Interactive Brokers

### Requirement: Review before recording

The system SHALL pass a downloaded report to the IBKR importer review screen and SHALL NOT write any transaction to the ledger until the user confirms the import there.

#### Scenario: Download leads to review

- **WHEN** a download succeeds
- **THEN** the review screen opens with the transactions extracted from the report

#### Scenario: Unrecognized content

- **WHEN** the downloaded text is not an IBKR Flex report
- **THEN** the user sees an error and no review is opened

### Requirement: Keep credentials on the device

The system SHALL store the Flex token and query ID only in device-only settings, and SHALL NOT include them in synced settings, backups or exports, or in logs.

#### Scenario: Credentials saved

- **WHEN** the user saves the token and query ID
- **THEN** they are kept as device-only settings and absent from the exported `importer.ibkr` configuration

#### Scenario: Missing credentials

- **GIVEN** no token or query ID is saved
- **WHEN** the user opens the Download action
- **THEN** the system asks for them and does not send a request

### Requirement: Restrict the proxy to the Flex host

The system SHALL reach Interactive Brokers only through the same-origin proxy, which SHALL allow the Flex host for GET requests only.

#### Scenario: Flex host allowed

- **WHEN** the client requests a Flex URL through the proxy
- **THEN** the proxy forwards it

#### Scenario: Other methods rejected

- **WHEN** a POST or DELETE to the Flex host is sent through the proxy
- **THEN** the proxy rejects it
