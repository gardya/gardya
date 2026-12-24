# A bundle of papers in one command: `hearthold dossier`

[Version française](dossier.md)

A landlord or a bank always asks for the same papers. `hearthold dossier` finds them in Paperless, puts them in a ZIP file and says what is missing.

**The lists that come with it are French**: `logement` (renting a home), `pret` (a loan), `caf` (family benefits), `impots` (income tax) and `inventaire` (home inventory). For another country, write [your own lists](#your-own-lists).

## On the box

```sh
sudo box dossier              # the known files
sudo box dossier logement     # looks for the papers, says what is missing, and makes the file
```

The box asks who the file is for, then shows an address and a QR code. Open it on your computer or phone, at home, and download the file: it goes to your downloads, like any other.

- The page closes after 5 minutes, or as soon as you press Enter. Its address is random; whoever knows it can take the file during that time.
- The file stays in memory, never on the disk of the box, and goes away with the page. 100 MB at most.
- `sudo box dossier inventaire` adds the photos of the album `Inventaire` of Immich: the box makes the album the first time, and the key that opens these photos is removed at the end of the command.
- `sudo box dossier --help` shows the options: those described below, without `--config` nor `--out`.

## The command

```sh
hearthold dossier --config …                        # the lists available
hearthold dossier logement --dry-run --config …     # what it would take, no file
hearthold dossier logement --out /data/dossier.zip --config …
hearthold dossier logement --for "Camille" --config …   # only Camille's personal papers
hearthold dossier impots --year 2025 --config …     # papers about the income of 2025
hearthold dossier logement --recipient "Agence Dupont" --config …   # one PDF, marked with that name
hearthold dossier logement --demo                   # fictional household, list only
```

- **No AI**: this is a command, not an MCP tool. The assistant cannot start it and receives nothing.
- **Check every paper before you send the file.** The search uses titles and types: a badly named document can be missing, or slip in.
- The most recent documents are taken, unless they are too old. An identity document past its date is not taken.
- In the ZIP, a file bears the name of the request and its date, never its Paperless title.
- An existing file is never replaced. The ZIP can be read by its owner only and is **not encrypted**: delete it once it is sent.
- **Several adults?** `--for "Camille"` only takes, among personal papers, those with that name in the title, the correspondent or the tags. `--member ID` is limited to what a [member](membres.en.md) may see.

## One PDF, marked with the name of the recipient

`--recipient "Agence Dupont"` puts all the papers in one PDF. Each page bears "Document exclusivement destiné à Agence Dupont" (in French: for the sole use of…) across it: if the file goes around, you know who you had sent it to, and it is harder to use elsewhere.

- This mark **deters, it does not protect**: somebody with the right tool can remove it.
- A paper that is protected by a password, damaged, or neither a PDF nor a photo (JPEG, PNG, TIFF) cannot go in it. The command says so and gives its link: send it separately.
- The name has 60 characters at most, in Western European letters. A character that cannot be written is refused, never dropped in silence.
- Limit: 100 MB per PDF. `inventaire` stays a ZIP file, because of its table.

The PDF is made by [Gotenberg](https://gotenberg.dev), which Paperless already uses. On the box, everything is set. Elsewhere, you need Gotenberg 8, from 8.28, on this machine or the local network (any other address is refused):

```json
"pdf": { "url": "http://gotenberg:3000" }
```

Without Gotenberg, leave `--recipient` out: the papers go in a ZIP file, without a mark.

## Home inventory for the insurance

`hearthold dossier inventaire` gathers the proofs of purchase of valuable items (appliances, computers, furniture, bikes, jewellery, tools), which an insurer asks for after a theft or a fire.

- The ZIP holds the invoices and `inventaire.csv`, a table with the item, the seller, the date, the price, the end of the warranty and a link.
- The **price is read in the text of the invoice: check it**. An invoice for several items gives its total. The price stays empty when in doubt.
- The end of the warranty is the deadline noted in Paperless or, without one, two years after the purchase, marked as an estimate.
- Only titles are compared.
- **Keep a copy outside your home**, with photos of the items: a fire can take the box too.

### Add the photos of the items (Immich, optional)

1. In Immich, make an album `Inventaire` and put the photos of the items in it: the appliance, its serial number, the jewel.
2. Write what it is in the description of each photo: "Sacha bike, no. 123". The words up to the first comma are used to find the invoice. If none matches, or several, the photo stays alone in the table.
3. Make a **second** API key in Immich, with `album.read`, `asset.read` and `asset.view`, and give it in `HEARTHOLD_IMMICH_INVENTORY_KEY`.

Only this album is read, and only by this command: the AI assistant does not have this key and still cannot open an image. The ZIP holds the preview made by Immich, not the original. Videos are left out. For another album name: `"immich": { "inventory_album": "Insurance" }`.

## Privacy rules

What your [rules](confidentialite.en.md) withhold stays out. With the example rules, that includes **payslips, bank statements and identity documents**: the command gives their Paperless link and the reason.

These rules protect you from the AI, and no AI reads this file. `--with-private` therefore adds those papers, for this command only:

```sh
hearthold dossier logement --with-private --out /data/dossier.zip --config …
```

It first shows the private papers it will add and asks you to confirm (`--yes` skips the question). Documents that look like recovery codes, or whose type is missing or unknown, always stay out. What was added is noted in the audit log, by document number.

## Your own lists

A list with the same name replaces the one provided:

```json
"dossiers": {
  "nursery": {
    "title": "Nursery registration",
    "papers": [
      { "name": "Proof of address", "title": ["electricity.*bill", "rent receipt"], "months": 3 },
      { "name": "Tax notice", "title": ["tax notice"], "months": 24 },
      { "name": "Vaccines", "title": ["vaccin"], "type": ["^health$"] }
    ]
  }
}
```

| Key | Default | |
|---|---|---|
| `name` | | the paper asked for |
| `title`, `type` | | patterns looked for in the title, or in the type (one is enough; case and accents ignored) |
| `count` | 1 | how many are needed |
| `months` | none | maximum age, from the date of the document |
| `valid` | `false` | refuse a document past its deadline |
| `person` | `false` | personal paper, filtered by `--for` |
| `optional` | `false` | do not count it as missing |
| `all` | `false` | take every match (50 at most) |
| `any_year` | `false` | do not apply `--year` to this paper |

Next to `title`, `"year": true` limits the whole list to one year. `"inventory": true` only keeps proofs of purchase and adds the table.

Limits: 32 MB per document, 300 MB per bundle.
