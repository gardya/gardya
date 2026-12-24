# Triage IA des nouveaux papiers

[English version](triage.en.md)

`hearthold triage` regarde les documents ajoutés à Paperless depuis son dernier passage et **propose**, pour les champs **vides** seulement : un titre (quand le titre actuel est générique, « Scan 0001 », « IMG_4512 », ou le nom du fichier), un type, un correspondant, une échéance et son objet.

`hearthold triage` **n'écrit rien** dans Paperless : il affiche les propositions et les garde dans un fichier. Les écrire est une seconde commande, explicite, qui nomme le passage : `hearthold triage --apply <run>` (voir « Appliquer, annuler »).

C'est une commande, pas un outil MCP : l'IA que vous interrogez via Hearthold ne peut ni la lancer, ni dépenser à votre place. Lancez-la à la main, depuis un cron, ou chaque jour à heure fixe (voir « Chaque jour, tout seul »).

```sh
hearthold triage --demo                     # foyer fictif, modèle factice, aucun appel réseau
hearthold triage --config config/hearthold.json
hearthold triage --since 2026-12-01 --config …   # repartir d'une date
```

## Modèle

N'importe quelle API compatible OpenAI : Ollama, Mistral, LiteLLM, vLLM, OpenAI… Hearthold n'impose **ni modèle ni fournisseur**.

```json
"triage": { "enabled": true },
"llm": { "url": "http://ollama:11434/v1", "model": "…" }
```

La clé éventuelle va dans `HEARTHOLD_LLM_KEY` (ou `HEARTHOLD_LLM_KEY_FILE`). Hearthold refuse d'envoyer une clé en http vers une adresse qui n'est pas locale ou privée, et avertit au démarrage si les extraits partiraient en clair vers l'extérieur.

Si le fournisseur refuse la clé ou signale un quota (HTTP 401, 403, 429), Hearthold s'arrête net, sans réessayer. Une erreur serveur ou un délai dépassé est réessayé une fois.

## Ce qui part vers le modèle

Tout se décide dans le code, avant l'appel :

| Document | Envoyé ? |
|---|---|
| Type autorisé (`privacy.documents.allowed_types`) | oui |
| Type refusé ou « date seule » | **jamais**, même pas le titre |
| Titre ou texte qui ressemble à des codes de récupération (`block_patterns`) | jamais |
| Titre ou texte qui correspond à `privacy.documents.sensitive_patterns` (bulletin de salaire, relevé de compte, ordonnance, arrêt de travail, payslip, bank statement…) ou à `triage.never_send` (mots de passe, identifiants) | jamais |
| Sans type | **non par défaut** (voir plus bas) |

Pour un document envoyé : son titre actuel, sa date, et un extrait du texte nettoyé, **masqué** (IBAN, n° de sécurité sociale, cartes, longs numéros) et tronqué à `triage.max_chars` (3 000 caractères). Jamais ses notes, ses tags, son propriétaire ni ses champs personnalisés.

Les listes de choix ne sont envoyées que si le champ est à remplir : les types **autorisés** seulement, et seulement les correspondants liés à au moins un document d'un type autorisé. Un médecin qui n'apparaît que sur des papiers Santé n'est donc jamais envoyé. Ajoutez dans `triage.exclude_correspondents` ceux qui ne doivent jamais partir : ils ne sont pas proposés, le correspondant d'un document est envoyé vide s'il en fait partie, et leur nom est remplacé par `[CORRESPONDENT]` dans le titre et l'extrait (accents et casse ignorés).

**Pourquoi les documents sans type ne partent pas par défaut.** Ce sont justement ceux que le triage aiderait le plus, mais une fiche de paie ou un compte-rendu médical pas encore classé y ressemble à n'importe quel autre papier. `sensitive_patterns` en rattrape une partie, pas tout. Passez `triage.untyped` à `"send"` si vous l'acceptez, de préférence avec un **modèle local** (Ollama) : alors rien ne quitte la maison.

## Ce qui revient du modèle

La réponse est traitée comme une donnée non fiable (un PDF peut contenir des instructions) :
- type et correspondant : seulement un nom des listes envoyées, rien n'est jamais créé ;
- titre : 3 à 128 caractères, sans lien, sans balise, sans identifiant (IBAN…) ;
- échéance : une vraie date, entre 30 jours avant et 3 ans après aujourd'hui, et seulement si le champ `privacy.documents.deadline_field` existe dans Paperless et est vide (l'objet va dans `deadline_label_field` s'il est configuré) ;
- toute autre clé est ignorée.

## Chaque jour, tout seul

Éteint par défaut. Avec `triage.schedule`, `hearthold serve --http` lance le triage une fois par jour :

