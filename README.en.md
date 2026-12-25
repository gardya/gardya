# Hearthold

*Hearthold keeps your papers. And your secrets.*

**Your household papers, subscriptions and deadlines, available to your AI assistant — without handing it what is none of its business.**

Hearthold is a self-hosted [MCP](https://modelcontextprotocol.io) server that connects your AI assistant (Claude Desktop, Open WebUI, LibreChat or any MCP client) to the household data you already keep at home:

- your papers in **[Paperless-ngx](https://docs.paperless-ngx.com)**: contracts, invoices, letters, tax notices…
- your subscriptions in **[Wallos](https://github.com/ellite/Wallos)**;
- your budget in **[Actual Budget](https://actualbudget.org)**: spending per month and per category, never a single transaction or payee;
- your photos in **[Immich](https://immich.app)**: search by description, never sending an image;
- your **CalDAV** calendars (Radicale, Nextcloud, Baïkal…): upcoming appointments and tasks, and optionally adding a reminder;
- the deadlines of all of these, merged into **one calendar** (ICS feed for your phone).

Then ask: *"When does my home insurance renew?"*, *"Find my last property tax notice"*, *"What is due in the next 30 days?"*, *"How much do my subscriptions cost per month?"*, *"How is the grocery budget doing this month?"*, *"What do I have this week?"*, *"Find the photo of the water meter"*

> ⚠️ **Alpha.** Extracted from a service in daily use in a homelab since November 2026; interfaces and configuration may still change. Feedback welcome.

<p align="center"><img src="docs/img/accueil.en.png" width="720" alt="The household's screen on a phone: next deadline, deadlines of the month and budget (invented household)"></p>

## Where to start

- **Nothing installed at home, or new to this?** Take [the box](#the-box-preview): a machine of its own, one command. Never used Linux? [Before you start](docs/avant-de-commencer.en.md) begins with an old PC.
- **You already run Paperless, Immich or Actual?** Add Hearthold alone: [install it next to your apps](#install-next-to-your-apps).
- **Just want to see it?** [Try it with a fictional household](#try-it-in-one-minute-fictional-household), nothing to connect.

## The box (preview)

Nothing installed at home yet? The box puts Hearthold and the household apps on a Debian or Ubuntu machine, already connected to each other: papers, photos, calendars, budget, subscriptions, passwords. It answers the local network only, updates with one command, and backs itself up every night once you have chosen where. To type on that machine:

```sh
sudo apt update && sudo apt install -y curl
curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh && sudo bash get.sh
```

This is a preview: keep your data somewhere else too. Requirements and details: [docs/box.en.md](docs/box.en.md).

## Why not just plug Paperless into an AI?

Because your papers include payslips, bank statements, medical letters, identity documents and sometimes recovery codes. An AI model does not need to see them, especially one running in the cloud.

In Hearthold, **privacy rules are enforced in code, on the server**, before anything reaches the model. They are not instructions the AI is politely asked to follow:

| Rule | Effect |
|---|---|
| **Deny by default** | a document type not explicitly allowed never leaves the server, neither its title nor its content |
| **Date-only types** | for an ID card the AI sees the title and the expiry date, never the content |
| **Secrets blocked** | anything that looks like recovery codes or a seed phrase is withheld, whatever its type |
| **Masking** | IBANs, French social security numbers, card numbers (Luhn-checked) and long numbers are replaced before sending; e-mail and phone optional |
| **Truncation** | 6,000 characters per document at most (configurable) |
| **Audit log** | every call is recorded: what the AI asked, which documents were shown or withheld (ids only, never content) |
| **Read-only** | no tool writes to your apps, except `create_reminder`, off by default: if you turn on `caldav.write`, it adds reminders to the calendar, and never edits or deletes anything |

When confidential documents match a search, the AI is only told that they exist, so it can tell you to open them yourself.

Details: [docs/confidentialite.en.md](docs/confidentialite.en.md) and the `privacy_rules` tool.

## Try it in one minute (fictional household)

Node.js 22.13+ or Docker. **No npm dependency.**

```sh
git clone https://github.com/hearthold-app/hearthold && cd hearthold
node src/cli.mjs serve --http --demo
# → open http://127.0.0.1:8765/home/: the week, the deadlines and the budget of the household
# → for your AI assistant: the token shown, and the MCP server on http://127.0.0.1:8765/mcp
```

```sh
docker run --rm -p 127.0.0.1:8765:8765 ghcr.io/hearthold-app/hearthold:0.13.0-alpha.1 serve --http --demo
```

The demo household deliberately contains a payslip, a bank statement, a medical letter, an ID card and recovery codes. Ask your AI for them: it will not get them. An English privacy profile is in `config/privacy.en.json`.

The demo household has three fictional members, Camille, Dominique and their child Sacha: the demo also prints one token per member, which only sees their own data and what is shared. To see what is in someone's name, and the plan if they leave: `node src/cli.mjs member report sacha --demo`, then `member remove sacha --demo`.

## Install next to your apps

1. In Paperless, create a **dedicated read-only user** (view documents, types, correspondents, tags, custom fields) and its API token.
2. **Simplest: `hearthold init`**, which asks your Paperless (type names and token rights, never a document), proposes the privacy rules and writes the configuration and the environment file without any secret (`hearthold init --demo` for a dry run; see [guided setup](docs/installation.en.md)). Or by hand: copy `config/hearthold.example.json` to `config/hearthold.json` and `.env.example` to `.env`, then fill them in (`docker run --rm ghcr.io/hearthold-app/hearthold:0.13.0-alpha.1 token` makes tokens).
3. **Adapt the privacy file to your own Paperless document types.** It is the list of what the AI may see. Check it with `hearthold check`.
4. `docker compose up -d` (see [compose.yaml](compose.yaml)). Client setup: [docs/clients.en.md](docs/clients.en.md).

**Wallos (optional).** Mount the folder holding `wallos.db` read-only (with the official Wallos image: the volume mounted on `/var/www/html/db`) and set the file path in `wallos.db`, e.g. `/wallos/wallos.db`. Hearthold copies the database (and its journal) to a temporary folder before reading it: Wallos is never locked or modified, and no account is needed. Only active subscriptions are read.

**Actual Budget (optional).** Mount the `user-files` folder of your Actual server read-only (the one holding `file-….blob` and `group-….sqlite`) and set `actual.files`. Hearthold reads the budget as last uploaded, applies the changes synced since, computes the totals and deletes its copy: it never writes to Actual and needs no password. With several budgets, name one in `actual.budget`. End-to-end encrypted budgets are not supported. Tools: `spending_by_category` (spent and budgeted per category, month by month; sensitive categories or whole category groups merged into one masked line) and `account_balances` (only if `finances.balances` is enabled).

**Several people at home (optional).** Each member can have their own token (`HEARTHOLD_TOKEN_<ID>`): they only see their own papers, calendars, accounts, subscriptions and photos, plus what is marked as shared (a "Shared" tag, the family calendar, the joint account). Data assigned to nobody stays hidden from members by default, and the privacy rules still apply on top. The household token keeps seeing everything. When someone leaves, `hearthold member report` lists what is theirs and `hearthold member remove` prints the exit plan, without changing anything anywhere. See [docs/membres.en.md](docs/membres.en.md).

**Immich (optional).** Create an Immich API key with the `asset.read` permission **only**, put it in `HEARTHOLD_IMMICH_API_KEY` and set `immich.url`. Tool `search_photos`: date, town and a link per photo; never an image, a caption, GPS coordinates or a file name. Immich's default search model only understands English, hence `immich.english_only: true` (the AI translates); set `false` with a multilingual model.

**CalDAV calendars (optional).** Set `caldav.url` (the folder of your calendars, e.g. `https://cal.example.org/camille/`), `caldav.username` and the password in `HEARTHOLD_CALDAV_PASSWORD`. Calendars are discovered; `caldav.calendars` narrows the list; recurring events are expanded by the server. Tool `upcoming_events` (private events only show as "busy", descriptions are never shared). **Read-only by default**: `caldav.write: true` plus `caldav.write_calendar` add `create_reminder`, which only adds one event at a time (never edits or deletes), at most 10 a day (`write_limit_per_day`, reset when Hearthold restarts). Beware: a booby-trapped document read by the AI can push it to create reminders (prompt injection); the impact is bounded, see [privacy rules](docs/confidentialite.en.md). Recurring events are expanded by the server: without `<C:expand>` support, only the first occurrence shows.

**AI triage of new papers (optional).** `hearthold triage` proposes a generic title, type, correspondent and deadline for the empty fields of new Paperless documents, with any OpenAI-compatible API (`llm.url`, `llm.model`, `HEARTHOLD_LLM_KEY`; a local model works). Proposals only: `--apply` and `--undo` write to Paperless only with `triage.write: true` and a separate write token. Refused types, date-only types and secrets are never sent; daily caps on documents and tokens. Try it with a fake model, no network call: `node src/cli.mjs triage --demo`. See [docs/triage.en.md](docs/triage.en.md).

**Notifications (optional).** `hearthold notify`, run once a day, sends the deadlines that reach their reminder date to ntfy, Discord or any webhook, each one once, with the same privacy rules; `titles: false` only sends the dates. See [docs/notifications.en.md](docs/notifications.en.md).

**Home screen (optional).** The week and the deadlines on your phone, without AI: [docs/accueil.en.md](docs/accueil.en.md). As an option: ask the house a question from the phone, and be told about deadlines. Which AI to choose, and what it does with your data: [docs/ia.en.md](docs/ia.en.md).

Phone calendar: subscribe to `https://your-host/calendar.ics?key=<HEARTHOLD_CALENDAR_TOKEN>` (ICSx⁵ on Android, "Add Subscribed Calendar" on iPhone). Reminders depend on the kind of deadline: 90 days ahead for an ID document, 30 for a contract, 14 for a warranty…

## Tools exposed to the AI

| Tool | Purpose |
|---|---|
| `search_documents` | full-text search in allowed papers, with a masked excerpt |
| `read_document` | text of an allowed document, masked and truncated |
| `upcoming_deadlines` | deadlines from papers and subscription payments, overdue included |
| `list_subscriptions` | active subscriptions, monthly cost, next payment, total |
| `spending_by_category` | per month: spent and budgeted per category, income, remainder; sensitive categories or groups merged into one masked line |
| `check_subscriptions` | if you turn it on: price increases, double payments, subscriptions declared twice, regular payments without a declared subscription |
| `upcoming_events` | upcoming appointments and tasks (overdue first); private events only show as "busy" |
| `search_photos` | photos and videos by description and dates: date, town, link; never an image, caption, GPS coordinates or file name |
| `create_reminder` | adds a reminder to the calendar, **only if** `caldav.write` is enabled |
| `account_balances` | account balances, **only if** `finances.balances` is enabled in the rules |
| `privacy_rules` | the rules in force, so the AI can explain a refusal |

## Security

- **Zero runtime dependency**: Node.js and this repository, nothing else to audit.
- HTTP: mandatory *Bearer* token (32 characters minimum, constant-time comparison), `Origin` header check (DNS rebinding protection), 64 KiB body limit, listens on `127.0.0.1` by default.
- Image: non-root user, read-only filesystem possible, no Linux capability, base image pinned by digest. Every commit goes through gitleaks and Trivy.
- Pagination links returned by Paperless cannot send requests to another host.

Report a vulnerability: [SECURITY.md](SECURITY.md).

## Roadmap

- **0.1–0.4** (released): Paperless, Wallos, deadlines and privacy rules; Actual Budget, Immich, CalDAV; household members; AI triage of new papers.
- **0.5**: guided setup (`hearthold init`).
- **0.6**: deadline notifications (ntfy, Discord, webhook); preview of the household box.
- **0.7**: the box also installs calendars (Radicale), budget (Actual) and subscriptions (Wallos).
- **0.8**: phones set up with QR codes (`box pair`), the box notices a change of address and remembers its settings.
- **0.9**: the box adds photos (Immich), passwords (Vaultwarden) and optional ad blocking (AdGuard Home); one-command updates (`box update`), encrypted nightly backups and restore (`box backup`, `box restore`).
- **0.10**: the household on phones (the week, deadlines, adding a paper), Claude Desktop in three steps, optional automatic updates, alerts and access from outside; paper bundles, monthly summary and subscription checks.
- **0.11**: everything found again on another machine (`box restore`), backup to a USB disk in one command.
- **0.12**: a bundle of papers ready to send (`box dossier`), backup to a NAS. *(you are here)*
- **Next**: packages for existing platforms, a security and privacy dashboard for the household.

## License

[AGPL-3.0](LICENSE).
