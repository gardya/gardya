# Notifications: `hearthold notify`

[Version française](notifications.md)

`hearthold notify` sends the deadlines that reach their reminder date, in a single message, to your phone or your chat. Run it once a day.

- **Same data, same [privacy rules](confidentialite.en.md)** as for the AI. A refused type is never announced; a paper that looks confidential appears without its title.
- **Each deadline is announced twice at most**: on its reminder date (90 days before for an identity document, 30 for a contract…: `reminders` in the rules), then on the day itself. A deadline missed last week is caught up.
- **No noise**: monthly payments are not announced, unless `reminders.monthly_subscriptions` is `true`. Nothing to say, nothing sent.
- **Nothing is lost**: if the service does not answer, everything goes out at the next run.

```sh
hearthold notify --demo                      # the message of the fictional household, nothing sent
hearthold notify --dry-run --config …        # today's message, neither sent nor remembered
hearthold notify --config …                  # send
```

## Settings

In `config/hearthold.json`:

```json
"notify": { "enabled": true, "format": "ntfy", "titles": true, "lang": "en" }
```

| Setting | Default | Purpose |
|---|---|---|
| `format` | `ntfy` | `ntfy`, `discord` or `json` (any webhook) |
| `titles` | `true` | `false`: "a paper", "a subscription" instead of the titles |
| `lang` | `fr` | `fr` or `en` |
| `title` | `Hearthold` | title of the message (ASCII) |
| `horizon_days` | 120 | how far ahead to look |
| `max_items` | 20 | the rest goes out at the next run |
| `monthly_recap` | `false` | once a month, a summary of the month before |
| `state_file` | `state/notify.json` | what was already sent. It must be writable: in the image, use `/data/notify.json` |

The address to send to is a **secret**, since it allows anyone to post: `HEARTHOLD_NOTIFY_URL`, or a file named by `HEARTHOLD_NOTIFY_URL_FILE`. HTTPS is required, except on the local network.

- **ntfy**: the address of the topic, for example `https://ntfy.sh/a-long-name-nobody-can-guess`. On ntfy.sh the name of the topic is the only secret: make it long.
- **Discord**: the webhook URL of the channel (channel settings → Integrations → Webhooks). Mentions are disabled.
- **json**: a `POST` of `{ title, text, items: [{ date, title, source, stage, overdue, link }] }`.

## Monthly summary

With `"monthly_recap": true`, the first run of each month also sends a summary of the month before: spent, received and left, difference with the three months before, five largest expenses, budgets exceeded, cost of the subscriptions and deadlines of the next 30 days. If `subscription_checks` is open in the rules, it also reports price increases and double payments.

There is no AI in it, and hidden categories stay one line without a name. It is sent **once**. If the budget has not been updated since the end of the month, it waits until the 10th, then goes out and says so.

## What leaves your home

- With `titles: true`, the titles of the allowed deadlines go to the service you chose. If that service is not yours (ntfy.sh, Discord), `titles: false` only sends the dates and the kind ("a paper").
- **The monthly summary contains amounts**, which is why it is off by default. `titles: false` keeps the totals and removes the names of categories, subscriptions and papers.
- Each message is recorded in the audit log, with document numbers only.

## Every day

```cron
30 8 * * *  docker compose -f /srv/hearthold/compose.yaml run --rm hearthold notify --config /config/hearthold.json
```
