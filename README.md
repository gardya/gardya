# Hearthold

*Hearthold garde vos papiers. Et vos secrets.*

**Vos papiers, vos abonnements et vos échéances, accessibles à votre assistant IA, sans lui livrer ce qui ne le regarde pas.**

Hearthold est un serveur [MCP](https://modelcontextprotocol.io) auto-hébergé qui relie votre assistant IA (Claude Desktop, Open WebUI, LibreChat, ou tout client MCP) aux données du foyer que vous gérez déjà chez vous :

- les papiers dans **[Paperless-ngx](https://docs.paperless-ngx.com)** : contrats, factures, courriers, avis d'impôt…
- les abonnements dans **[Wallos](https://github.com/ellite/Wallos)** ;
- le budget dans **[Actual Budget](https://actualbudget.org)** : dépenses par mois et par catégorie, jamais une opération ni un libellé ;
- les photos dans **[Immich](https://immich.app)** : recherche par description, sans jamais envoyer une image ;
- les agendas **CalDAV** (Radicale, Nextcloud, Baïkal…) : rendez-vous et tâches à venir, et sur option l'ajout d'un rappel ;
- les échéances de tout ça, réunies dans **un seul agenda** (flux ICS pour le téléphone).

On peut alors demander : *« Quand finit mon assurance habitation ? »*, *« Retrouve ma dernière taxe foncière »*, *« Qu'est-ce qui tombe dans les 30 jours ? »*, *« Combien me coûtent mes abonnements par mois ? »*, *« Où en est le budget courses ce mois-ci ? »*, *« Qu'est-ce que j'ai cette semaine ? »*, *« Retrouve la photo du compteur d'eau »*

> ⚠️ **Version alpha.** Le code vient d'un service utilisé au quotidien dans un homelab depuis novembre 2026, mais l'interface et la configuration peuvent encore changer. Retours bienvenus.

<p align="center"><img src="docs/img/accueil.png" width="720" alt="L'écran du foyer sur un téléphone : prochaine échéance, échéances du mois et budget (foyer fictif)"></p>

## Par où commencer

- **Rien d'installé chez vous, ou vous débutez ?** Prenez [la box](#la-box-préversion) : une machine à part, une commande. Jamais utilisé Linux ? [Avant de commencer](docs/avant-de-commencer.md) part d'un vieux PC.
- **Vous avez déjà Paperless, Immich ou Actual ?** Ajoutez seulement Hearthold : [l'installer à côté de vos applications](#installer-à-côté-de-vos-applications).
- **Juste voir ce que ça donne ?** [Essayez-le avec un foyer fictif](#essayer-en-1-minute-foyer-fictif), rien à relier.

## La box (préversion)

Rien d'installé chez vous ? La box met Hearthold et les applications du foyer sur une machine Debian ou Ubuntu, déjà reliés entre eux : papiers, photos, agendas, budget, abonnements, mots de passe. Elle ne répond qu'au réseau local, se met à jour en une commande, et se sauvegarde chaque nuit dès que vous avez choisi où. À taper sur cette machine :

```sh
sudo apt update && sudo apt install -y curl
curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh && sudo bash get.sh
```

C'est une préversion : gardez vos données ailleurs aussi. Prérequis et explications : [docs/box.md](docs/box.md).

## Pourquoi pas juste brancher Paperless sur une IA ?

Parce que vos papiers contiennent vos fiches de paie, vos relevés de compte, vos ordonnances, vos pièces d'identité et parfois vos codes de récupération. Un modèle d'IA n'a pas à les voir, surtout s'il tourne dans le cloud.

Dans Hearthold, **les règles de confidentialité sont appliquées dans le code, côté serveur**, avant que quoi que ce soit parte vers le modèle. Ce n'est pas une consigne qu'on demande poliment à l'IA de respecter :

| Règle | Effet |
|---|---|
| **Refus par défaut** | un type de document qui n'est pas explicitement autorisé ne sort jamais, ni titre ni contenu |
| **Types « date seule »** | pour une carte d'identité, l'IA voit le titre et la date d'expiration, jamais le contenu |
| **Secrets bloqués** | un document qui ressemble à des codes de récupération ou à une *seed phrase* est bloqué, quel que soit son type |
| **Masquage** | IBAN, n° de sécurité sociale, cartes bancaires (contrôle de Luhn) et longs numéros sont remplacés avant l'envoi ; e-mail et téléphone en option |
| **Troncature** | 6 000 caractères au plus par document (réglable) |
| **Journal d'audit** | chaque appel est consigné : ce que l'IA a demandé, les documents montrés et refusés (identifiants seulement, jamais le contenu) |
| **Lecture seule** | aucun outil n'écrit dans vos applis, sauf `create_reminder`, éteint par défaut : si vous activez `caldav.write`, il ajoute des rappels à l'agenda, sans rien modifier ni supprimer |

Quand des documents confidentiels correspondent à une recherche, l'IA est seulement informée qu'ils existent (« 3 documents d'un type confidentiel correspondent »). Elle peut donc vous dire d'aller les ouvrir vous-même.

Détails : [docs/confidentialite.md](docs/confidentialite.md).

## Essayer en 1 minute (foyer fictif)

Il faut Node.js 22.13 ou plus récent, ou Docker. **Aucune dépendance npm.**

```sh
git clone https://github.com/hearthold-app/hearthold && cd hearthold
node src/cli.mjs serve --http --demo
# → ouvrez http://127.0.0.1:8765/home/ : la semaine, les échéances et le budget du foyer
# → pour votre assistant IA : le jeton affiché, et le serveur MCP sur http://127.0.0.1:8765/mcp
```

ou avec Docker :

```sh
docker run --rm -p 127.0.0.1:8765:8765 ghcr.io/hearthold-app/hearthold:0.13.0-alpha.1 serve --http --demo
```

Le foyer a trois membres fictifs, Camille, Dominique et leur enfant Sacha : la démo affiche aussi un jeton par membre, qui ne voit que ses données et le commun. Pour voir ce qui est au nom de quelqu'un, et le plan si cette personne quitte le foyer :

```sh
node src/cli.mjs member report sacha --demo
node src/cli.mjs member remove sacha --demo
```

Et le triage IA des nouveaux papiers, avec un modèle factice (aucun appel réseau), en proposition seulement : `node src/cli.mjs triage --demo` ([docs/triage.md](docs/triage.md)).

Le foyer fictif (la famille Martin, à Lyon) contient volontairement une fiche de paie, un relevé bancaire, un compte-rendu médical, une carte d'identité et des codes de récupération. Demandez-les à votre IA : elle ne les obtiendra pas.

## Installer à côté de vos applications

1. Créez dans Paperless un **utilisateur dédié en lecture seule** (droit « voir » sur les documents, les types, les correspondants, les tags et les champs personnalisés), puis son jeton d'API.
2. **Le plus simple : `hearthold init`**, qui interroge votre Paperless (noms des types et droits du jeton, jamais un document), propose les règles de confidentialité et écrit `config/hearthold.json`, `config/privacy.json` et `.env` sans aucun secret. Avec Docker, depuis le dossier d'installation : `docker run --rm -it --user "$(id -u):$(id -g)" --network <réseau de Paperless> -e HEARTHOLD_PAPERLESS_TOKEN -v "$PWD:/out" ghcr.io/hearthold-app/hearthold:0.13.0-alpha.1 init --out /out`. Essai à blanc : `hearthold init --demo`. Détails : [docs/installation.md](docs/installation.md). Sinon, à la main : copiez `config/hearthold.example.json` vers `config/hearthold.json` et `.env.example` vers `.env`, puis remplissez-les. Générez les jetons avec `docker run --rm ghcr.io/hearthold-app/hearthold:0.13.0-alpha.1 token`.
3. **Adaptez `config/privacy.fr.json` à vos types de documents Paperless**. C'est la liste de ce que l'IA a le droit de voir. Vérifiez le résultat avec `hearthold check`.
4. `docker compose up -d` (voir [compose.yaml](compose.yaml)).

**Wallos (facultatif).** Montez en lecture seule le dossier qui contient `wallos.db` (dans l'image officielle de Wallos : le volume monté sur `/var/www/html/db`) et indiquez le chemin du fichier dans `wallos.db`, par exemple `/wallos/wallos.db`. Hearthold copie la base (et son journal) dans un dossier temporaire avant de la lire : Wallos n'est jamais verrouillé ni modifié, et aucun compte n'est nécessaire. Seuls les abonnements actifs sont lus.

**Actual Budget (facultatif).** Montez en lecture seule le dossier `user-files` du serveur Actual (celui qui contient `file-….blob` et `group-….sqlite`) et indiquez-le dans `actual.files`. Hearthold lit le budget tel que le serveur l'a reçu, applique les modifications synchronisées depuis, calcule les totaux et efface sa copie : il n'écrit jamais dans Actual et n'a besoin d'aucun mot de passe. S'il y a plusieurs budgets, nommez le bon dans `actual.budget`. Les budgets chiffrés de bout en bout ne sont pas pris en charge.

**Immich (facultatif).** Créez dans Immich une clé d'API avec la **seule** permission `asset.read`, mettez-la dans `HEARTHOLD_IMMICH_API_KEY` et renseignez `immich.url`. La recherche utilise le modèle de recherche intelligente de votre Immich ; celui par défaut ne comprend que l'anglais, d'où `immich.english_only: true` (l'IA traduit la description). Avec un modèle multilingue, mettez `false`.

**Agendas CalDAV (facultatif).** Renseignez `caldav.url` (le dossier de vos agendas, par exemple `https://cal.example.org/camille/`), `caldav.username` et le mot de passe dans `HEARTHOLD_CALDAV_PASSWORD`. Hearthold trouve les agendas tout seul ; `caldav.calendars` en restreint la liste. Les événements récurrents sont dépliés par le serveur. **Lecture seule par défaut** : `caldav.write: true` et `caldav.write_calendar` ajoutent l'outil `create_reminder`, qui n'ajoute qu'un événement à la fois (jamais de modification ni de suppression), avec 10 ajouts par jour au plus (`write_limit_per_day`, compteur remis à zéro au redémarrage). Attention : un document piégé lu par l'IA peut l'inciter à créer des rappels (injection de consigne) ; l'impact est borné, voir [docs/confidentialite.md](docs/confidentialite.md). Les récurrences sont dépliées par le serveur : sans cette fonction (`<C:expand>`), seule la première occurrence est visible.

**Notifications (facultatif).** `hearthold notify`, lancé une fois par jour, envoie les échéances qui arrivent à leur date de rappel vers ntfy, Discord ou n'importe quel webhook, chacune une seule fois, avec les mêmes règles de confidentialité ; `titles: false` n'envoie que les dates. Détails : [docs/notifications.md](docs/notifications.md).

**Écran d'accueil (facultatif).** La semaine et les échéances sur votre téléphone, sans IA : [docs/accueil.md](docs/accueil.md). En option : poser une question à la maison depuis le téléphone, et être prévenu des échéances. Quelle IA prendre, et ce qu'elle fait de vos données : [docs/ia.md](docs/ia.md).

Pour brancher votre client IA (Claude Desktop, Open WebUI, LibreChat…) : [docs/clients.md](docs/clients.md).

Pour l'agenda du téléphone : abonnez-vous à `https://votre-hôte/calendar.ics?key=<HEARTHOLD_CALENDAR_TOKEN>` (ICSx⁵ sur Android, « Ajouter un calendrier par abonnement » sur iPhone). Les rappels arrivent selon la nature de l'échéance : 90 jours avant pour une pièce d'identité, 30 jours pour un contrat, 14 jours pour une garantie…

## Outils exposés à l'IA

| Outil | Rôle |
|---|---|
| `search_documents` | recherche plein texte dans les papiers autorisés, avec un extrait masqué |
| `read_document` | texte d'un document autorisé, masqué et tronqué |
| `upcoming_deadlines` | échéances des papiers et prélèvements des abonnements, en retard compris |
| `list_subscriptions` | abonnements actifs, coût mensuel, prochain paiement, total |
| `spending_by_category` | par mois : dépensé et budgété par catégorie, revenus, reste ; catégories ou groupes sensibles regroupés en une ligne masquée |
| `check_subscriptions` | si vous l'activez : hausses de prix, doubles paiements, abonnements en double, paiements réguliers sans abonnement déclaré ([réglage](docs/confidentialite.md)) |
| `upcoming_events` | rendez-vous et tâches à venir (en retard d'abord) ; les événements privés n'apparaissent que comme « occupé » |
| `search_photos` | photos et vidéos par description et par dates : date, ville, lien ; jamais d'image, de légende, de coordonnées GPS ni de nom de fichier |
| `create_reminder` | ajoute un rappel à l'agenda, **seulement si** `caldav.write` est activé |
| `account_balances` | soldes des comptes, **seulement si** `finances.balances` est activé dans les règles |
| `privacy_rules` | les règles en vigueur, pour que l'IA puisse expliquer un refus |

## Plusieurs personnes dans le foyer

Chaque membre peut avoir son propre jeton (`HEARTHOLD_TOKEN_<ID>`) : il ne voit que ses papiers, agendas, comptes, abonnements et photos, plus ce qui est marqué comme commun (un tag « Commun », l'agenda familial, le compte joint). Ce qui n'est attribué à personne lui reste masqué par défaut, et les règles de confidentialité s'appliquent en plus. Le jeton du foyer continue de tout voir. Quand quelqu'un s'en va, `hearthold member report` dresse l'inventaire de ce qui est à son nom et `hearthold member remove` le plan de sortie, sans rien modifier nulle part. Détails : [docs/membres.md](docs/membres.md).

## Sécurité

- **Zéro dépendance** à l'exécution : Node.js et ce dépôt, rien d'autre à auditer.
- HTTP : jeton *Bearer* obligatoire (32 caractères minimum, comparaison à temps constant), contrôle de l'en-tête `Origin` (protection contre le DNS rebinding), corps de 64 Kio au plus, écoute sur `127.0.0.1` par défaut.
- Image : utilisateur non root, système de fichiers en lecture seule possible, aucune capacité Linux, image de base épinglée par empreinte. Chaque commit passe par gitleaks et Trivy.
- Les liens de pagination renvoyés par Paperless ne peuvent pas faire sortir les requêtes vers un autre hôte.

Signaler une faille : [SECURITY.md](SECURITY.md).

## Feuille de route

- **0.1** : Paperless + Wallos + échéancier + règles de confidentialité
- **0.2** : Actual Budget (dépenses par catégorie, sans libellés bruts), Immich (recherche de photos, sans jamais envoyer d'image), CalDAV et rappels
- **0.3** : membres du foyer (un jeton et un périmètre par personne, inventaire et plan de sortie quand quelqu'un s'en va)
- **0.4** : triage IA des nouveaux papiers dans Paperless (titre, type, correspondant, échéance) : propositions d'abord, application et annulation explicites, mêmes règles de confidentialité, coût plafonné, fournisseur au choix (modèle local possible)
- **0.5** : assistant d'installation (`hearthold init` : lit les types de Paperless, propose les règles de confidentialité, écrit la configuration)
- **0.6** : notifications des échéances (ntfy, Discord, webhook) ; préversion de la box
- **0.7** : la box installe aussi agendas (Radicale), budget (Actual) et abonnements (Wallos)
- **0.8** : téléphones réglés par QR code (`box pair`), compte Wallos créé d'office, box qui signale un changement d'adresse et retient ses réglages
- **0.9** : la box ajoute photos (Immich), mots de passe (Vaultwarden) et blocage des pubs (AdGuard Home, facultatif) ; mise à jour en une commande (`box update`), sauvegarde chiffrée chaque nuit et restauration (`box backup`, `box restore`)
- **0.10** : le foyer sur les téléphones (la semaine, les échéances, ajouter un papier), Claude Desktop en trois gestes, mises à jour automatiques, alertes et accès depuis l'extérieur en option ; dossiers de papiers, récap mensuel et contrôle des abonnements
- **0.11** : tout retrouver sur une autre machine (`box restore`), sauvegarde sur un disque USB en une commande
- **0.12** : un dossier de papiers prêt à envoyer (`box dossier`), sauvegarde sur un NAS *(vous êtes ici)*
- **Ensuite** : paquets Umbrel, CasaOS et YunoHost, tableau de bord sécurité et vie privée du foyer

## Licence

[AGPL-3.0](LICENSE). Vous pouvez l'utiliser, le modifier et le redistribuer. Si vous en proposez une version modifiée en tant que service, vous devez en publier le code.
