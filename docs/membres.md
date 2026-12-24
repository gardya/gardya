# Membres du foyer

[English version](membres.en.md)

Par défaut, Hearthold sert **le foyer** : un jeton (`HEARTHOLD_TOKEN`) qui voit tout ce que les règles de confidentialité autorisent. Quand plusieurs personnes utilisent l'assistant, chacune peut avoir **son propre jeton**, qui ne voit que ses données et celles du foyer marquées comme communes.

Cela sert aussi quand quelqu'un s'en va (séparation, colocation qui se termine, enfant qui part) : ses données sont déjà rangées à son nom.

## Principe

1. **Le périmètre d'abord, les règles ensuite.** Chaque source est réduite au périmètre du membre avant que les règles de confidentialité s'appliquent. Un document d'un autre membre n'existe pas pour lui : il n'est ni montré, ni compté parmi les documents écartés, et le demander par son numéro répond « introuvable ». Ses propres documents confidentiels restent refusés comme d'habitude.
2. **Refus par défaut.** Une donnée attribuée à personne est **masquée** pour les membres (`members_unassigned: "hidden"`). Pour la partager, marquez-la comme commune (`shared`), ou passez `members_unassigned` à `"shared"` en connaissance de cause : un papier jamais tagué, comme la carte d'identité d'un autre, deviendrait visible de tous.
3. **Le jeton du foyer voit tout**, comme sans membres. Gardez-le pour l'administrateur.
4. **Chaque appel est tracé** avec son auteur dans le journal d'audit (`client` : l'identifiant du membre, ou `household`).

## Configuration

```json
"members": [
  { "id": "camille", "name": "Camille", "paperless_tags": ["Camille"], "calendars": ["Camille"],
    "accounts": ["Compte Camille"], "subscription_payers": ["Camille"], "photo_owners": ["<id Immich de Camille>"] },
  { "id": "sacha", "name": "Sacha", "paperless_tags": ["Sacha"] }
],
"shared": { "paperless_tags": ["Commun"], "calendars": ["Famille"], "accounts": ["Compte joint"] },
"members_unassigned": "hidden"
```

