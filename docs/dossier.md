# Dossier en un clic : `hearthold dossier`

Un propriétaire, une banque ou la CAF demande toujours les mêmes papiers. `hearthold dossier` les cherche dans Paperless, les met dans un fichier ZIP et dit ce qui manque.

```sh
hearthold dossier --config …                        # les dossiers connus
hearthold dossier logement --dry-run --config …     # la liste seulement, sans fichier
hearthold dossier logement --out /data/dossier.zip --config …
hearthold dossier logement --demo                   # foyer fictif, liste seulement
```

- **Sans IA** : c'est une commande, pas un outil MCP. L'assistant ne peut pas la lancer et ne reçoit rien.
- **Vérifiez chaque papier avant d'envoyer le fichier** : la recherche se fait sur le titre et le type, un document mal nommé peut manquer ou se glisser dans le lot.
- Pour chaque demande, les documents les plus récents sont pris, s'ils ne sont pas trop anciens.
- Dans le ZIP, un fichier porte le nom de la demande et sa date (« 02 - Avis d'imposition - 2026-08-01.pdf »), jamais son titre Paperless.
- Un fichier existant n'est jamais remplacé. Le ZIP n'est lisible que par son propriétaire (mode 600) et n'est pas chiffré : effacez-le après l'envoi.
- `--member ID` ne prend que les papiers visibles par cette personne ([membres.md](membres.md)) : utile quand plusieurs adultes ont chacun leur pièce d'identité.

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

Trois dossiers sont fournis : `logement`, `pret` et `caf`. Ce sont des listes usuelles, pas un avis juridique : comparez avec ce qu'on vous demande. Une liste du même nom remplace celle fournie :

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

Limites : 32 Mo par document, 300 Mo par dossier.
