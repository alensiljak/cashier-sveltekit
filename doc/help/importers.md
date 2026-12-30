# Importers

Importers turn a bank statement (a CSV export) into transactions, so you no longer have to enter every card payment by hand. Nothing is written until you accept the reviewed list, and transactions you already entered are recognised and left alone.

The idea: enter by hand only what you would otherwise forget (a rare purchase, a split), and let the import fill in the routine ones. If you entered a purchase yourself, the import finds it and marks it as a **Match** instead of adding it twice.

## The flow

1. **Importers** (Data menu) lists the supported formats. **Edit** the importer's settings once: at least the bank account the file belongs to.
2. Tap **Import file** and choose the CSV. The format is recognised from the file's content, so the file name doesn't matter.
3. The **review** screen lists every transaction in the file, exactly as it would be saved. Rows that already exist are marked **Match** and unticked.
4. Tick what you want, fix payees and accounts with rules (below), then tap **Accept**. The ticked transactions are added to the working set in one batch and the journal opens.

**Cancel** discards the review and writes nothing. The review survives leaving the page (to edit a rule, or to look at something in the journal) and reloading it, and is cleared when you accept or cancel.

## The review screen

- **Checkbox** — whether the row will be imported. Rows that match a recorded transaction start unticked; everything else starts ticked.
- **Match ›** — appears on rows that match a recorded transaction. Tap it to see the recorded transaction in full, including its postings, so you can check the match is right.
- **Details ›** — what the bank sent and what the rules did: the original payee, payment reference, value date, original amount and exchange rate for foreign-currency payments, the ISIN for distributions, and which rules changed the payee or account. None of this is saved on the transaction.
- **Apply rules** — turn off to see the raw records, as the bank sent them. Turn on again to bring the rules back.
- **In the book, not in this file** — below the rows, lists recorded transactions for the account that fall within the file's dates but match no row: possible duplicates, wrong-account entries or things that have not cleared. Its **Reconcile** button opens [Reconcile Account](/help/reconcile) for the file's account, dated at the file's last transaction. The statement's closing balance is still entered by hand, as the N26 file has none.
- **Unmatched only** — hides the rows that match a recorded transaction, so you see just what is new.
- A **⚠** on a row means it is still on the placeholder account (`Expenses:Uncategorized`) and is flagged `!` for review.

## What gets saved

Plain transactions, nothing extra:

