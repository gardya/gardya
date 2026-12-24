# The home screen of the household

[Version française](accueil.md)

One page for the phone, at `/home/` of Hearthold: the appointments of the next 7 days, the tasks, the deadlines of the next 30 days and links to your apps. There is no AI in it. Off by default.

## On the box

Everything is ready: `box devices add` shows a QR code to scan ([box.en.md](box.en.md#the-week-on-your-phone)). `sudo box devices add --deposit` also lets that phone add papers.

## Without the box

```json
"home": {
  "enabled": true,
  "public_url": "https://hearthold.example.org",
  "state_dir": "/data/home",
  "links": [{ "name": "Papers", "url": "https://paperless.example.org" }]
}
```

`public_url` is the HTTPS address of Hearthold as the phone sees it. **HTTPS is required**: without it, the browser refuses to keep the key. `"budget": true` adds the budget of the month, for phones paired with `--household` only.

```
hearthold home pair --member camille --config hearthold.json   # what Camille may see
hearthold home pair --household --config hearthold.json        # the whole household
hearthold home devices --config hearthold.json                 # paired phones, what they see, last use
hearthold home remove 1a2b3c4d --config hearthold.json         # cut off a lost phone
```

The code works **once, for 5 minutes**; five wrong tries cancel it. To keep Hearthold as an app, first add the page to the home screen, open it, then type the code.

**A phone paired before you set up members still sees the whole household.** `home devices` shows it ("THE WHOLE HOUSEHOLD"): remove it, then pair it again with `--member`.

## Adding a paper from the phone

`"deposit": true` lets **some** phones send papers to Paperless: a photo of one or more pages, a file, or the Android "Share" menu once the page is installed. Off by default.

1. In Paperless, create a separate user who may **only** add documents and see their own tasks, then its API token.
2. Give that token in `HEARTHOLD_PAPERLESS_DEPOSIT_TOKEN` (or `HEARTHOLD_PAPERLESS_DEPOSIT_TOKEN_FILE`). Hearthold refuses to start if it is the same as the reading or the triage token.
3. Pair the phone with `--deposit`: `hearthold home pair --household --deposit --config …`. A phone already paired does not gain this right: pair it again.

- **The AI stays read-only**: no MCP tool receives this token or can add a paper.
- PDF, JPEG, PNG, WebP and TIFF, 30 MB at most, 60 per hour and per phone. Hearthold keeps no copy on its disk.
- Nothing leaves from "Share" until you press "Send".
- In Paperless, a paper added through the API belongs to the account that sends it, so the reading account does not see it. Create a Paperless workflow (trigger: consumption started) that removes this owner. **A paper without an owner is visible to every Paperless account that may view documents**, until you give it one.

## What is protected

- Same [privacy rules](confidentialite.en.md) as for the AI, same separation between [members](membres.en.md).
- Each phone has its own key, which opens this page only. Hearthold keeps a fingerprint of it, not the key. A phone not used for 180 days is forgotten.
- The data is not stored on the phone. When the box cannot be reached, the page says so and shows nothing old.
- **After restoring a backup** without the box, a phone removed since could come back: empty `state_dir`, then pair the phones again.
