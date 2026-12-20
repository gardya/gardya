# Installation guidée : `gardya init`

`gardya init` écrit une première configuration à partir de ce que Paperless dit de lui-même : les noms des types de documents, les champs personnalisés et les droits du jeton.

- Il lit **des noms et des droits, jamais un document**, et n'envoie rien ailleurs qu'à votre Paperless.
- Il n'écrit **aucun secret** : `.env` contient les noms des variables, vides, à remplir (fichier en mode 600).
- Il **n'écrase rien** : si un fichier existe, il refuse ; avec `--force`, il garde d'abord une copie datée (`.env.bak-20261220-153000`).

```sh
gardya init --demo                 # sans Paperless : les types de la famille Martin, et ce qui serait écrit
export GARDYA_PAPERLESS_TOKEN=…    # le jeton de l'utilisateur en lecture seule (voir plus bas)
gardya init                        # questions, puis config/gardya.json, config/privacy.json et .env
gardya init --yes --paperless-url http://paperless:8000 --out /srv/gardya   # sans questions
```

## Jeton Paperless

Gardya n'a besoin que de **lire**. Dans Paperless (Paramètres → Utilisateurs et groupes) :

1. créez un utilisateur `gardya`, sans droit d'administration ;
2. donnez-lui seulement le droit **« voir »** sur : documents, types de document, correspondants, tags, champs personnalisés ;
3. connectez-vous avec lui et créez son jeton d'API (Mon profil → Jeton d'API) ;
4. mettez-le dans `GARDYA_PAPERLESS_TOKEN` (ou dans un fichier désigné par `GARDYA_PAPERLESS_TOKEN_FILE`).

Un utilisateur réduit à ces droits ne peut pas lire ses réglages d'interface : `gardya init` affiche alors « permissions unknown », c'est normal. Pour qu'il vérifie lui-même les droits, ajoutez le droit « voir » sur les réglages d'interface (UI settings). Quand il les voit, `gardya init` **s'arrête** si le jeton peut ajouter, modifier ou supprimer des documents, ou s'il est superutilisateur (`--accept-write-token` pour passer outre, à vos risques). Sinon, vérifiez à la main les points 1 et 2. `gardya init` n'appelle jamais `/api/profile/` (qui renvoie le jeton) ni `/api/documents/`.

Sans le droit « voir » sur les tags, tout fonctionne, sauf les membres du foyer définis par tag ([membres.md](membres.md)).

## Ce qu'il propose

**Ce que l'IA peut lire**, type par type, d'après le nom (français ou anglais, accents ignorés) :

| Proposition | Mots reconnus (extrait) |
|---|---|
| refusé | santé, médical, ordonnance, paie, salaire, banque, relevé, juridique, avocat, codes, mot de passe, health, payslip, bank, statement, legal, password |
| date seule | identité, passeport, permis, carte vitale, titre de séjour, passport, driving licence, ID card |
| autorisé | facture, contrat, attestation, certificat, courrier, billet, réservation, notice, garantie, devis, impôt, assurance, invoice, contract, letter, ticket, manual, warranty, tax, insurance |

Un mot refusé l'emporte (« Facture santé » est refusé). **Un nom qui n'est pas reconnu est refusé** et marqué « UNKNOWN NAME → refused: check it » dans le tableau, pour que vous le revoyiez. Pendant les questions, tapez par exemple `3 a` (autorisé), `3 d` (date seule) ou `3 r` (refusé) ; Entrée pour valider.

**Les documents sans type sont refusés** dans le profil généré (c'est plus strict que les exemples). Pour les montrer : `"untyped": "allow"` dans `config/privacy.json`.

**L'échéance** : le champ personnalisé de type date dont le nom évoque une échéance (échéance, deadline, due, expiration, limite, renouvellement), et le champ texte qui dit son objet, s'il y en a un.

## Ensuite

1. Remplissez `.env` (`gardya token` donne un jeton pour `GARDYA_TOKEN`).
2. Relisez `config/privacy.json` : c'est la liste de ce que l'IA a le droit de voir.
3. `gardya check`, puis `docker compose up -d`.

Si le dossier de sortie est dans un dépôt git dont le `.gitignore` n'ignore pas `.env`, `gardya init` vous prévient : ajoutez-y la ligne `.env` avant tout commit.

Les autres sources (abonnements, budget, agendas, photos), les membres du foyer et le triage IA se règlent ensuite dans `config/gardya.json` (voir le README, [membres.md](membres.md), [triage.md](triage.md)).
