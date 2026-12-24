# Dossier en un clic : `hearthold dossier`

[English version](dossier.en.md)

Un propriétaire, une banque ou la CAF demande toujours les mêmes papiers. `hearthold dossier` les cherche dans Paperless, les met dans un fichier ZIP et dit ce qui manque.

## Sur la box

```sh
sudo box dossier              # les dossiers connus
sudo box dossier logement     # cherche les papiers, dit ce qui manque, et prépare le fichier
```

La box demande à qui le dossier est destiné, puis affiche une adresse et un QR code. Ouvrez-les sur votre ordinateur ou votre téléphone, à la maison, et téléchargez le fichier : il arrive dans vos téléchargements, comme n'importe quel autre.

- La page ferme au bout de 5 minutes, ou dès que vous appuyez sur Entrée. Son adresse est tirée au hasard ; qui la connaît peut prendre le fichier pendant ce temps.
- Le fichier reste en mémoire, jamais sur le disque de la box, et disparaît avec la page. 100 Mo au plus.
- `sudo box dossier inventaire` y joint les photos de l'album `Inventaire` d'Immich : la box crée l'album la première fois, et la clé qui ouvre ces photos est effacée à la fin de la commande.
- `sudo box dossier --help` montre les options. Ce sont celles décrites plus bas, sans `--config` ni `--out`.

## La commande

```sh
hearthold dossier --config …                        # les dossiers connus
hearthold dossier logement --dry-run --config …     # la liste seulement, sans fichier
hearthold dossier logement --out /data/dossier.zip --config …
hearthold dossier logement --for "Camille" --config …   # les papiers personnels de Camille seulement
hearthold dossier impots --year 2025 --config …     # les justificatifs des revenus 2025
hearthold dossier logement --recipient "Agence Dupont" --config …   # un seul PDF, marqué à ce nom
hearthold dossier logement --demo                   # foyer fictif, liste seulement
```

- **Sans IA** : c'est une commande, pas un outil MCP. L'assistant ne peut pas la lancer et ne reçoit rien.
- **Vérifiez chaque papier avant d'envoyer le fichier** : la recherche se fait sur le titre et le type, un document mal nommé peut manquer ou se glisser dans le lot.
- Pour chaque demande, les documents les plus récents sont pris, s'ils ne sont pas trop anciens.
- Dans le ZIP, un fichier porte le nom de la demande et sa date (« 02 - Avis d'impôt sur le revenu - 2026-08-01.pdf »), jamais son titre Paperless.
- Un fichier existant n'est jamais remplacé. Le ZIP n'est lisible que par son propriétaire (mode 600) et n'est pas chiffré : effacez-le après l'envoi.
- **Plusieurs adultes ?** `--for "Camille"` ne prend, parmi les papiers personnels (identité, salaire, impôts…), que ceux qui portent ce nom dans le titre, le correspondant ou les tags. Les papiers communs (quittances, factures) restent. `--member ID` se limite aux papiers visibles par un membre configuré ([membres.md](membres.md)).
- Une pièce d'identité dont l'échéance est passée n'est pas prise : la commande dit qu'elle a expiré.
- `impots` cherche les justificatifs d'une année de revenus (`--year`, l'année dernière par défaut) : l'année écrite dans le titre ou, sans elle, un document daté entre janvier de cette année et juin de la suivante. La liste ne remplace pas impots.gouv.fr.

## Un seul PDF, marqué au nom du destinataire

`--recipient "Agence Dupont"` met tous les papiers dans un seul PDF. Chaque page porte en travers « Document exclusivement destiné à Agence Dupont » : si le fichier circule, on sait à qui vous l'aviez envoyé, et il se réutilise moins facilement ailleurs.

- Ce marquage **décourage, il ne protège pas** : quelqu'un d'équipé peut l'enlever.
- Un papier protégé par un mot de passe, abîmé, ou qui n'est ni un PDF ni une photo (JPEG, PNG, TIFF) ne peut pas y entrer. La commande le dit et donne son lien : envoyez-le à part.
- Le nom fait 60 caractères au plus, en lettres d'Europe de l'Ouest. Un caractère impossible à écrire est refusé, jamais enlevé en silence.
- Limites : 100 Mo par PDF. `inventaire` reste en ZIP, à cause de son tableau.

