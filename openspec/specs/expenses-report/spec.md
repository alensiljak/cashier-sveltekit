# expenses-report Specification

## Purpose

Defines how the Expenses report presents spending as a donut chart: readable labels on touch devices, hierarchical drill-down by account, a bounded number of slices, and the reporting periods it offers.

## Requirements

### Requirement: Slice names and values are visible without hover

The donut view SHALL show each slice's name, amount and percentage of the total without requiring pointer hover.

#### Scenario: Legend lists every slice

- **WHEN** the donut is shown in legend mode
- **THEN** each slice has a row with its color, name, amount and percentage

#### Scenario: Ring labels mode

- **WHEN** the donut is shown in ring-label mode
- **THEN** slice names are displayed around the ring, and slices too small to label legibly are not labelled

### Requirement: Donut shows the period total

The donut SHALL display the total of the visible slices, with the report currency, in its center.

#### Scenario: Total reflects the current view

- **WHEN** the user drills into a category
- **THEN** the center total shows that category's total for the selected period

### Requirement: Slices aggregate by account level

The donut SHALL aggregate expenses at the second account level by default (for example `Expenses:Food`), and SHALL let the user switch to showing individual accounts.

#### Scenario: Default level

- **WHEN** the report opens
- **THEN** slices represent second-level accounts, each with the sum of its sub-accounts

#### Scenario: Individual accounts

- **WHEN** the user switches the depth to all accounts
- **THEN** slices represent individual leaf accounts

### Requirement: Drill-down by tapping a slice

Selecting a slice that has sub-accounts SHALL show that slice's children as the donut, with a breadcrumb for navigating back up. Selecting a slice with no sub-accounts SHALL open the transaction search for that account and period.

#### Scenario: Drill into a category

- **WHEN** the user taps the "Food" slice and it has sub-accounts
- **THEN** the donut shows Food's sub-accounts and the breadcrumb shows `Expenses > Food`

#### Scenario: Leaf account

- **WHEN** the user taps a slice with no sub-accounts
- **THEN** the transaction search opens filtered to that account and the selected period

#### Scenario: Breadcrumb navigation

- **WHEN** the user taps a parent entry in the breadcrumb
- **THEN** the donut shows that level again

### Requirement: Drill position and period survive navigation

The drill path and the selected period SHALL be stored in the page URL so that browser Back steps up one drill level and restores the same period.

#### Scenario: Back from a drill-down

- **GIVEN** the user selected the Quarter period and drilled into "Food"
- **WHEN** the user navigates Back
- **THEN** the donut shows the previous level with the Quarter period still selected

#### Scenario: Returning from transaction search

- **WHEN** the user returns from the transaction search opened from a slice
- **THEN** the report shows the same drill level and period as before

### Requirement: "Other" appears only when the donut is full

The donut SHALL show at most a fixed maximum number of slices. When a level has no more children than the maximum, all SHALL be shown individually and no "Other" slice SHALL appear. When it has more, the smallest SHALL be grouped into one "Other" slice so the total shown equals the maximum.

#### Scenario: Few items

- **GIVEN** a level has two children, with 98% and 2% of the total
- **THEN** both are shown as slices and there is no "Other" slice

#### Scenario: Many items

- **GIVEN** a level has more children than the maximum
- **THEN** the largest are shown individually and the rest are grouped into "Other"

### Requirement: "Other" can be drilled into

Selecting the "Other" slice SHALL show the accounts grouped into it, applying the same maximum-slice rule to them, and the breadcrumb SHALL indicate the user is inside "Other".

#### Scenario: Reveal grouped accounts

- **WHEN** the user taps "Other"
- **THEN** the donut shows the grouped accounts and the breadcrumb ends with `Other`

#### Scenario: Other relative to the current level

- **GIVEN** the user has drilled into "Food"
- **THEN** "Other" grouping applies to Food's children and is sized relative to Food's total

### Requirement: Transactions for everything listed

The donut view SHALL offer a Transactions action that opens the transaction search for all accounts listed at the current level, including those grouped into "Other", and the selected period.

#### Scenario: Top level

- **WHEN** the user taps Transactions with no category drilled into
- **THEN** the transaction search opens for all listed expense accounts and the selected period

#### Scenario: Drilled into a category

- **GIVEN** the user has drilled into "Food"
- **WHEN** the user taps Transactions
- **THEN** the transaction search shows only transactions for Food's accounts

### Requirement: Period choices for the Expenses report

The Expenses report SHALL offer Day, Week, Month, Quarter, Year and Custom periods, and the rolling 3-month and 12-month periods. A Week SHALL run Monday to Sunday and a Quarter SHALL be a calendar quarter. Earlier and later navigation SHALL step by one unit of the selected period and SHALL NOT go into the future.

#### Scenario: Week period

- **WHEN** the user selects Week on a Wednesday
- **THEN** the report covers that week's Monday through Sunday

#### Scenario: Quarter period

- **WHEN** the user selects Quarter in May
- **THEN** the report covers April 1 through June 30

#### Scenario: Switching periods keeps the position in time

- **GIVEN** the user is viewing March of last year
- **WHEN** the user selects Quarter
- **THEN** the report covers the quarter containing that March

#### Scenario: Other reports unchanged

- **WHEN** the user opens Expense Trend or Cash Flow
- **THEN** their period choices are the same as before this change