```json
"triage": { "enabled": true, "state_dir": "/data", "schedule": { "at": "03:00", "timezone": "Europe/Paris", "max_docs": 10 } }
```

- **Des propositions seulement**, comme la commande : rien n'est écrit dans Paperless, même avec `write: true`. Le journal du serveur donne le numéro du passage et la commande `--apply` à lancer, sans aucun titre.
- Mêmes règles de confidentialité et mêmes plafonds par jour ; `max_docs` (10) limite en plus les documents envoyés par ce passage. Le reste attend le lendemain.
- Machine éteinte à l'heure dite : le passage a lieu à son retour, le même jour. Après un échec (Paperless arrêté…), le suivant a lieu le lendemain et reprend là où le triage en était.
- `state_dir` doit être accessible en écriture : dans l'image, `/config` est en lecture seule, prenez `/data`. Sinon le serveur l'écrit dans son journal et ne lance rien.
- Sans effet avec `--stdio` et dans la démo.

Un seul triage tourne à la fois : une commande lancée pendant un autre passage est refusée.

## Appliquer, annuler

```sh
hearthold triage --apply 20261220-140126-e1ec --config …
hearthold triage --undo  20261220-140126-e1ec --config …
```

Il faut **les deux** :
- `triage.write: true` dans la configuration ;
- `HEARTHOLD_PAPERLESS_WRITE_TOKEN` : le jeton d'un utilisateur Paperless qui a le droit « modifier » sur les documents (et « voir » sur les types, correspondants et champs personnalisés). Il n'est lu que par `--apply` et `--undo` ; le serveur MCP garde son jeton en lecture seule et ne connaît pas celui-ci.

`--apply` affiche d'abord le récapitulatif (« 12 field(s) on 8 document(s)… »), puis, document par document :
- relit le document et **l'ignore s'il a changé depuis la proposition** (`modified` différent) ;
- n'écrit un champ que s'il est **toujours vide** (ou, pour le titre, toujours le même titre générique) ;
- n'utilise que des types et correspondants qui existent : rien n'est créé, rien n'est supprimé ;
- garde les autres champs personnalisés tels quels.

Pas de confirmation interactive (pour pouvoir le lancer depuis un cron) : nommer le passage est la confirmation. Un passage déjà appliqué est refusé.

`--undo` remet la valeur d'origine de chaque champ écrit, **seulement si la valeur est encore celle que Hearthold a écrite** : ce que quelqu'un a modifié depuis est laissé tel quel, et signalé.

Les valeurs d'origine et nouvelles sont dans le fichier du passage (mode 600) ; le journal d'audit ne reçoit que les numéros de documents et les noms de champs.

## Coût

- Plafonds par jour : `max_docs_per_day` (20) et `max_tokens_per_day` (200 000), vérifiés **avant** chaque appel. Ce qui reste est repris au passage suivant.
- Chaque passage affiche les jetons estimés et réels, et un coût si vous renseignez `price_per_mtok` (`{ "input": 0.1, "output": 0.3, "currency": "EUR" }`, prix pour un million de jetons).
- Un document refusé par les règles de confidentialité est marqué traité : il ne coûte rien et n'est pas réévalué à chaque passage (utilisez `--since` après avoir changé les règles).

## Fichiers

Dans `triage.state_dir` (`state/` par défaut) :
- `triage/state.json` : le curseur et les compteurs du jour ; `triage/schedule.json` : le jour du dernier passage quotidien ;
- `triage/<run>.json` (mode 600) : les propositions, **avec les titres des documents**. Supprimés après `keep_runs_days` (90 jours).

Le journal d'audit ne reçoit que des identifiants : quels documents ont été envoyés au modèle, lesquels ont été retenus.

## Réglages

| Clé | Défaut | |
|---|---|---|
| `enabled` | `false` | |
| `write` | `false` | `true` pour permettre `--apply` / `--undo` (avec le jeton d'écriture) |
| `untyped` | `"deny"` | `"send"` pour envoyer les documents sans type |
| `fields` | titre, type, correspondant, échéance | champs à proposer |
| `schedule` | `null` | passage quotidien : `at` (« 03:00 », 23:55 au plus tard), `timezone` (`Europe/Paris`), `max_docs` (10) |
| `max_docs_per_day`, `max_tokens_per_day` | 20, 200 000 | |
| `max_chars` | 3 000 | taille de l'extrait envoyé |
| `since_days` | 7 | premier passage : documents des N derniers jours |
| `generic_titles` | scan, img, doc, dates… | motifs d'un titre à remplacer |
| `never_send` | mots de passe, identifiants | motifs qui interdisent l'envoi, en plus de `privacy.documents.sensitive_patterns` |
| `exclude_correspondents` | `[]` | |
| `state_dir`, `keep_runs_days` | `state`, 90 | |
| `price_per_mtok` | `null` | |
