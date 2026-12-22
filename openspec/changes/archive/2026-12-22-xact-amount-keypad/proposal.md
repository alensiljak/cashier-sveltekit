# Proposal

## Why

Amount entry in the transaction editor relies on the system numeric keyboard (`<input type="number">`), which causes layout jumping on mobile when the keyboard opens and closes, behaves inconsistently across platforms, and cannot express the arithmetic (quantity × price, bill splitting) that personal-finance entry frequently needs. A custom in-app keypad removes all three problems and matches the app's existing tap-to-select entry pattern (e.g. the Account field).

## What Changes

- The amount field in the inline posting editor (`PostingEditor.svelte`) and in the advanced posting editor (`/postings/editor`) becomes a read-only display field that opens a custom numeric keypad overlay when tapped, mirroring the existing Account field interaction.
- The keypad is presented as a fixed overlay (bottom sheet) that slides over content, so opening and closing it causes no layout shift.
- The keypad reuses the calculator expression logic already present in `/calculator` (digits, decimal, operators, parentheses, sign, percent), extracted into a shared component.
- The keypad accepts hardware keyboard input (digits, operators, Enter, Escape, Backspace) so desktop users can type directly.
- The posting amount is updated only when the user confirms with the accept button (or Enter); canceling (Escape, tap outside) leaves the amount unchanged. Intermediate keystrokes never touch the working-set CRDT document.
- The existing sign-flip button next to the amount field is preserved unchanged; it operates on the committed amount and is independent of the keypad.
- The "Calculator" button on the advanced posting editor page is removed, made redundant by the tap-to-open keypad.
- The `/calculator` page remains available for other flows (balance adjustments, reconcile, budget, etc.) and is refactored to reuse the extracted calculator component; those flows are not converted in this change.

## Capabilities

### New Capabilities

- `xact-editor`: how the transaction editor captures posting amounts — read-only amount display, tap-to-open keypad overlay, confirm-to-commit semantics, and hardware keyboard support.

### Modified Capabilities

None. The existing `expenses-report` spec is unaffected; no other specs exist yet.

## Impact

- `src/lib/components/PostingEditor.svelte` — amount input becomes read-only with tap-to-open overlay; sign-flip button retained.
- `src/routes/postings/editor/+page.svelte` — amount field gets the same overlay; Calculator button and its `selectionMetadata` round-trip removed.
- `src/routes/calculator/+page.svelte` — refactored to reuse the extracted calculator component; page flow and `selectionMetadata` contract unchanged for other callers.
- New shared component(s) under `src/lib/components/` for the calculator keypad and its overlay.
- `src/lib/components/XactEditor.svelte` — the `selectionType: 'amount'` branch of `handleEntitySelection` was confirmed dead (the only remaining setter is `bal-adj`, which handles its own return) and removed.
- No changes to the working-set store, CRDT sync, or data model.