- `id` : 1 à 32 caractères parmi `a-z`, `0-9` et `_`, unique. Il donne le nom des secrets : `HEARTHOLD_TOKEN_CAMILLE`.
- Une donnée appartient à un membre si **l'un** de ses critères correspond ; à `shared` si l'un des critères communs correspond (le commun l'emporte). Noms comparés sans accents ni majuscules.

| Clé | Source | Ce qui est comparé |
|---|---|---|
| `paperless_tags` | Paperless | les tags du document (**méthode recommandée**) |
| `paperless_owners` | Paperless | le propriétaire du document, par son **numéro** d'utilisateur Paperless |
| `calendars` | CalDAV | le nom de l'agenda, ou son **chemin** sur le serveur (`camille/perso`) |
| `accounts` | Actual | le nom du compte (les montants budgétés, qui concernent tout le budget, suivent `members_unassigned`) |
| `subscription_payers` | Wallos | le payeur de l'abonnement (membre du foyer dans Wallos) |
| `photo_owners` | Immich | l'identifiant de l'utilisateur Immich propriétaire de la photo |

**Noms ambigus.** Si un nom désigne plusieurs agendas (deux « Perso » quand `caldav.url` couvre les agendas de plusieurs personnes) ou plusieurs comptes Actual, il n'attribue **rien** : ces éléments restent non attribués, donc masqués pour les membres, un avertissement est écrit dans le journal et `hearthold check` le signale. Pour un agenda, donnez son chemin (`camille/perso`) ; pour un compte, renommez-le dans Actual.

**Pourquoi les tags plutôt que le propriétaire Paperless.** Le compte de Hearthold dans Paperless est en lecture seule et n'a pas besoin de voir la liste des utilisateurs (moindre privilège) : il connaît le *numéro* du propriétaire d'un document, pas son nom. Les tags se posent et se vérifient dans l'interface, et un tag « Commun » rend le partage explicite. Le compte doit pouvoir **voir les tags** ; sans ce droit, aucun document tagué n'est attribué, donc les membres ne voient rien (refus par défaut).

**Trouver le numéro d'un utilisateur Paperless** (pour `paperless_owners`) : en administrateur, ouvrez `https://votre-paperless/admin/auth/user/`, cliquez sur l'utilisateur : le numéro est dans l'adresse (`/admin/auth/user/3/change/`). Ou ouvrez un de ses documents par l'API, `https://votre-paperless/api/documents/<id>/`, et lisez le champ `owner`.

**Trouver l'identifiant Immich d'un utilisateur** : Administration → Utilisateurs → l'utilisateur : l'identifiant est dans l'adresse.

## Jetons

| Secret | Rôle |
|---|---|
| `HEARTHOLD_TOKEN_<ID>` | jeton MCP du membre (32 caractères au moins). Sans lui, le membre n'est pas servi en HTTP. |
| `HEARTHOLD_CALENDAR_TOKEN_<ID>` | facultatif : son flux `calendar.ics`, limité à **ses** échéances et aux communes. |

- Tous les jetons et clés d'agenda doivent être **différents** (foyer et membres) : Hearthold refuse de démarrer sinon. Une clé d'agenda n'ouvre pas `/mcp`, et un jeton MCP n'ouvre pas l'agenda.
- **Un membre ne récupère jamais tout par l'agenda** : sans `HEARTHOLD_CALENDAR_TOKEN_<ID>`, il n'a pas de flux ; la clé du foyer (`HEARTHOLD_CALENDAR_TOKEN`) donne tout et ne doit pas lui être confiée.
- En local (stdio), Hearthold sert **le foyer entier** : celui qui lance le processus a déjà accès à la configuration et aux secrets. Pour donner à un poste la vue d'un seul membre : `hearthold serve --stdio --member camille`.
- `hearthold check` liste les membres et dit quels jetons sont présents.

## Quand quelqu'un s'en va

Deux commandes, qui **n'écrivent rien nulle part** : Hearthold ne fait que lire ses sources, et c'est une personne qui exécute le plan dans chaque application.

- `hearthold member report camille --config …` : l'inventaire de ce qui lui est attribué, source par source. Papiers (numéro, lien, type, et titre seulement si les règles de confidentialité l'autorisent : une fiche de paie n'apparaît que par son numéro et son type), agendas, comptes du budget, abonnements qu'elle paie, utilisateurs Immich, et nombre d'appels faits avec son jeton. Ce qui est commun n'y figure pas ; ce qui est attribué à elle **et** à un autre membre est signalé à part (« jointly with »), pour décider qui le garde. Jamais de contenu.
- `hearthold member remove camille --config …` : le plan de sortie. Le bloc à retirer de la configuration (avec la liste `members` qui reste), les secrets à supprimer (`HEARTHOLD_TOKEN_CAMILLE`, `HEARTHOLD_CALENDAR_TOKEN_CAMILLE`), puis, source par source, quoi faire de chaque élément (exporter, transférer, fermer, résilier), et une check-list pour ce qui est hors des applications (mots de passe partagés, accès, appareils, contrats aux deux noms).

`--json` donne la même chose en JSON, pour l'archiver ou le traiter. Une fois le bloc retiré et Hearthold redémarré, son jeton et sa clé d'agenda sont refusés : c'est le seul effet immédiat, et c'est vous qui le faites.

## Écriture dans l'agenda

Si `caldav.write` est activé, un membre ne reçoit l'outil `create_reminder` que si `caldav.write_calendar` est nommé **et** fait partie de son périmètre (par exemple l'agenda commun).

## Limites

- Le périmètre repose sur votre rangement : un papier tagué au mauvais nom sera vu par la mauvaise personne. `hearthold check` et le journal d'audit aident à vérifier.
- Les montants budgétés d'Actual concernent tout le foyer : ils ne sont montrés aux membres que si `members_unassigned` vaut `"shared"`.
- Un papier qui porte une étiquette que le compte de Hearthold ne peut pas lire (elle appartient à un autre compte Paperless) est masqué aux membres, même avec `"shared"`, sauf s'il leur est attribué autrement. Dans Paperless, retirez le propriétaire de cette étiquette ou donnez à ce compte le droit de la voir ; `hearthold check` compte ces papiers.
- Recherche dans les papiers : Hearthold parcourt jusqu'à 1 000 résultats du foyer pour trouver ceux du membre. Au-delà, une recherche plus précise les fait remonter.
- Un virement entre le compte d'un membre et le compte commun est un virement interne au budget : il n'apparaît dans les dépenses de personne.
