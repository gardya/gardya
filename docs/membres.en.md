# Household members

[Version française](membres.md)

By default, Hearthold serves **the household**: one token (`HEARTHOLD_TOKEN`) that sees everything the privacy rules allow. When several people use the assistant, each one can have **their own token**, which only sees their data and what is marked as shared.

It also helps when someone leaves (a separation, a flat share that ends, a child moving out): their data is already filed under their name.

## How it works

1. **Scope first, rules next.** Each source is narrowed to the member before the privacy rules apply. For a member, someone else's document does not exist: it is not shown, not counted among the withheld ones, and asking for it by number answers "not found".
2. **Deny by default.** Data that belongs to nobody is **hidden** from members (`members_unassigned: "hidden"`). To share it, mark it as shared (`shared`). Setting `members_unassigned` to `"shared"` shows everyone any paper that was never tagged, such as someone else's identity card.
3. **The household token sees everything.** Keep it for the administrator.
4. **Every call is recorded** in the audit log, with the member who made it.

## Configuration

```json
"members": [
  { "id": "camille", "name": "Camille", "paperless_tags": ["Camille"], "calendars": ["Camille"],
    "accounts": ["Camille's account"], "subscription_payers": ["Camille"], "photo_owners": ["<Immich id of Camille>"] },
  { "id": "sacha", "name": "Sacha", "paperless_tags": ["Sacha"] }
],
"shared": { "paperless_tags": ["Shared"], "calendars": ["Family"], "accounts": ["Joint account"] },
"members_unassigned": "hidden"
```

- `id`: 1 to 32 characters among `a-z`, `0-9` and `_`, unique. It names the secrets: `HEARTHOLD_TOKEN_CAMILLE`.
- Data belongs to a member if **any** of their criteria matches, and to `shared` if any shared one does (shared wins). Case and accents are ignored.

| Key | Source | What is compared |
|---|---|---|
| `paperless_tags` | Paperless | the tags of the document (**recommended**) |
| `paperless_owners` | Paperless | the owner of the document, by Paperless user **number** |
| `calendars` | CalDAV | the name of the calendar, or its **path** on the server (`camille/personal`) |
| `accounts` | Actual | the name of the account |
| `subscription_payers` | Wallos | who pays the subscription |
| `photo_owners` | Immich | the id of the Immich user who owns the photo |

- **Tags need the "view" permission.** The Paperless account of Hearthold must be able to view tags. Without it, a tagged paper is assigned to nobody, so members do not see it.
- **Ambiguous names.** A name that fits several calendars or several Actual accounts assigns **nothing**: these stay hidden from members, and `hearthold check` says so. Give the path of the calendar, or rename the account.
- **Number of a Paperless user**: as an administrator, open `https://your-paperless/admin/auth/user/` and click on the user; the number is in the address.
- **Id of an Immich user**: Administration → Users → the user; the id is in the address.

## Tokens

| Secret | Purpose |
|---|---|
| `HEARTHOLD_TOKEN_<ID>` | the member's MCP token (32 characters or more). Without it, the member is not served over HTTP. |
| `HEARTHOLD_CALENDAR_TOKEN_<ID>` | optional: their own `calendar.ics` feed, with their deadlines and the shared ones. |

- All tokens and calendar keys must be **different**, or Hearthold refuses to start.
- Never give the calendar key of the household (`HEARTHOLD_CALENDAR_TOKEN`) to a member: it shows everything.
- Locally (stdio), Hearthold serves **the whole household**. For the view of one member: `hearthold serve --stdio --member camille`.
- `hearthold check` lists the members and says which tokens are present.

## When someone leaves

Two commands, which **write nothing anywhere**. A person then carries out the plan in each application.

- `hearthold member report camille --config …`: what is in their name, source by source, never the contents. The title of a paper is shown only if the privacy rules allow it. What also belongs to another member is listed apart ("jointly with"), so that you can decide who keeps it.
- `hearthold member remove camille --config …`: the exit plan. The block to take out of the configuration, the secrets to delete, what to do with each item (export, transfer, close, cancel), and a checklist for the rest: shared passwords, devices, contracts in both names.

`--json` gives the same as JSON. Their token and calendar key stop working once you have removed the block and restarted Hearthold.

## Limits

- The scope relies on your filing: a paper with the wrong tag is seen by the wrong person.
- With `caldav.write` on, a member can only add reminders if `caldav.write_calendar` is named **and** is within their scope.
- The budgeted amounts of Actual cover the whole household: members only see them if `members_unassigned` is `"shared"`.
- A paper with a tag that Hearthold's account cannot read (it belongs to another Paperless account) is hidden from members, even with `"shared"`, unless it is assigned to them in another way. In Paperless, remove the owner of that tag or let this account view it; `hearthold check` counts these papers.
- Hearthold goes through up to 1,000 results of the household to find those of the member. Beyond that, a more precise search brings them up.
- A transfer between a member's account and the shared one is internal to the budget: it appears in nobody's spending.
