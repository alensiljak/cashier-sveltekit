# xact-editor Specification

## Purpose

Defines how the transaction editor captures posting amounts: a read-only amount display that opens an in-app numeric keypad overlay on tap, commits only on explicit confirmation to the in-memory transaction draft, uses exact decimal arithmetic, and supports both touch and hardware keyboard input without layout shifts.

## Requirements

### Requirement: Amount field opens keypad instead of system keyboard

The posting amount field in the transaction editor SHALL be read-only and SHALL open the in-app numeric keypad when tapped or activated from the keyboard, rather than invoking the system on-screen keyboard. This covers the main posting amount in the inline posting editor (used by `/tx` and `/scx-editor`) and in the advanced posting editor (`/postings/editor`); cost and price annotation fields are out of scope for this capability.

#### Scenario: Tap amount field

- **WHEN** the user taps the amount field of a posting
- **THEN** the numeric keypad overlay opens and the system keyboard does not appear

#### Scenario: Keyboard activation

- **WHEN** the amount field has focus and the user presses Enter or Space
- **THEN** the numeric keypad overlay opens

#### Scenario: Field displays committed value

- **WHEN** the keypad is closed
- **THEN** the amount field shows the last committed amount for that posting, or is blank when the amount is blank

### Requirement: Keypad overlay does not shift layout

The keypad SHALL be presented as a fixed overlay on top of the editor content, so opening and closing it SHALL NOT change the position or size of any editor element.

#### Scenario: Open and close without reflow

- **WHEN** the user opens and then closes the keypad
- **THEN** all editor content remains in the same position before, during, and after

#### Scenario: Short viewport

- **WHEN** the viewport is shorter than the keypad sheet
- **THEN** the sheet scrolls internally and the editor content behind it does not move

### Requirement: Amount commits only on confirmation

Via the keypad, the posting amount in the transaction draft SHALL be updated only when the user confirms the entry with the accept control or Enter; canceling SHALL leave the amount unchanged, and intermediate keystrokes SHALL NOT modify the draft. (The dedicated sign-flip control writes the amount directly and is not a keypad path.)

#### Scenario: Confirm commits the value

- **WHEN** the user enters digits and presses the accept control
- **THEN** the posting amount is set to the entered value and the keypad closes

#### Scenario: Cancel discards the entry

- **WHEN** the user enters digits and then cancels (Escape, the Cancel button, or tapping outside the keypad)
- **THEN** the posting amount retains its previous value and the keypad closes

#### Scenario: Intermediate keystrokes do not touch the draft

- **WHEN** the user types a multi-key expression such as `12.5*3` before confirming
- **THEN** the transaction draft is not modified until the accept control is pressed

#### Scenario: Empty entry commits blank

- **WHEN** the user confirms with an empty entry (for example AC then OK)
- **THEN** the posting amount is cleared to blank, restoring auto-balance semantics

#### Scenario: Invalid expression

- **WHEN** the entry cannot be evaluated (for example `12+` or unbalanced parentheses)
- **THEN** an error is shown, the keypad stays open, and the amount is unchanged

#### Scenario: Non-finite result

- **WHEN** the evaluated result is not a finite number (for example `5÷0`)
- **THEN** it is treated as an invalid entry: an error is shown, the keypad stays open, and the amount is unchanged

### Requirement: Keypad opens with the current amount

The keypad SHALL initialize its entry from the posting's current amount when opened.

#### Scenario: Edit existing amount

- **WHEN** the user opens the keypad on a posting that already has an amount
- **THEN** the keypad display starts from that amount so it can be edited

#### Scenario: Typing replaces the prefilled value

- **WHEN** the keypad is open with a prefilled amount and the user types a digit
- **THEN** the entry starts fresh from that digit instead of appending to the prefill

#### Scenario: Operator continues from the prefilled value

- **WHEN** the keypad is open with a prefilled amount and the user presses an operator
- **THEN** the expression continues from the prefilled amount

#### Scenario: Backspace edits the prefill digit-by-digit

- **WHEN** the keypad is open with a prefilled amount and the user presses Backspace
- **THEN** the last character of the displayed entry is deleted, one character at a time

### Requirement: Hardware keyboard input

While the keypad is open, the system SHALL accept hardware keyboard input for digits, decimal point (`.` and `,`), operators (`+ - * / ( ) %`), Enter (confirm), Escape (cancel), and Backspace. A leading `-` on an empty entry SHALL start a negative entry. Key presses combined with Ctrl, Meta, or Alt SHALL be ignored so browser shortcuts keep working.

#### Scenario: Type on physical keyboard

- **WHEN** the keypad is open and the user types `42.5` on a physical keyboard and presses Enter
- **THEN** the posting amount is set to 42.5 and the keypad closes

