# Spec Delta

## Purpose

Defines how the transaction editor captures posting amounts: a read-only amount display that opens an in-app numeric keypad overlay on tap, commits only on explicit confirmation, and supports both touch and hardware keyboard input without layout shifts.

## ADDED Requirements

### Requirement: Amount field opens keypad instead of system keyboard
The posting amount field in the transaction editor SHALL be read-only and SHALL open the in-app numeric keypad when tapped, rather than invoking the system on-screen keyboard.

#### Scenario: Tap amount field
- **WHEN** the user taps the amount field of a posting
- **THEN** the numeric keypad overlay opens and the system keyboard does not appear

#### Scenario: Field displays committed value
- **WHEN** the keypad is closed
- **THEN** the amount field shows the last committed amount for that posting

### Requirement: Keypad overlay does not shift layout
The keypad SHALL be presented as a fixed overlay on top of the editor content, so opening and closing it SHALL NOT change the position or size of any editor element.

#### Scenario: Open and close without reflow
- **WHEN** the user opens and then closes the keypad
- **THEN** all editor content remains in the same position before, during, and after

### Requirement: Amount commits only on confirmation
The posting amount SHALL be updated only when the user confirms the keypad entry with the accept control; canceling SHALL leave the amount unchanged, and intermediate keystrokes SHALL NOT modify the stored transaction.

#### Scenario: Confirm commits the value
- **WHEN** the user enters digits and presses the accept control
- **THEN** the posting amount is set to the entered value and the keypad closes

#### Scenario: Cancel discards the entry
- **WHEN** the user enters digits and then cancels (Escape or tapping outside the keypad)
- **THEN** the posting amount retains its previous value and the keypad closes

#### Scenario: Intermediate keystrokes do not touch the working set
- **WHEN** the user types a multi-key expression such as `12.5*3` before confirming
- **THEN** the stored transaction is not modified until the accept control is pressed

### Requirement: Keypad opens with the current amount
The keypad SHALL initialize its entry from the posting's current amount when opened.

#### Scenario: Edit existing amount
- **WHEN** the user opens the keypad on a posting that already has an amount
- **THEN** the keypad display starts from that amount so it can be edited

### Requirement: Hardware keyboard input
While the keypad is open, the system SHALL accept hardware keyboard input for digits, decimal point, operators, Enter (confirm), Escape (cancel), and Backspace.

#### Scenario: Type on physical keyboard
- **WHEN** the keypad is open and the user types `42.5` on a physical keyboard and presses Enter
- **THEN** the posting amount is set to 42.5 and the keypad closes

#### Scenario: Escape cancels
- **WHEN** the keypad is open and the user presses Escape
- **THEN** the keypad closes without changing the amount

### Requirement: Arithmetic expressions
The keypad SHALL support entering arithmetic expressions (addition, subtraction, multiplication, division, parentheses) and SHALL commit the evaluated result on confirmation.

#### Scenario: Expression evaluation
- **WHEN** the user enters `12.50*3` and confirms
- **THEN** the posting amount is set to 37.50

### Requirement: Sign flip remains available
The transaction editor SHALL keep a dedicated control that flips the sign of the committed posting amount, independent of the keypad.

#### Scenario: Flip sign with keypad closed
- **WHEN** the user presses the sign-flip control while the keypad is closed
- **THEN** the posting amount is multiplied by -1
