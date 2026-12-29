# Quick Entry

Type a description and Quick Entry does two things at once:

1. **Parses it into a new transaction.** Amount, currency, payee, narration, and a
   guessed expense/income account are extracted and shown as a "Suggested new transaction"
   at the top. Anything it had to guess (e.g. the counter-account) is flagged with
   `!` and the suggestion is marked **needs review**; tap it to open the result in
   the editor with today's date, ready to adjust and save. The payee is matched
   against the payees in your book (a misheard "Reve" finds "Rewe") and the accounts come from
   that payee's history. A payee used for several accounts (Lidl for groceries and electricity)
   is resolved by what you said — "for electricity" picks the electricity account — and
   otherwise by how often and how recently each was used. When no account is clearly ahead,
   tappable alternatives appear under the suggestion and it stays marked **needs review**.
   Anything still unresolved is refined from your most frequently matching past transactions.
2. **Searches your existing transactions** for reuse as a template — see below.

## Wording

Beancount splits a transaction description in two: the **payee** is _who_ you paid, the
**narration** is _what_ you paid for. Quick Entry follows the same split:

- **at / to / @ <name>** names the payee — "10 euros for tickets **at Brumby's**" →
  payee _Brumby's_, narration _tickets_.
- **for <thing>** names the narration, never the payee, whenever a payee is given
  elsewhere in the phrase.
- With no "at/to", a "for" phrase becomes the payee instead ("10 euros for Decathlon"),
  unless it only names a spending category ("12 euros for groceries") — then it stays
  the narration and the payee is left for you to fill in.
- Leading articles are dropped, so "at the pharmacy" gives the payee _Pharmacy_.
- Transfers ("transferred 100 from checking to savings") get no payee at all — both
  sides are your own accounts.

Try phrases like "10 euros for tickets at Brumby's" or "Received 500 euros salary".

## Voice mode

The menu (⋮) has a **Voice mode** switch. When on, a microphone button appears beside the text box and your speech is transcribed into it. Engine, language and API key are under **Speech settings** — see [Speech Settings](/help/voice-entry).

## Search

Type at least 2 characters to search payee, narration, and account text (partial matches count). Matching transactions appear below the suggestion, most recent first, deduplicated by payee/narration/accounts — 10 at a time, with **Show More** for further results.

Tap a result to use it as a template: a new transaction opens in the editor with today's date and the same payee, narration, flag, and postings, ready to adjust and save. The clone preserves the original's postings in detail:

- each posting keeps its own **amount and currency** (a mixed-currency transaction stays mixed),
- **`@` price and `{}` cost annotations are carried over**, and the postings stay in their original order,
- exactly one amount is left **blank so the ledger auto-balances it**: the last plain posting (one without a price or cost annotation). An annotated posting never loses its amount; when every posting is annotated, nothing is blanked.

Known limitations of cloning: a `@@` total price clones as the equivalent per-unit `@` price (the total flag is not recoverable), and cost dates are not cloned. A source leg whose amount was elided and absorbs several currencies (the engine splits it into one row per currency) clones back as a single blank posting that re-balances the same way. If the full posting fetch fails, the clone falls back to the postings shown in the search result and warns that annotations may be missing.

## Starting from scratch

When the search box is empty, three buttons appear under the examples:

- **Blank transaction** — opens an empty transaction in the editor.
- **Buy** — opens the guided [Buy trade form](/help/tx-buy) for entering a security purchase.
- **Note** — opens a quick note entry.

## Show Query

The toolbar menu (⋮) has a **Show Query** item that displays the BQL query behind your last search, with a button to copy it — useful for troubleshooting unexpected results.
