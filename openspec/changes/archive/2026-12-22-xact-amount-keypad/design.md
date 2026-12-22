# Design

## Context

- `PostingEditor.svelte` binds `<input type="number">` directly to `$xact.postings[index].amount`. The Account field in the same component is already `readonly` + `onclick` — the established tap-to-select pattern this change extends to amounts.
- `/calculator/+page.svelte` contains a complete expression calculator (digits, decimal, `+ - × ÷`, parentheses, `+/-`, `%`, backspace, clear) with a safe-ish evaluator (regex whitelist + `Function` constructor). It participates in a `selectionMetadata` round-trip: callers set `selectionType: 'amount'` + `postingIndex` + `initialValue`, navigate to `/calculator`, and the page writes the result to `selectedId` before `history.back()`.
- `/postings/editor/+page.svelte` (advanced posting editor) has its own amount input plus a Calculator button that performs this round-trip.
- Other flows (`bal-adj`, `reconcile`, `budget`, `favourites`, `forecast-settings`, account groups) also route through `/calculator` via `selectionMetadata`; their contract must not change.
- The edited transaction lives in `$xact`, a plain in-memory Svelte `Writable` (the draft). Persistence to the CRDT working-set store happens only when the user saves via the page FAB (`saveXact` serializes the draft to Beancount text and appends/updates the store).

## Goals / Non-Goals

**Goals:**

- One shared calculator implementation used by both the new keypad overlay and the existing `/calculator` page.
- Amount entry in both posting editors (inline + advanced) via tap-to-open fixed overlay with confirm-to-commit semantics.
- Full hardware keyboard support while the overlay is open.

**Non-Goals:**

- Converting the other `/calculator` callers (`bal-adj`, `reconcile`, `budget`, etc.) to the overlay — deferred to a future change.
- Changing the `selectionMetadata` contract or the `/calculator` page's external behavior.
- Any data model or working-set store changes.
- Replacing the sign-flip button; it stays as-is.

## Decisions

### 1. Extract the calculator into a shared `Calculator.svelte` component

Move the expression state machine (`currentExpression`, `displayValue`, `inputNumber`, `inputOperator`, `inputDecimal`, `toggleSign`, `inputPercent`, `backspace`, `clear`, `evaluateExpression`, `handleEquals`) and the keypad markup from `/calculator/+page.svelte` into `src/lib/components/Calculator.svelte`. The component exposes its current value/expression via bindable props and emits confirm/cancel events. Both the `/calculator` page and the new overlay consume it. Exported functions are typed via a `CalculatorHandle` type exported from a module script for `bind:this` consumers.

_Alternative considered:_ duplicating the logic in the overlay — rejected; two copies of expression-evaluation code would drift. _Also considered:_ embedding the existing page in an iframe — rejected; routing and store coupling make it fragile.

**Result-state semantics (decided with the user during implementation):** the original page's "start a new expression after a calculation" logic was buggy (after `2+3=`, typing `7` appended to the formula giving `37`; after `5=`, typing `78` kept only `8`; a prefill of `20` plus typing `5` gave `205`). The extracted component defines an explicit _result state_ (`lastExpression !== ''`, entered by a successful `=` or by a prefill): the first digit or decimal starts a fresh entry, an operator continues from the displayed result, `+/-` and `%` act on the displayed result, and backspace drops to a fresh empty entry. A leading `-` is treated as a sign, not an operator, so mid-entry sign-then-type keeps the sign. `confirm()` evaluates any pending expression first, so accepting without pressing `=` still commits the computed result. This applies to the `/calculator` page too (same component).

### 2. New `AmountKeypad.svelte` overlay component

A fixed bottom-sheet overlay (DaisyUI styling, `position: fixed`, high z-index) wrapping `Calculator.svelte` plus accept/cancel controls. Props: `initialValue`, `onConfirm(value: number)`, `onCancel()`. While open it installs a `keydown` listener mapping hardware keys to the calculator's input functions: `0-9`, `.`, `+ - * / ( ) %` → input functions; `Enter` → confirm; `Escape` → cancel; `Backspace` → backspace. `preventDefault()` on handled keys.

_Alternative considered:_ anchored popover next to the field — deferred; bottom sheet is thumb-friendly on mobile (the primary target) and trivially satisfies the no-layout-shift requirement. An anchored variant can be added later for desktop if desired.

### 3. Read-only amount field, matching the Account field pattern

In `PostingEditor.svelte` and `/postings/editor/+page.svelte`, the amount input becomes `readonly` with `cursor-pointer` and `onclick` opening the overlay — identical to the existing Account field. Local component state tracks overlay visibility; `onConfirm` assigns `$xact.postings[index].amount = value` and invokes the existing `onAmountChanged` callback. The overlay initializes from the current amount.

_Alternative considered:_ `inputmode="none"` on an editable input — rejected; a read-only field cannot accumulate half-typed states and exactly mirrors the proven Account interaction.