#### Scenario: Escape cancels

- **WHEN** the keypad is open and the user presses Escape
- **THEN** the keypad closes without changing the amount

#### Scenario: Enter confirms regardless of button focus

- **WHEN** a keypad digit or operator button has focus and the user presses Enter
- **THEN** the entry is confirmed (only the Cancel button keeps its native Enter behavior, which cancels)

#### Scenario: Leading minus starts a negative entry

- **WHEN** the entry is empty and the user presses `-`
- **THEN** a negative entry is started and subsequent digits build a negative number

#### Scenario: Modifier combinations are ignored

- **WHEN** the user presses a key together with Ctrl, Meta, or Alt while the keypad is open
- **THEN** the keypad does not treat it as input

### Requirement: Arithmetic expressions with exact decimal math

The keypad SHALL support digit entry, decimal point, addition, subtraction, multiplication, division, parentheses, sign toggle (`+/-`), percent (`%`, divides the current number by 100), clear (AC), backspace, and equals (`=`), and SHALL commit the evaluated result on confirmation. Evaluation SHALL use exact decimal arithmetic, with division results rounded to 6 decimal places.

#### Scenario: Expression evaluation

- **WHEN** the user enters `12.50*3` and confirms
- **THEN** the posting amount is numerically equal to 37.5

#### Scenario: No floating-point noise

- **WHEN** the user enters `0.1+0.2` and confirms
- **THEN** the posting amount is numerically equal to 0.3

#### Scenario: Division precision

- **WHEN** the user enters `10÷3` and confirms
- **THEN** the posting amount is 3.333333 (rounded to 6 decimal places)

#### Scenario: Percent

- **WHEN** the user enters `200` and presses `%`
- **THEN** the entry becomes 2

### Requirement: Result state after a completed calculation

After a calculation has been completed with equals, the first digit typed SHALL start a fresh entry and an operator SHALL continue the calculation from the displayed result.

#### Scenario: Result state after equals

- **WHEN** a calculation has completed and the user types a digit
- **THEN** a fresh entry starts from that digit

#### Scenario: Operator continues from a completed result

- **WHEN** a calculation has completed and the user presses an operator
- **THEN** the expression continues from the displayed result

### Requirement: Sign flip remains available

The transaction editor SHALL keep a dedicated control that flips the sign of the committed posting amount, independent of the keypad. On a blank amount the control SHALL do nothing.

#### Scenario: Flip sign with keypad closed

- **WHEN** the user presses the sign-flip control while the keypad is closed and the amount is set
- **THEN** the posting amount is multiplied by -1

#### Scenario: Flip sign on a blank amount

- **WHEN** the user presses the sign-flip control while the posting amount is blank
- **THEN** nothing changes (the amount stays blank for auto-balance)

### Requirement: Keypad accessibility

The keypad overlay SHALL behave as a modal dialog: focus SHALL move into the overlay when it opens and return to the amount field when it closes, focus SHALL stay trapped within the overlay while it is open, the entry display SHALL be announced to screen readers, and all keypad controls SHALL have accessible names.

#### Scenario: Focus moves in and out

- **WHEN** the keypad opens and later closes
- **THEN** focus is inside the overlay while open and back on the amount field after close

#### Scenario: Focus is trapped

- **WHEN** the user presses Tab repeatedly while the keypad is open
- **THEN** focus cycles through the overlay's controls and never reaches the editor content behind it

#### Scenario: Display is announced

- **WHEN** the entry display changes while the keypad is open
- **THEN** screen readers announce the new value (the display is a live region)

### Requirement: Account selection assigns posting currency

When the user picks an account for a posting, the posting's currency SHALL be set from that account's declared balance currency when the account exists in the ledger. When the account does not exist in the ledger or the lookup fails, the posting SHALL keep its existing currency when it is non-empty, and SHALL fall back to the book's default currency when its currency is empty — whether unset or an empty string. A missing account SHALL NOT overwrite an existing currency with the default.

#### Scenario: Account with known balance currency

- **WHEN** the user picks an account that exists in the ledger whose balance is in EUR
- **THEN** the posting's currency is set to EUR

#### Scenario: Missing account, posting currency empty

- **WHEN** the user picks an account that does not exist in the ledger and the posting's currency is blank or unset
- **THEN** the posting's currency is set to the book's default currency

#### Scenario: Missing account, posting currency already set

- **WHEN** the user picks an account that does not exist in the ledger and the posting already has a currency
- **THEN** the posting keeps its existing currency

#### Scenario: Lookup error, posting currency already set

- **WHEN** the account lookup fails with an error and the posting already has a currency
- **THEN** the posting keeps its existing currency