Le PDF est fait par [Gotenberg](https://gotenberg.dev), que Paperless utilise déjà. Sur la box, tout est réglé. Ailleurs, il faut Gotenberg 8, à partir de la 8.28, sur cette machine ou le réseau local (une autre adresse est refusée) :

```json
"pdf": { "url": "http://gotenberg:3000" }
```

Sans Gotenberg, retirez `--recipient` : les papiers vont dans un ZIP, sans marquage.

## Inventaire pour l'assurance

`hearthold dossier inventaire` rassemble les preuves d'achat des objets de valeur (électroménager, informatique, meubles, vélos, bijoux, outils) : c'est ce qu'un assureur demande après un vol ou un sinistre.

- Le ZIP contient les factures et `inventaire.csv`, à ouvrir dans un tableur : objet, vendeur, date d'achat, prix, fin de garantie, lien.
- Le **prix est lu dans le texte de la facture : vérifiez-le**. Une facture de plusieurs objets donne son total. Il reste vide quand la lecture est douteuse.
- La fin de garantie vient de l'échéance notée dans Paperless ou, sans elle, de deux ans après l'achat (« estimée »).
- Seuls les titres sont comparés : « Facture lave-linge » est trouvé, « Scan 12 » non. Notices, entretiens et locations sont laissés de côté.
- **Gardez une copie hors de la maison** : après un incendie, la box peut avoir disparu aussi.

### Ajouter les photos des objets (Immich, facultatif)

1. Dans Immich, créez un album `Inventaire` et mettez-y les photos des objets : l'appareil, son numéro de série, le bijou.
2. Écrivez dans la description de chaque photo ce que c'est : « Vélo de Sacha, n° 123 ». Jusqu'à la première virgule, ces mots servent à retrouver la facture. Si aucune facture ne correspond, ou plusieurs, la photo reste seule dans le tableau.
3. Créez dans Immich une **seconde** clé d'API, avec `album.read`, `asset.read` et `asset.view`, et donnez-la dans `HEARTHOLD_IMMICH_INVENTORY_KEY`.

Seul cet album est lu, et seulement par cette commande : l'assistant IA n'a pas cette clé et ne peut toujours ouvrir aucune image. Le ZIP contient l'aperçu fait par Immich, pas l'original. Les vidéos sont laissées de côté. Pour un autre nom d'album : `"immich": { "inventory_album": "Assurance" }`.

## Règles de confidentialité

Ce que vos règles retiennent ([confidentialite.md](confidentialite.md)) reste hors du dossier. Avec les règles d'exemple, c'est le cas des **fiches de paie, relevés de compte et pièces d'identité** : la commande en donne le lien Paperless et le motif.

Ces règles protègent de l'IA, et aucune ne lit ce fichier. `--with-private` ajoute donc ces papiers, pour cette commande seulement :

```sh
hearthold dossier logement --with-private --out /data/dossier.zip --config …
```

- Elle montre d'abord les papiers privés qu'elle va ajouter et demande confirmation (`--yes` pour s'en passer).
- Restent dehors dans tous les cas : ce qui ressemble à des codes de récupération, et les documents dont le type manque ou n'est pas reconnu.
- L'ajout est noté dans le journal d'audit, par numéro de document. Aucun réglage ne rend l'option permanente.
- **Supprimez le fichier une fois envoyé** : il n'est pas chiffré.

## Vos propres listes

Cinq dossiers sont fournis : `logement`, `pret`, `caf`, `impots` et `inventaire`. Ce sont des listes usuelles, pas un avis juridique : comparez avec ce qu'on vous demande. Une liste du même nom remplace celle fournie :

```json
"dossiers": {
  "creche": {
    "title": "Inscription à la crèche",
    "papers": [
      { "name": "Justificatif de domicile", "title": ["facture.*electricite", "quittance"], "months": 3 },
      { "name": "Avis d'imposition", "title": ["avis d.impot"], "months": 24 },
      { "name": "Vaccins", "title": ["vaccin"], "type": ["^sante$"] }
    ]
  }
}
```

| Clé | Défaut | |
|---|---|---|
| `name` | | le papier demandé |
| `title`, `type` | | motifs cherchés dans le titre, ou dans le type, du document (l'un des deux suffit ; accents et casse ignorés) |
| `count` | 1 | combien il en faut |
| `months` | aucun | âge maximal, d'après la date du document |
| `valid` | `false` | refuser un document dont l'échéance est passée |
| `person` | `false` | papier personnel, filtré par `--for` |
| `optional` | `false` | ne pas le compter comme manquant |
| `all` | `false` | prendre tous ceux qui correspondent (50 au plus) |
| `any_year` | `false` | ne pas appliquer `--year` à ce papier |

`"year": true`, à côté de `title`, limite toute la liste à une année. `"inventory": true` ne garde que les preuves d'achat et ajoute le tableau.

Limites : 32 Mo par document, 300 Mo par dossier (100 Mo pour un seul PDF).