- the date (the bank's booking date, see below), the payee, the payment reference as the narration, and two postings — the receiving account first;
- the `!` flag while the account is still the placeholder, `*` once a rule has given it a real account;
- for distributions only, an `isin` tag on the transaction, so reports can link it to the security.

Anything else the bank provides is shown in Details and then dropped. Import the same file again if you ever want to look at it.

## Dates

A bank statement has two dates besides the day you actually paid:

- **Booking date** — when the bank posted the transaction to your account. This is the date the importer saves.
- **Value date** — the date from which the amount counts for your balance and interest. For card payments it is usually the day the payment was processed, and it is often a day earlier than the booking date, or the same.

Both lag the real purchase, especially over a weekend: you pay on Friday, the value date is Saturday, the booking date is Sunday. That is why matching allows a few days of slack.

## Finding duplicates

A statement row **matches** a recorded transaction when:

- it touches the same account with the **same amount and currency**, and
- the dates are within **3 days** of each other.

Some details:

- Matching is one-to-one: a recorded transaction can absorb only one row, and the closest date is paired first. Two identical purchases on the same day only both match if both are already recorded.
- The payee never decides whether something is a duplicate, only which of several equal candidates a row pairs with. So "Ikea" matches "IKEA WIEN NORD".
- The other account of a transaction is ignored, because that is what you change later.
- Recorded transactions include both your Beancount files and the working set.

What it cannot do: match one recorded transaction against several statement rows. If you entered a single €11.31 purchase that the bank shows as €9.38 plus €1.93, neither row matches. Delete your entry and import the two rows, or split your entry into two transactions. Do not use one transaction with two postings on the bank account.

## Rules

Rules set the **payee** and the **account** of imported rows. One ordered list per importer:

```json
{ "match": "hofer", "payee": "Hofer", "account": "Expenses:Groceries" }
```

- `match` is a case-insensitive regular expression, tested against the original payee and the payment reference. Shorten it to cover more (`hofer` covers `Hofer Dankt`).
- `payee` and `account` are both optional; a rule can set either or both. `"disabled": true` keeps a rule in the list but ignores it.
- **For each field, the first enabled matching rule that sets it wins.** Put specific rules above general ones. A rule that sets only the payee does not stop a later rule from setting the account.
- Rules match the original names from the bank, not the rewritten payee. So `Lidl DANKT` can be groceries and `Lidl Oesterreich GmbH` electricity, even if both are renamed to `Lidl`.
- Rules apply to distributions too. Use this to send a bond fund to an interest account: `{ "match": "VUCP\\.AS", "account": "Income:Investment:Interest:N26" }`.

**Creating and changing rules:**

- On the review screen, open a row's **Details** and tap **New rule…**. The pattern is prefilled from the row; the page shows how many rows in the file it would match. If a rule already changed the row, its **Edit rule #N** button is shown too.
- **Importers → Rules (N)** lists all rules: drag to reorder (saved when you drop), tap to edit, trash icon to delete, **+** to add a blank one.
- New rules go to the **top** of the list, so they win over older ones.
- After saving, the review is rebuilt with the new rules. Your ticks, and which panes were open, stay as they were.

## Distributions

Cash dividends and interest from an investment account are recognised by the ISIN in the payment reference.

- The ISIN is mapped to the commodity symbol from the `isin` metadata on your commodity directives; the `symbols` list in the settings overrides it. A dual-listed ISIN (several book symbols) resolves to the listing the book actually holds; when the holdings do not decide, the first candidate is booked, flagged `!` with a warning.
- The payee comes from `distributionPayee` (default `{symbol} distribution`), the account from `distributionAccount`. Left empty, the account falls back to the common default (Settings → Investment account defaults, see below), then to the importer's built-in default (N26: `Income:Dividends:{symbol}`). The account template does not have to contain `{symbol}` — the `isin` tag on the transaction identifies the security.
- The old settings keys `isinToSymbol`, `dividendAccount` and `dividendPayee` are deprecated: a saved config holding them is migrated to `symbols`, `distributionAccount` and `distributionPayee` on load.
- The card statement does not say if the payer paid in another currency. If the payment was converted, the original amount only exists in your broker's report.

## Interactive Brokers: download the Flex report

Once the IBKR importer is configured, its card has a **Download** button that fetches the Flex Query report for you, instead of saving the XML file by hand.

1. In IBKR Account Management, create a Flex Web Service **token** and a Flex Query (output format **XML**, dates as `yyyy-MM-dd`). Note the token and the query ID.
2. Tap **Download**, paste the token and query ID, choose the **From** date (the default is 60 days back) and tap **Download and review**. Cashier asks IBKR for the report, waits while IBKR prepares it, and opens it on the review screen. Nothing is recorded until you confirm the import there.
3. The token and query ID are stored **on this device only** — never synced or exported in plain text; a [Backup](/help/backup) holds them only in its encrypted credentials. **Forget credentials** removes them. You can revoke the token in IBKR Account Management at any time.
4. Each downloaded report is kept on this device (the last 10). If an import fails or you leave the review, pick the saved report under **Saved reports** to review it again without asking IBKR.
5. If IBKR refuses the request, its error code and message are shown. Flex limits how often reports may be requested; use the saved reports instead of downloading again.

## Scalable Capital (MCP)

The Scalable Capital importer is not file-based: it reads your account live from Scalable's MCP endpoint (`https://mcp.scalable.capital/mcp`).

1. Make sure MCP access (**Agentic Investing**) is enabled for your Scalable account in the Scalable app/web under **Profile → Settings → Security**.
2. A PWA cannot complete Scalable's OAuth login by itself (no localhost redirect), so the login runs on your computer: on the importer's card, tap **Configure**, then **Show the Python script** → **Copy script**. Save it as `scalable_token.py` and run it — `python3 scalable_token.py` (or `uv run scalable_token.py`). It opens Scalable's login and consent page ("Connect Cashier to Scalable MCP?") in your browser; log in and approve, and the script prints the tokens as JSON. Paste that JSON into the form and tap **Save tokens**. Cashier stores the tokens **on this device only** — they are never synced and never in the shared settings; a [Backup](/help/backup) holds them only in its encrypted credentials, if you choose that. **Disconnect** removes them. Expired access tokens are refreshed automatically via the stored refresh token; when the refresh token expires too, run the script again and paste the new JSON.
3. If your account has several broker portfolios, pick the one to read.
4. Once configured, the card's **View data** button opens the Scalable view: total value, performance by timeframe, cash and buying power, holdings with gains, and the transaction list (tap a row for its details, **Load more** to page through).
5. **Booking distributions.** A settled distribution row (tap it to expand) offers **Match** and **Create** in its details panel. **Match** searches your recorded transactions — book files and working set — for the same distribution: exactly by the Scalable transaction id stamped on transactions created here, then loosely by ISIN, amount and date (±3 days) on the cash account. A matched row shows an **Already recorded** badge — tap it to see the full transaction — and no Create. **Create** re-checks the match first (an exact match blocks the create; a loose match warns but proceeds), then maps the record to a transaction — cash account credited, income account debited, payee from the template, `isin` and `scalable-id` metadata saved — and opens it in the [transaction editor](/help/transaction-editor) pre-filled; nothing is written until you confirm there. Pending rows, cancellations and trades stay view-only. The accounts come from the importer's **Accounts** settings (cash account, distribution account, optional interest account for commodities tagged `distribution: interest`, payee template; account templates fill `{broker}`, `{currency}` and `{symbol}`, the payee fills `{symbol}`). An unknown ISIN falls back to the ISIN as symbol, flags the transaction `!` and warns; a dual-listed ISIN resolves to the listing the book holds, else it is booked under the first book symbol, flagged `!` and warned (choose another via the `symbols` overrides in the settings JSON); a record without an ISIN or currency is skipped with a warning. Tax details, when present, are not booked — the transaction is flagged `!` and a warning is shown. If the book context cannot be read, Match and Create stay disabled until the next refresh.

## Enable Banking

The Enable Banking importer is not file-based either: it reads your bank accounts live through the [Enable Banking](https://enablebanking.com) API (`https://api.enablebanking.com`, open banking aggregator for European banks).

1. Register an application in the Enable Banking Control Panel (choose the **Sandbox** environment for testing — sandbox apps are activated automatically). In the app's settings, whitelist the redirect URL Cashier shows on the importer's card (it ends in `/importers/enable-banking/callback`; whitelist both the deployed site's and `http://localhost:5173/...` for local development). Download the private key file (`<app-id>.pem`).
2. On the importer's card, tap **Configure** and paste the **application ID** (the UUID of the app) and the **private key PEM**. Tap **Save credentials** — Cashier verifies them against the API. Every API request is a JWT signed in your browser with that key; the key is stored **on this device only** — never synced, and in a [Backup](/help/backup) only in its encrypted credentials. (Enable Banking advises keeping private keys out of client apps; for your own app on your own device this is the same trust level as the other credentials stored here.) **Disconnect** revokes the connected sessions and deletes the credentials; if a consent cannot be revoked, that session and the credentials are kept so you can retry.
3. Pick a **bank (ASPSP)** — in the sandbox, the _Mock ASPSP_ needs no login — and tap **Connect**. You are redirected to Enable Banking and the bank to grant access, then returned to Cashier automatically; the connected bank appears in the list. **Check status** refreshes a session, **Remove** revokes it. If revoking fails, **Forget locally** appears: it deletes the session from this device only, without revoking the consent. A started connection must be completed within one hour.
4. Once configured, the card's **View data** button opens the Enable Banking view: connected banks, their accounts with balances, and per-account transactions (date range, search, **Load more** pages, tap a row for the raw record). Banks limit how often data may be read, so balances are kept on the device with the time they were fetched; the **Refresh** button in the toolbar updates statuses, balances and transactions.

## Settings

**Edit** on an importer's card shows its settings as JSON (Scalable Capital, N26 and Enable Banking edit in a form; IBKR has its own configuration page with a form). **Load defaults** puts the template back. **Reset** deletes the importer's settings, including its rules — for Scalable Capital it also clears the stored tokens, for Enable Banking the app credentials and connected sessions. Settings are stored with the other app settings, so they are part of the settings sync between devices and of a [backup](/help/backup); credentials like the Scalable tokens and the Enable Banking private key are not synced, and a backup holds them only in its encrypted credentials.

**Investment account defaults** (on the Settings page) holds the common account templates every importer shares — cash, distribution, interest, withholding tax and further roles. An importer's own account setting wins; when it is empty, the common default applies, then the importer's built-in default. The templates fill `{broker}`, `{currency}` and `{symbol}`; a resolved account that is not open in the book is flagged red so you can pick an existing one.

| Key                                        | Meaning                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| `account`                                  | The bank account the file belongs to.                                        |
| `currency`                                 | Account currency (default `EUR`).                                            |
| `defaultExpense`, `defaultIncome`          | Account for payments no rule categorised (default: the placeholder account). |
| `brokerName`                               | The broker name, filling `{broker}` in the account templates.                |
| `distributionAccount`, `distributionPayee` | Templates for distributions, see above.                                      |
| `interestAccount`, `withholdingTaxAccount` | Optional accounts for interest-tagged commodities and withholding tax.       |
| `symbols`                                  | ISIN → symbol overrides.                                                     |
| `rules`                                    | The rule list.                                                               |

The deprecated keys `dividendAccount`, `dividendPayee` and `isinToSymbol` are migrated to `distributionAccount`, `distributionPayee` and `symbols` on load.

## Tips

- Import every few days rather than at month end; it is repeatable, and recent purchases are easier to categorise.
- For ambiguous shops (supermarkets, DIY stores), pick the most common category as the rule, or enter the rare purchase by hand when it happens: the import will match it.
- Work through the **⚠** rows: make a rule for each new payee, and the next import needs fewer.
