# Guided setup: `hearthold init`

[Version française](installation.md)

For Hearthold next to apps you already run. On the box, all this is done for you ([box.en.md](box.en.md)).

`hearthold init` writes a first configuration from what Paperless says about itself: the names of the document types, the custom fields and the rights of the token.

- It reads **names and rights, never a document**, and sends nothing anywhere but to your Paperless.
- It writes **no secret**: `.env` holds the names of the variables, empty, for you to fill in (mode 600).
- It **overwrites nothing**: if a file exists, it refuses; with `--force`, it first keeps a dated copy.

```sh
hearthold init --demo                 # without Paperless: a fictional household, and what would be written
export HEARTHOLD_PAPERLESS_TOKEN=…    # token of the read-only user (see below)
hearthold init                        # questions, then config/hearthold.json, config/privacy.json and .env
hearthold init --yes --paperless-url http://paperless:8000 --out /srv/hearthold   # no questions
```

## Paperless token

Hearthold only needs to **read**. In Paperless (Settings → Users & Groups):

1. create a user `hearthold`, without any administration right;
2. give it only the **"view"** permission on documents, document types, correspondents, tags and custom fields;
3. log in as that user and create its API token (My Profile → API Auth Token);
4. put the token in `HEARTHOLD_PAPERLESS_TOKEN` (or in a file named by `HEARTHOLD_PAPERLESS_TOKEN_FILE`).

A user limited to these rights cannot read its own interface settings, so `hearthold init` shows "permissions unknown": this is normal. Check points 1 and 2 yourself, or add the "view" permission on UI settings to let it check. When it can see the rights, `hearthold init` **stops** if the token can add, change or delete documents, or belongs to a superuser (`--accept-write-token` goes on anyway, at your own risk).

Without the "view" permission on tags, everything works except [household members](membres.en.md) defined by a tag.

**Make sure this user can see the documents.** Paperless gives each document to the account that adds it, and to that one only: with the "view" permission alone, `hearthold` finds nothing. Two settings solve this:

- **for new documents**: a workflow (Workflows → Add Workflow) with the trigger "Document Added", no filter, and an "Assignment" action that gives the view permission to the user `hearthold`. The box does the same;
- **for the documents already there**: in the document list, select all → Permissions → add `hearthold` as a viewer, without removing the owner.

The [privacy rules](confidentialite.en.md) then decide what the AI may see: letting this account read everything gives the AI nothing more.

## What it proposes

**What the AI may read**, type by type, from its name (French or English, accents ignored):

| Proposal | Words recognised (some of them) |
|---|---|
| refused | health, medical, payslip, bank, statement, legal, password, and their French equivalents |
| date only | passport, driving licence, ID card, and their French equivalents |
| allowed | invoice, contract, letter, ticket, manual, warranty, tax, insurance, and their French equivalents |

A refused word wins ("Health invoice" is refused). **A name that is not recognised is refused** and marked "UNKNOWN NAME → refused: check it". During the questions, type for example `3 a` (allowed), `3 d` (date only) or `3 r` (refused), and Enter to accept.

**Documents without a type are refused** in the generated profile, which is stricter than the examples. To show them: `"untyped": "allow"` in `config/privacy.json`.

**The deadline**: the custom date field whose name suggests one (deadline, due, expiration, renewal…), and the text field that says what it is about, if there is one.

## Next

1. Fill in `.env` (`hearthold token` prints a token for `HEARTHOLD_TOKEN`).
2. Read `config/privacy.json` again: it is the list of what the AI may see.
3. Run `hearthold check`, then `docker compose up -d`.
4. [Connect your assistant](clients.en.md).

If the output folder is in a git repository whose `.gitignore` does not ignore `.env`, `hearthold init` warns you: add the line `.env` before any commit.

The other sources (subscriptions, budget, calendars, photos), the [household members](membres.en.md) and the [AI triage](triage.en.md) are set up afterwards in `config/hearthold.json`: see the [README](../README.en.md#install-next-to-your-apps).

## Check the image (optional)

From the version after 0.13.1-alpha.1, the Docker image is signed. With [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) 3, replace both `VERSION`:

```sh
cosign verify ghcr.io/hearthold-app/hearthold:VERSION \
  --certificate-identity "https://github.com/hearthold-app/hearthold/.github/workflows/release.yml@refs/tags/vVERSION" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

The answer must give a digest `sha256:…`. In your `compose.yaml`, write `ghcr.io/hearthold-app/hearthold@sha256:…`: that is exactly the image that was checked. On the box there is nothing to do: the signed archive already holds this digest.
