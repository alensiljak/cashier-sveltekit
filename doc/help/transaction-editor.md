# Journal Entry

This screen is used for creating a new transaction or editing an existing one.

## Top fields

- **Date** — shown formatted; tap it to open the native date picker, or use the arrows on either side to shift by one day.
- **Payee** — read-only; tapping it opens [Payees](/help/payees) in selection mode so you can pick an existing payee (or type a new one).
- **Note** — a free-text field.

## Status flags

Two buttons mark the transaction's Beancount flag:

- **!** — incomplete / needs review.
- **\*** — complete. Disabled while any posting has no account set.

If a posting is missing its account, a "Has uncategorized postings" notice appears and the flag is forced to `!`. If the postings for a currency don't sum to zero, an "unbalanced" notice appears next to the flags.

While the full ledger is loaded, every posting's account is also checked against the accounts open in your book. If an account is not open — because it was renamed or moved in the ledger, closed, or never opened — a warning appears next to the flags (and in the toolbar indicator), naming the account and suggesting the closest matching open account when one is similar enough. The warning is informational: saving is not blocked, since a brand-new account may be intentional.

## Postings

The Postings panel shows a running sum of all posting amounts, for a quick balance check.

Above the posting list:

- **+** — adds a new, empty posting.
- **Reorder** (up/down arrows) — opens a drag-to-reorder screen for the postings; confirm with the checkmark button.
- **Delete** (trash) — opens a screen listing postings with a delete button on each (asks for confirmation).

Each posting row has:

- **Account** — read-only; tapping it opens [Accounts](/help/accounts) in selection mode. The posting's currency is set from the account's balance currency when the account exists in your ledger; when the account is missing (or the lookup fails), the posting keeps its existing currency, falling back to the book's default currency when blank.
- A pencil button that opens an advanced editor for cost and price/lot details.
- A sign-toggle button (+/-) that flips the amount's sign.
- **Amount** — read-only; tapping it (or pressing Enter/Space while it is focused) opens an in-app keypad overlay to enter or compute the value. Confirm with OK or Enter to commit; cancel with Escape, the Cancel button, or by tapping outside. Confirming an empty entry clears the amount back to blank (auto-balance).
- **Currency** — automatically uppercased as you type.

## Metadata

**Metadata >** (next to the status flags) toggles a panel listing the transaction's Beancount `key: value` metadata, such as an `isin` tag used for yield calculations; it shows the entry count once any are set. In the panel, edit an existing key or value directly, remove one with the trash button, or add a new pair with **Add entry**. Values are always saved as text (quoted strings); entries with an empty key are dropped on save.

## Saving

Tap the checkmark button (bottom-right) to save the transaction and return to the previous screen. The transaction does **not** need to balance to zero to save — the unbalanced notice is informational only.

Use the toolbar menu (⋮) **Validate** item to check for missing accounts, unbalanced amounts, syntax errors, and accounts that don't exist in your full ledger; results are shown in a dialog.