### 4. Commit only on confirm

The overlay keeps its expression state internally; nothing writes to `$xact` until `onConfirm` fires. Rationale: half-entered expressions (e.g. `12.5*`) must never land in the transaction draft, and the confirm/cancel interaction model requires an explicit commit point. (An earlier draft of this rationale claimed keystrokes would propagate through CRDT sync — verified wrong during review: `$xact` is an in-memory draft, persisted only on Save. The commit-only decision stands on the interaction-model grounds.)

### 5. `/postings/editor` loses its Calculator button

With the overlay on that page's amount field, the button, `openCalculator()`, and the page's `selectionMetadata` return-handling for `selectionType: 'amount'` are removed. `XactEditor.svelte`'s `case 'amount'` in `handleEntitySelection` was confirmed dead and removed (see Resolved During Implementation).

### 6. `/calculator` page keeps its external contract

The page is refactored to render the extracted `Calculator.svelte` and keeps the `selectionMetadata` round-trip contract (`initialValue` in, `selectedId` out, FAB + `history.back()`), so `bal-adj` and other callers need no changes. The calculator _semantics_ improve for the page too (result state, exact decimal math, non-finite guard) — same contract, better behavior; an earlier draft of this section claimed "byte-for-byte identical" behavior, which contradicted the semantics fix and was corrected during review.

## Risks / Trade-offs

- [Custom keypad accessibility] → buttons carry ARIA labels; the calculator display uses `aria-live`; focus moves into the overlay on open, is trapped within it (Tab cycles), and returns to the amount field on close; the amount field itself is keyboard-operable (Enter/Space opens the keypad).
- [Locale decimal separators] → the keypad emits `.`; the hardware `,` key maps to `.` as well; display formatting stays consistent with the rest of the app. Full locale-aware input is out of scope.
- [Evaluator] → replaced during review: the `Function` constructor evaluator is gone; a ~60-line recursive-descent parser over big.js decimal arithmetic evaluates the expression (no eval, no float noise, no legacy octal parsing, division by zero throws into the existing error path).
- [Overlay/page calculator divergence] → mitigated by the single extracted component; any future calculator fix lands in one place.
- [Mobile virtual keyboard appearing anyway] → read-only inputs do not trigger it; verify on iOS/Android during testing.
- [Division precision] → division results are rounded to 6 decimal places (local `.round(6)`; the global `Big.DP` is deliberately not mutated because other ledger code divides). Exact operations are unaffected.

## Migration Plan

No data migration. Rollout is code-only; rollback is reverting the change's commits. The `/calculator` page contract is unchanged, so no caller migration is needed.

## Open Questions

None remaining — the small-screen sheet sizing open question was resolved with `max-h-[85dvh]` + internal scrolling.

## Resolved During Implementation

- `XactEditor.svelte`'s `case 'amount'` was confirmed dead (the only remaining `selectionType = 'amount'` setter is `bal-adj`, which handles its own return) and removed in task 5.2.

## Review-Driven Changes (second pass)

Two independent reviews ran against the archived-first version of this change: a fresh-context subagent and an Opus review driven through the locally installed Claude Code CLI. Their findings were folded back into this change (the change was reopened before anything was committed) rather than deferred to a follow-up. Product decisions were made with the user:

- **Empty entry confirms as blank** (`null` → `amount = undefined`), restoring auto-balance semantics and giving a clear path (AC then OK). Explicit `0` still commits zero. On the standalone `/calculator` page an empty confirm is rejected as invalid (blank is meaningless for e.g. balance adjustment).
- **Backspace edits digit-by-digit** in result state (prefill or completed result) instead of wiping to empty.
- **Exact decimal math via big.js** (already a dependency, already used by `XactEditor`/`AssetAllocation`/ibkr importers): recursive-descent parser replaces `new Function`; `+`/`-`/`×` exact, division rounded to 6 dp; non-finite results and division by zero route to the invalid-entry error path; legacy octal parsing (`5+010`) eliminated.
- **Enter always confirms** while the overlay is open (except on the Cancel button, where it cancels) — fixes the focused-button re-activation bug; Space keeps native button activation; Ctrl/Meta/Alt combos are ignored so browser shortcuts work.
- **Focus trap + small-screen handling**: Tab cycles within the overlay; the sheet is `max-h-[85dvh]` with internal scrolling.
- **Amount field is keyboard-operable** (Enter/Space opens the keypad) and `readonly` is asserted in tests.
- **Sign-flip on a blank amount is a no-op** (previously turned auto-balance postings into explicit zeros).
- Spec wording corrected: confirm writes the in-memory transaction _draft_ (persistence happens on Save), not the "stored transaction"; covered surfaces are named (inline editor used by `/tx` and `/scx-editor`, plus `/postings/editor`); cost/price fields explicitly out of scope.
