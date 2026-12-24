# AI triage of new papers

[Version française](triage.md)

`hearthold triage` looks at the documents added to Paperless since its last run and **proposes** values for the **empty** fields only: a title (when the current one is generic, like "Scan 0001"), a type, a correspondent, a deadline and what it is about.

It **writes nothing** in Paperless. Writing the proposals is a second command, which names the run (see [Apply, undo](#apply-undo)). It is a command, not an MCP tool: the AI you talk to cannot start it or spend money for you.

```sh
hearthold triage --demo                     # fictional household, fake model, no network call
hearthold triage --config config/hearthold.json
hearthold triage --since 2026-12-01 --config …   # start again from a date
```

## Model

Any OpenAI-compatible API: Ollama, Mistral, LiteLLM, vLLM, OpenAI… Hearthold imposes **no model and no provider**.

```json
"triage": { "enabled": true },
"llm": { "url": "http://ollama:11434/v1", "model": "…" }
```

The key, if any, goes in `HEARTHOLD_LLM_KEY` (or `HEARTHOLD_LLM_KEY_FILE`). Hearthold refuses to send a key over plain HTTP to a public address. If the provider refuses the key or reports a quota, Hearthold stops at once.

## What goes to the model

Everything is decided in code, before the call:

| Document | Sent? |
|---|---|
| Allowed type (`privacy.documents.allowed_types`) | yes |
| Refused or "date only" type | **never**, not even the title |
| Looks like recovery codes (`block_patterns`) | never |
| Looks like a payslip, a bank statement, a medical paper… (`sensitive_patterns`), or holds passwords or logins (`triage.never_send`) | never |
| No type | **not by default** |

For a document that is sent: its current title, its date and an extract of its text, **masked** and cut to `triage.max_chars`. Never its notes, tags, owner or custom fields.

The model also receives the lists to choose from: the **allowed** types, and the correspondents linked to at least one document of an allowed type. Put in `triage.exclude_correspondents` those that must never be sent: their name is also replaced in the title and the extract.

**Why documents without a type stay by default.** They are the ones triage would help most, but a payslip that is not filed yet looks like any other paper. `sensitive_patterns` catches some of them, not all. Set `triage.untyped` to `"send"` if you accept that, preferably with a **local model**.

## What comes back

The answer is treated as untrusted, since a PDF can contain instructions:

- type and correspondent: only a name from the lists that were sent; nothing is ever created;
- title: 3 to 128 characters, without a link, a tag or an identifier such as an IBAN;
- deadline: a real date, from 30 days ago to 3 years ahead, and only if the field `privacy.documents.deadline_field` exists and is empty;
- anything else is ignored.

## Every day, by itself

Off by default. With `triage.schedule`, `hearthold serve --http` runs the triage once a day:

```json
"triage": { "enabled": true, "state_dir": "/data", "schedule": { "at": "03:00", "timezone": "Europe/Paris", "max_docs": 10 } }
```

- **Proposals only**, even with `write: true`. The server log gives the number of the run and the `--apply` command.
- If the machine was off at that time, the run takes place when it comes back, the same day. After a failure, the next one is the day after.
- `state_dir` must be writable: in the image, use `/data`.
- No effect with `--stdio` or in the demo. Only one triage runs at a time.

## Apply, undo

```sh
hearthold triage --apply 20261220-140126-e1ec --config …
hearthold triage --undo  20261220-140126-e1ec --config …
```

**Both** are needed:

- `triage.write: true` in the configuration;
- `HEARTHOLD_PAPERLESS_WRITE_TOKEN`: the token of a Paperless user who may change documents (and view types, correspondents and custom fields). Only these two commands read it: the MCP server keeps its read-only token.

`--apply` shows a summary, then goes on without asking: naming the run is the confirmation. For each document, it:

- **skips it if it has changed since the proposal**;
- writes a field only if it is **still empty** (or, for the title, still the same generic one);
- uses existing types and correspondents only: nothing is created, nothing is deleted.

`--undo` puts back the original value of each field, **only if it still holds what Hearthold wrote**. What someone has changed since is left alone and reported.

## Cost

- Daily limits, checked **before** each call: `max_docs_per_day` (20) and `max_tokens_per_day` (200,000). The rest waits for the next run.
- Each run shows the tokens used, and a cost if you fill in `price_per_mtok` (`{ "input": 0.1, "output": 0.3, "currency": "EUR" }`, for a million tokens).
- A document refused by the privacy rules costs nothing and is not looked at again. After changing the rules, use `--since`.

## Settings

| Key | Default | |
|---|---|---|
| `enabled` | `false` | |
| `write` | `false` | `true` allows `--apply` and `--undo` |
| `untyped` | `"deny"` | `"send"` to send documents without a type |
| `fields` | title, type, correspondent, deadline | fields to propose |
| `schedule` | `null` | daily run: `at` (23:55 at the latest), `timezone` (`Europe/Paris`), `max_docs` (10) |
| `max_docs_per_day`, `max_tokens_per_day` | 20, 200,000 | |
| `max_chars` | 3,000 | size of the extract |
| `since_days` | 7 | first run: documents of the last N days |
| `generic_titles` | scan, img, doc, dates… | patterns of a title to replace |
| `never_send` | passwords, logins | patterns that forbid sending, on top of `sensitive_patterns` |
| `exclude_correspondents` | `[]` | |
| `state_dir`, `keep_runs_days` | `state`, 90 | the proposals, **with the titles of the documents**, are kept there (mode 600) and deleted after that many days |
| `price_per_mtok` | `null` | |

The audit log only receives numbers: which documents were sent to the model, which were withheld.
