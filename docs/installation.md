# Installation guidée : `hearthold init`

[English version](installation.en.md)

`hearthold init` écrit une première configuration à partir de ce que Paperless dit de lui-même : les noms des types de documents, les champs personnalisés et les droits du jeton.

- Il lit **des noms et des droits, jamais un document**, et n'envoie rien ailleurs qu'à votre Paperless.
- Il n'écrit **aucun secret** : `.env` contient les noms des variables, vides, à remplir (fichier en mode 600).
- Il **n'écrase rien** : si un fichier existe, il refuse ; avec `--force`, il garde d'abord une copie datée (`.env.bak-20261220-153000`).

```sh
hearthold init --demo                 # sans Paperless : les types de la famille Martin, et ce qui serait écrit
export HEARTHOLD_PAPERLESS_TOKEN=…    # le jeton de l'utilisateur en lecture seule (voir plus bas)
hearthold init                        # questions, puis config/hearthold.json, config/privacy.json et .env
hearthold init --yes --paperless-url http://paperless:8000 --out /srv/hearthold   # sans questions
```

## Jeton Paperless

Hearthold n'a besoin que de **lire**. Dans Paperless (Paramètres → Utilisateurs et groupes) :

1. créez un utilisateur `hearthold`, sans droit d'administration ;
2. donnez-lui seulement le droit **« voir »** sur : documents, types de document, correspondants, tags, champs personnalisés ;
3. connectez-vous avec lui et créez son jeton d'API (Mon profil → Jeton d'API) ;
4. mettez-le dans `HEARTHOLD_PAPERLESS_TOKEN` (ou dans un fichier désigné par `HEARTHOLD_PAPERLESS_TOKEN_FILE`).

Un utilisateur réduit à ces droits ne peut pas lire ses réglages d'interface : `hearthold init` affiche alors « permissions unknown », c'est normal. Pour qu'il vérifie lui-même les droits, ajoutez le droit « voir » sur les réglages d'interface (UI settings). Quand il les voit, `hearthold init` **s'arrête** si le jeton peut ajouter, modifier ou supprimer des documents, ou s'il est superutilisateur (`--accept-write-token` pour passer outre, à vos risques). Sinon, vérifiez à la main les points 1 et 2. `hearthold init` n'appelle jamais `/api/profile/` (qui renvoie le jeton) ni `/api/documents/`.

Sans le droit « voir » sur les tags, tout fonctionne, sauf les membres du foyer définis par tag ([membres.md](membres.md)).

**Que l'utilisateur `hearthold` voie vraiment les documents.** Paperless donne chaque document au compte qui l'ajoute, et seulement à lui : avec le seul droit « voir », l'utilisateur `hearthold` ne trouve rien. Deux façons de régler ça :

- **pour les nouveaux documents** : un workflow (Paramètres → Workflows → Créer) avec le déclencheur « Document ajouté », sans filtre, et l'action « Affectation » → Autorisations → *Afficher* : utilisateur `hearthold`. C'est ce que fait la box ;
- **pour les documents déjà là** : dans la liste des documents, tout sélectionner → Autorisations → ajouter `hearthold` en lecture, sans retirer le propriétaire.

Les règles de confidentialité de Hearthold décident ensuite de ce que l'IA a le droit de voir : donner la lecture de tout à ce compte ne donne rien de plus à l'IA.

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

1. Remplissez `.env` (`hearthold token` donne un jeton pour `HEARTHOLD_TOKEN`).
2. Relisez `config/privacy.json` : c'est la liste de ce que l'IA a le droit de voir.
3. `hearthold check`, puis `docker compose up -d`.

Si le dossier de sortie est dans un dépôt git dont le `.gitignore` n'ignore pas `.env`, `hearthold init` vous prévient : ajoutez-y la ligne `.env` avant tout commit.

Les autres sources (abonnements, budget, agendas, photos), les membres du foyer et le triage IA se règlent ensuite dans `config/hearthold.json` (voir le README, [membres.md](membres.md), [triage.md](triage.md)).

## Vérifier l'image (facultatif)

À partir de la version qui suit 0.13.1-alpha.1, l'image Docker est signée. Avec [cosign](https://docs.sigstore.dev/cosign/system_config/installation/) 3, remplacez les deux `VERSION` :

```sh
cosign verify ghcr.io/hearthold-app/hearthold:VERSION \
  --certificate-identity "https://github.com/hearthold-app/hearthold/.github/workflows/release.yml@refs/tags/vVERSION" \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

La réponse doit donner une empreinte `sha256:…`. Dans votre `compose.yaml`, écrivez `ghcr.io/hearthold-app/hearthold@sha256:…` : c'est exactement l'image vérifiée. Sur la box, il n'y a rien à faire : l'archive signée contient déjà cette empreinte.
