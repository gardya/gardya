# Gardya

*Gardya keeps your papers. And your secrets.*

**Your household papers, subscriptions and deadlines, available to your AI assistant — without handing it what is none of its business.**

Gardya is a self-hosted [MCP](https://modelcontextprotocol.io) server that connects your AI assistant (Claude Desktop, Open WebUI, LibreChat or any MCP client) to the household data you already keep at home:

- your papers in **[Paperless-ngx](https://docs.paperless-ngx.com)**: contracts, invoices, letters, tax notices…
- your subscriptions in **[Wallos](https://github.com/ellite/Wallos)**;
- your budget in **[Actual Budget](https://actualbudget.org)**: spending per month and per category, never a single transaction or payee;
- your photos in **[Immich](https://immich.app)**: search by description, never sending an image;
- your **CalDAV** calendars (Radicale, Nextcloud, Baïkal…): upcoming appointments and tasks, and optionally adding a reminder;
- the deadlines of all of these, merged into **one calendar** (ICS feed for your phone).

Then ask: *"When does my home insurance renew?"*, *"Find my last property tax notice"*, *"What is due in the next 30 days?"*, *"How much do my subscriptions cost per month?"*, *"How is the grocery budget doing this month?"*, *"What do I have this week?"*, *"Find the photo of the water meter"*

> ⚠️ **Alpha.** Extracted from a service in daily use in a homelab since November 2026; interfaces and configuration may still change. Feedback welcome.

## Why not just plug Paperless into an AI?

Because your papers include payslips, bank statements, medical letters, identity documents and sometimes recovery codes. An AI model does not need to see them, especially one running in the cloud.

In Gardya, **privacy rules are enforced in code, on the server**, before anything reaches the model. They are not instructions the AI is politely asked to follow:

| Rule | Effect |
|---|---|
| **Deny by default** | a document type not explicitly allowed never leaves the server, neither its title nor its content |
| **Date-only types** | for an ID card the AI sees the title and the expiry date, never the content |
| **Secrets blocked** | anything that looks like recovery codes or a seed phrase is withheld, whatever its type |
| **Masking** | IBANs, French social security numbers, card numbers (Luhn-checked) and long numbers are replaced before sending; e-mail and phone optional |
| **Truncation** | 6,000 characters per document at most (configurable) |
| **Audit log** | every call is recorded: what the AI asked, which documents were shown or withheld (ids only, never content) |
| **Read-only** | no tool writes anything to your apps |

When confidential documents match a search, the AI is only told that they exist, so it can tell you to open them yourself.

Details: [docs/confidentialite.md](docs/confidentialite.md) (French) and the `privacy_rules` tool.

## Try it in one minute (fictional household)

Node.js 22.13+ or Docker. **No npm dependency.**

```sh
git clone https://github.com/gardya/gardya && cd gardya
node src/cli.mjs serve --http --demo   # prints a demo token; MCP on http://127.0.0.1:8765/mcp
```

```sh
docker run --rm -p 127.0.0.1:8765:8765 ghcr.io/gardya/gardya:0.4.1-alpha.1 serve --http --demo
```

The demo household deliberately contains a payslip, a bank statement, a medical letter, an ID card and recovery codes. Ask your AI for them: it will not get them. An English privacy profile is in `config/privacy.en.json`.

The demo household has three fictional members, Camille, Dominique and their child Sacha: the demo also prints one token per member, which only sees their own data and what is shared. To see what is in someone's name, and the plan if they leave: `node src/cli.mjs member report sacha --demo`, then `member remove sacha --demo`.

## Install

1. In Paperless, create a **dedicated read-only user** (view documents, types, correspondents, tags, custom fields) and its API token.
2. **Simplest: `gardya init`**, which asks your Paperless (type names and token rights, never a document), proposes the privacy rules and writes the configuration and the environment file without any secret (`gardya init --demo` for a dry run; see docs/installation.md, in French). Or by hand: copy `config/gardya.example.json` to `config/gardya.json` and `.env.example` to `.env`, then fill them in (`docker run --rm ghcr.io/gardya/gardya:0.4.1-alpha.1 token` makes tokens).
3. **Adapt the privacy file to your own Paperless document types.** It is the list of what the AI may see. Check it with `gardya check`.
4. `docker compose up -d` (see [compose.yaml](compose.yaml)). Client setup: [docs/clients.md](docs/clients.md).

**Actual Budget (optional).** Mount the `user-files` folder of your Actual server read-only (the one holding `file-….blob` and `group-….sqlite`) and set `actual.files`. Gardya reads the budget as last uploaded, applies the changes synced since, computes the totals and deletes its copy: it never writes to Actual and needs no password. With several budgets, name one in `actual.budget`. End-to-end encrypted budgets are not supported. Tools: `spending_by_category` (spent and budgeted per category, month by month; sensitive categories or whole category groups merged into one masked line) and `account_balances` (only if `finances.balances` is enabled).

**Several people at home (optional).** Each member can have their own token (`GARDYA_TOKEN_<ID>`): they only see their own papers, calendars, accounts, subscriptions and photos, plus what is marked as shared (a "Shared" tag, the family calendar, the joint account). Data assigned to nobody stays hidden from members by default, and the privacy rules still apply on top. The household token keeps seeing everything. When someone leaves, `gardya member report` lists what is theirs and `gardya member remove` prints the exit plan, without changing anything anywhere. See docs/membres.md (French).

**Immich (optional).** Create an Immich API key with the `asset.read` permission **only**, put it in `GARDYA_IMMICH_API_KEY` and set `immich.url`. Tool `search_photos`: date, town and a link per photo; never an image, a caption, GPS coordinates or a file name. Immich's default search model only understands English, hence `immich.english_only: true` (the AI translates); set `false` with a multilingual model.

**CalDAV calendars (optional).** Set `caldav.url` (the folder of your calendars, e.g. `https://cal.example.org/camille/`), `caldav.username` and the password in `GARDYA_CALDAV_PASSWORD`. Calendars are discovered; `caldav.calendars` narrows the list; recurring events are expanded by the server. Tool `upcoming_events` (private events only show as "busy", descriptions are never shared). **Read-only by default**: `caldav.write: true` plus `caldav.write_calendar` add `create_reminder`, which only adds one event at a time (never edits or deletes), at most 10 a day (`write_limit_per_day`, reset when Gardya restarts). Beware: a booby-trapped document read by the AI can push it to create reminders (prompt injection); the impact is bounded, see docs/confidentialite.md. Recurring events are expanded by the server: without `<C:expand>` support, only the first occurrence shows.

## License

[AGPL-3.0](LICENSE).
