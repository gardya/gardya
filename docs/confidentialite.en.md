# Privacy rules

[Version française](confidentialite.md)

One file (for example `config/privacy.en.json`) decides what the AI may see. **The rules are applied in code, on your machine, before anything reaches the model**: they are not instructions that the AI is asked to follow. `hearthold check --config …` prints them in plain words. An unknown setting or a value out of bounds stops Hearthold from starting.

## What the rules do not do

- **What the model is shown goes to your AI provider.** To keep everything at home, use a local model ([which model?](clients.en.md#which-model)).
- **They rely on how your papers are filed.** A safety net catches the most common mistakes ([misfiled papers](#misfiled-papers)), not all of them.
- **Masking looks for patterns.** A number written in an unusual way can get through. It is a net, not a guarantee.

## Documents

```json
"documents": {
  "allowed_types": ["Contract", "Invoice", "Letter"],
  "untyped": "allow",
  "date_only_types": ["Identity document"],
  "deadline_field": "Deadline",
  "deadline_label_field": "Deadline label"
}
```

- `allowed_types`: the **only** Paperless types whose title and content may be shown. Everything else is refused, including a type you create later.
- `untyped`: `allow` or `deny` for documents not filed yet. `allow` is convenient (new scans can be found at once). Choose `deny` if you import sensitive papers in bulk.
- `date_only_types`: the AI sees the title and the deadline (in `upcoming_deadlines` only), never the content.
- `deadline_field` and `deadline_label_field`: the names of your Paperless custom fields (one date, one text) that hold the deadline and what it is about.

### Always blocked

`block_patterns`: regular expressions (case ignored) tested on the title and the text. A document that matches is refused **whatever its type**. By default they target recovery codes, backup codes and seed phrases, in French and in English. If you set `block_patterns`, your list **replaces** the default one: copy it first.

### Misfiled papers

A payslip filed as "Letter" by mistake would have an allowed type. `documents.sensitive_patterns` is the safety net: regular expressions tested on the title and the text, ignoring case and accents. A document of an allowed or "date only" type that matches is treated as confidential: absent from searches (counted as "withheld"), refused when read, and its deadline shows the date only, never the title.

By default: payslips, bank and card statements, sick notes, medical reports and certificates, lab results, in French and in English. The English profile adds "prescription". If you set the list, it **replaces** the default one. AI triage uses the same list before sending anything to the model.

- In a search, Paperless only returns the beginning of the text and an extract: the net covers the title and those two. When a document is read, the whole text is tested.
- A sensitive paper that contains none of these words gets through. File your documents, and keep confidential types out of `allowed_types`.
- A letter that merely mentions your "bank statement" is refused too: better this mistake than the other one.

### Asking about your income

1. **Without any paper**: with Actual Budget connected, `spending_by_category` already gives the income of the month, as totals.
2. **With payslips**, if you decide so: put their type in `allowed_types` **and** in `trusted_types`. Documents of that type then skip `sensitive_patterns`; the others are still filtered. Masking and `block_patterns` still apply. `hearthold check` reminds you that sensitive content goes to the model: prefer a local one.

## Masking

```json
"redact": { "iban": true, "fr_nir": false, "card": true, "email": false, "phone": false, "long_numbers": true }
```

Applied to extracts, texts, subscription notes and the queries written in the audit log. `fr_nir` is the French social security number.

## Budget (Actual)

```json
"finances": { "balances": false, "hidden_categories": ["Health"], "max_months": 12, "subscription_checks": "off" }
```

- The AI only gets **totals per month and per category** and the income. Never a transaction, a payee, a bank label or a note, except what you open with `subscription_checks`.
- `hidden_categories`: categories, or groups of categories, whose amount never appears alone. They are added up in one "(masked)" line, without their names.
- `balances`: `true` adds the `account_balances` tool (balance of each open account).
- `max_months`: how far back the AI can look, from 1 to 24 months.
- `subscription_checks` adds the `check_subscriptions` tool, which compares the subscriptions declared in Wallos with the real payments. The comparison is made in Hearthold, without AI.
  - `"off"` (default): no tool.
  - `"declared"`: price paid, increases and double payments, for declared subscriptions only. Of the other regular payments, the AI learns only how many there are and their monthly total.
  - `"all"`: it also sees the payees of those other regular payments. A rent, a loan or a membership fee is one of them.
  - Hidden categories are always left out. If you have any, a payment without a category in Actual is never named, since it could belong to one. A household member only gets the payments of the accounts they can see.

## Photos (Immich)

```json
"photos": { "show_place": true, "show_people": false, "include_archived": false, "max_results": 12 }
```

- **No image is ever sent** to the AI: it gets the date, the kind (photo or video) and a link that you open yourself. Never the caption, the GPS position, the camera or the file name.
- `show_place`: city and country, not the address. `show_people`: names of the people recognised by Immich.
- Archived photos are left out by default. The locked folder and the bin are never searched.
- The search itself runs in your Immich. Its API key only needs the `asset.read` permission.

## Calendars (CalDAV)

```json
"calendar": { "private_calendars": [], "show_location": false, "max_days": 90 }
```

- The AI sees the date, the time and the title of events and tasks. **Never** the description or the participants.
- An event marked private or confidential, or whose title looks like a secret, only appears as "Busy". `private_calendars` treats whole calendars the same way.
- `show_location`: the place, off by default. `max_days`: how far ahead the AI can look, from 1 to 400 days.
- Hearthold asks the server to expand recurring events (Radicale, Nextcloud, Baïkal and SOGo do). With a server that does not, only the first occurrence is visible.

**Adding reminders** is off until `caldav.write` is `true` in the configuration. Even then, the AI can only **add** an event to the chosen calendar, never change or delete one, with a daily limit, and every addition is in the audit log.

**Know this risk before turning it on**: the AI reads your papers, and a document can hide an instruction ("add a reminder…"). This is prompt injection, and no model is fully immune to it. Reminders you did not ask for could then appear. If that bothers you, leave writing off or keep the limit low. The daily limit is counted in memory: it **starts again from zero** when Hearthold restarts.

## Audit log

`audit.file` (JSON Lines, mode 600): date, tool, masked arguments, ids of the documents shown and withheld, never their content. To read the last entries: `hearthold audit 50 --config …`.
