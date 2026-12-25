# Changelog

Format : [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/). Versions : [SemVer](https://semver.org/lang/fr/).

## [Unreleased]

## [0.13.2-alpha.1] - 2026-12-25

**Correction de confidentialité, à installer quelle que soit votre version** : `sudo box update`. La 0.13.1 ne corrigeait qu'une partie du problème.

### Corrigé

- **Confidentialité.** Un test appelle maintenant tout ce que Hearthold peut donner, sur un foyer inventé, et bloque une version si un mot privé en sort. Il a trouvé ceci, corrigé ici :
  - Un papier confidentiel mal classé n'était pas reconnu quand ce qui le trahit était coupé par une fin de ligne (« bulletin / de paie ») ou par un tiret, écrit avec les caractères collés de certains PDF, ou placé après 200 000 caractères. Son titre et son texte pouvaient alors aller à l'IA. Même chose pour des codes de récupération.
  - Un titre qui est un nom de fichier (« bulletin_de_paie », « github-recovery-codes »), un pluriel (« fiches de paie »), des lettres espacées ou une coupure invisible de PDF passaient aussi. Les motifs déjà présents dans votre configuration sont lus dans leur forme élargie, sans rien changer.
  - Un papier piégé (des milliers d'accents empilés) pouvait figer Hearthold près d'une minute.
  - Les notifications au format `json` envoyaient les titres même avec `notify.titles: false`.
  - L'outil `privacy_rules` donnait à l'IA et aux membres le nom des catégories masquées et des agendas privés : il n'en donne plus que le nombre. `hearthold check` les nomme toujours.
  - `hearthold member report` et `member remove` jugeaient un papier sur son titre seul. La liste du tri montrait le titre d'une pièce d'identité sans avoir lu son texte.
  - Un papier reclassé, ou donné à quelqu'un d'autre, pendant que le tri ou un dossier était en cours pouvait encore partir. Le tri proposait à l'IA le nom des expéditeurs de papiers confidentiels mal classés.
  - Une réponse abîmée de Paperless, d'Immich ou du modèle laissait quelques mots de son contenu dans le journal.
- Les échéances ne gardent plus le texte de tous les papiers en mémoire : chacun est jugé, puis oublié.

## [0.13.1-alpha.1] - 2026-12-25

**Correction de confidentialité, à installer si vous avez la 0.13.0 ou une version plus ancienne** : `sudo box update`.

### Corrigé

- Le titre d'un papier confidentiel mal classé pouvait apparaître dans les échéances et dans les résultats de recherche donnés à l'IA, quand ce qui le trahit (« Bulletin de paie »…) arrivait loin dans son texte : ces listes n'en lisaient que le début. Elles jugent maintenant sur le texte entier. Le contenu lui-même était déjà refusé à l'ouverture.

## [0.13.0-alpha.1] - 2026-12-25

**La maison dans la poche : un nouvel écran, une IA que vous choisissez, et des messages sur le téléphone.** C'est une version d'essai : gardez une autre copie de ce qui compte.

- **Rien ne part vers une IA sans vous** : l'assistant est éteint. `sudo box ai on` pour choisir le service, ou un modèle chez vous.
- **Notifications** : proposées sur la box, mais chaque téléphone doit dire oui.
- **Pas encore essayé sur un vrai iPhone ni un vrai téléphone Android** : seulement sur un Android virtuel et dans des navigateurs d'ordinateur. Dites-nous ce que vous voyez.

### Ajouté

- Écran du foyer redessiné : quatre onglets (accueil, agenda, échéances, maison), la prochaine échéance en grand, les montants, une allure Android ou iPhone, et une vraie mise en page sur ordinateur.
- Assistant dans l'écran du foyer, éteint par défaut : poser une question depuis le téléphone, avec les papiers montrés à l'IA sous la réponse, une limite par jour et aucun droit d'écriture.
- Notifications sur le téléphone, éteintes par défaut : les échéances à ne pas manquer, chiffrées de la box jusqu'au téléphone, sans compte ni serveur intermédiaire du projet.
- `sudo box ai on` : choisir l'IA qui répond aux questions, avec un essai avant de changer quoi que ce soit ; la clé n'est jamais dans une commande. `sudo box ai off` coupe et efface la clé.
- `sudo box alerts on --phones` : une panne de la box prévient les téléphones du foyer, en plus ou à la place de ntfy et Discord.

### Amélioré

- Certificat de la box : la page d'accueil reconnaît l'appareil et montre ses étapes en premier (Windows, Android, iPhone et iPad, Mac, Linux), avec les pièges de chacun. Tout se passe dans le navigateur : rien n'est envoyé.
- `box report` parle français sur une box en français, avec une légende. Le nom anglais de chaque ligne reste entre crochets, pour les personnes qui aident.
- Installation : quand Docker ne peut pas être installé, qu'un port est pris ou que la place manque, le message dit quoi faire. Un numéro de disque mal tapé est redemandé au lieu de tout arrêter.
- iPhone et iPad : le certificat de la box est envoyé avec son type, et Safari l'ouvre au lieu de l'enregistrer. Essayé dans des navigateurs d'ordinateur seulement, pas encore sur un vrai iPhone.
- Relier un téléphone : la box rappelle le certificat **avant** d'afficher le code, qui ne dure que 5 minutes, et « Pour commencer » donne les deux étapes dans l'ordre.
- Documentation : `box uninstall --purge` efface aussi les photos et les coffres de mots de passe, c'est maintenant écrit. `create_reminder` est cité comme la seule exception à la lecture seule.

## [0.12.1-alpha.1] - 2026-12-24

**Une installation coupée reprend toute seule avec la même commande.** C'est une version d'essai : gardez une autre copie de ce qui compte.

- **Internet a coupé pendant l'installation ?** Retapez `sudo bash get.sh` : elle continue, sans rien perdre.
- **Débuter sans rien deviner** : [Avant de commencer](https://github.com/hearthold-app/hearthold/blob/main/docs/avant-de-commencer.md) explique les écrans de Debian, les questions de l'installation et quoi faire si elle s'arrête.
- **Sauvegarde vers un stockage qui ne répond plus** : la box le dit en clair.
- **Confidentialité** : un IBAN, un numéro de sécurité sociale ou de carte est maintenant masqué aussi quand ses groupes sont séparés par des espaces insécables (fréquentes dans les PDF), et quand il est écrit en minuscules. Avant, il pouvait partir vers votre IA.

**Bloqué par « cette machine a déjà une box » alors que l'installation n'est pas finie ?** Retapez les deux lignes, la première reprend la commande corrigée :

```sh
curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh
sudo bash get.sh
```

**Pour mettre à jour une box qui marche :** `sudo box update`.

**In English.** **An installation that was cut goes on with the same command.** This is a trial version: keep another copy of what matters.

- **Internet was cut during the installation?** Type `sudo bash get.sh` again: it goes on, and nothing is lost.
- **Starting without guessing**: [Before you start](https://github.com/hearthold-app/hearthold/blob/main/docs/avant-de-commencer.en.md) explains the screens of Debian, the questions of the installer and what to do if it stops.
- **Backup to a storage that no longer answers**: the box says so in plain words.
- **Privacy**: a bank account, social security or card number is now masked too when its groups are separated by no-break spaces (common in PDFs), and when it is written in small letters. Before, it could reach your AI.

**Stuck on "this machine already has a box" although the installation did not finish?** Type the two lines above again: the first one fetches the corrected command.

**To update a box that works:** `sudo box update`. The details below are in French.

### Corrigé

- Installation coupée en route (Internet, fenêtre fermée) : la commande d'installation répondait « cette machine a déjà une box » et conseillait `sudo box update`, qui n'existait pas encore. Elle reprend maintenant l'installation. Même chose après `sudo box uninstall`.
- Reprise d'une installation coupée : si une version plus récente est sortie entre-temps, elle est téléchargée, vérifiée et utilisée. Jamais de retour à une version plus ancienne sans le demander (`HEARTHOLD_VERSION`), et sans GitHub, la version déjà là continue.
- Ctrl+C pendant le téléchargement des applications n'arrêtait pas l'installation : elle recommençait dix secondes plus tard.
- Stockage distant perdu pendant une sauvegarde : la box dit en clair ce qui se passe. Le détail technique de restic ne va plus que dans le journal.
- Installation en français : quelques bouts de phrases restaient en anglais (disque ou processeur refusé).
- « Avant de commencer » : les écrans de Debian qui bloquaient, les questions de l'installation, et que faire si elle s'arrête.

## [0.12.0-alpha.1] - 2026-12-24

**Un dossier à envoyer ? La box rassemble les papiers.** C'est une version d'essai : gardez une autre copie de ce qui compte.

- **Un dossier de location, de prêt ou pour la CAF** : tapez `sudo box dossier logement`. La box cherche les papiers, dit ce qui manque, et ouvre une page pour télécharger le fichier. Donnez le nom du destinataire : il est écrit en travers de chaque page. `sudo box dossier` montre les autres dossiers.
- **L'inventaire pour l'assurance** : `sudo box dossier inventaire` rassemble les factures, et les photos si vous les mettez dans un album « Inventaire » d'Immich.
- **Sauvegarder sur un NAS** : la box accepte le SFTP, que presque tous les NAS proposent. Tapez `sudo box backup setup --repo sftp:compte@nas:/dossier`, puis collez sur le NAS la ligne que la box affiche.

**Pour mettre à jour :** `sudo box update`.

**In English.** **Papers to send? The box gathers them.** This is a trial version: keep another copy of what matters.

- **Papers for a rental, a loan or benefits (in France)**: type `sudo box dossier logement`. The box looks for the papers, says what is missing, and opens a page to download the file. Give the name of the recipient: it is written across each page. `sudo box dossier` shows the other files it knows.
- **The inventory for your insurance**: `sudo box dossier inventaire` gathers the invoices, and the photos if you put them in an album of Immich named « Inventaire ».
- **Back up to a NAS**: the box accepts SFTP, which almost every NAS offers. Type `sudo box backup setup --repo sftp:account@nas:/folder`, then paste on the NAS the line that the box shows.

**To update:** `sudo box update`. The details below are in French.

### Ajouté

- `sudo box dossier logement` : la box cherche les papiers d'une location, d'un prêt ou de la CAF, dit ce qui manque, puis ouvre pendant 5 minutes une page pour télécharger le fichier sur son ordinateur ou son téléphone. Il n'est jamais écrit sur le disque de la box.
- `hearthold dossier logement --recipient "Agence Dupont"` : tous les papiers dans un seul PDF, avec « Document exclusivement destiné à Agence Dupont » en travers de chaque page. Fait sur place par Gotenberg, déjà présent dans la box ([docs/dossier.md](docs/dossier.md)).
- `hearthold dossier inventaire` ajoute les photos des objets, prises dans un album d'Immich que vous choisissez, à côté de leur facture. Facultatif, avec une clé à part que l'assistant IA n'a pas.
- Sauvegarde vers un NAS par SFTP : `sudo box backup setup --repo sftp:compte@nas:/dossier`. La box crée sa clé et montre la ligne à coller sur le NAS.
- Alerte quand les sauvegardes se font mais que leur contrôle hebdomadaire échoue : elles sont peut-être abîmées.

### Corrigé

- Stockage distant qui refuse les clés ou ne répond pas : `box backup setup` restait muet jusqu'à un quart d'heure. Il répond maintenant au bout d'une minute environ, et dit pourquoi en clair.

## [0.11.0-alpha.1] - 2026-12-24

**Si la machine lâche, vos papiers et vos photos se retrouvent.** C'est une version d'essai : gardez une autre copie de ce qui compte.

- **Sauvegarder** : branchez un disque USB, puis tapez `sudo box backup setup`. La box montre les disques et règle le reste. Vos fichiers déjà présents sur le disque restent. Notez sur papier le mot de passe affiché : sans lui, personne ne peut lire les sauvegardes.
- **Tout retrouver sur une autre machine** : installez la box, branchez ce disque, tapez `sudo box restore`. Le guide, pas à pas : [Ma box est morte](https://github.com/hearthold-app/hearthold/blob/v0.11.0-alpha.1/docs/box-morte.md).
- **À l'essai, un nom au lieu d'une adresse** : après `sudo box setup --name hearthold`, la box s'ouvre aussi à `https://hearthold.local`. Il faudra relier de nouveau les téléphones, les agendas et l'assistant IA. Pas encore vérifié sur tous les téléphones.

**Pour mettre à jour :** `sudo box update`. Si la commande finit par « bad array subscript », la mise à jour est faite quand même : ce défaut de la 0.10 en français est corrigé ici.

**In English.** **If the machine dies, your papers and photos can be found again.** This is a trial version: keep another copy of what matters.

- **Back up**: plug in a USB disk, then type `sudo box backup setup`. The box shows the disks and does the rest. The files already on the disk stay. Write the password it shows on paper: without it, nobody can read the backups.
- **Get everything back on another machine**: install the box, plug in that disk, type `sudo box restore`. The guide, step by step: [My box is dead](https://github.com/hearthold-app/hearthold/blob/v0.11.0-alpha.1/docs/box-morte.en.md).
- **On trial, a name instead of an address**: after `sudo box setup --name hearthold`, the box also opens at `https://hearthold.local`. Phones, calendars and the AI assistant must then be connected again. Not yet checked on every phone.

**To update:** `sudo box update`. The details below are in French.

### Ajouté

- `sudo box backup setup` montre les disques branchés et s'occupe du reste : ouvrir le disque choisi à chaque démarrage, préparer un disque neuf après confirmation. Un disque débranché puis rebranché sert de nouveau tout seul.
- Machine morte : sur une box neuve, `sudo box restore` trouve le disque des sauvegardes, demande leur mot de passe et vérifie tout avant de copier. Un guide : [Ma box est morte](https://github.com/hearthold-app/hearthold/blob/v0.11.0-alpha.1/docs/box-morte.md).
- Le mot de passe des sauvegardes est plus facile à recopier. `sudo box status` le rappelle tant que vous n'avez pas confirmé l'avoir noté (`sudo box backup password`).
- Box : `--name hearthold`, à l'essai. La box répond aussi à `hearthold.local`, qui reste valable quand la box internet change son adresse.

### Sécurité

- Box : chaque application est limitée à 1 000 processus. Une application déréglée ne bloque plus toute la machine.

### Corrigé

- Box en français : `box update` s'arrêtait en erreur juste avant d'annoncer la fin, alors que la mise à jour était bien faite. En partant de la 0.10, l'ancienne commande affiche encore une dernière fois « bad array subscript » : la box est à jour quand même.
- L'installation annonçait « La box est prête » même quand sa page d'accueil ne démarrait pas. Elle le vérifie maintenant.
- Sur une machine qui a beaucoup de cœurs et peu de mémoire, la lecture d'un gros PDF ne risque plus de prendre toute la mémoire : Paperless lit moins de pages à la fois.
- `hearthold triage --undo` remet le champ « Échéance » vide s'il l'était avant, au lieu de le retirer du document.

## [0.10.1-alpha.1] - 2026-12-24

Une version de correction. **Pour l'installer :** `sudo box update`.

**In English.** A correction release: on a box without a domain name, each application now receives its own session cookies only; the messages of Hearthold shown by the box are in French too. To install it: `sudo box update`.

### Sécurité

- Box sans nom de domaine : chaque application ne reçoit plus que ses propres cookies de session.
- Membres du foyer : avec `members_unassigned: "shared"`, une donnée dont Hearthold ne peut pas savoir à qui elle est (étiquette illisible, deux comptes ou agendas du même nom) n'est plus montrée à tous.
- La page de `box secrets share` se vide aussi dans l'onglet resté ouvert, au bout de cinq minutes.

### Corrigé

- La recherche d'un membre du foyer trouve ses papiers même quand ceux des autres viennent avant.

### Modifié

- Ce que Hearthold affiche lui-même sur la box est aussi en français (`box remote`, `box devices`, `box invite`, installation). Ses journaux et `--json` restent en anglais.
- La fin de l'installation dit en trois lignes ce que l'IA peut lire, et ne parle plus de réglages qui ne concernent pas une box. Un budget pas encore créé n'est plus annoncé comme une anomalie.

## [0.10.0-alpha.1] - 2026-12-24

La box parle français, le foyer arrive sur les téléphones, Claude Desktop se branche en trois gestes, et la box sait prévenir et se mettre à jour seule si vous le demandez.

**Depuis la 0.9 :** `sudo box update`. Vos données et vos réglages restent en place, et rien de ce qui est en option ne s'allume tout seul. La mise à jour ajoute une règle dans Paperless : chaque nouveau papier porte un champ « Échéance » vide (vous n'en voulez pas ? désactivez-la, sans la supprimer).

**In English.** The box now speaks English or French, following the language of the system. The household comes to your phones (the week, deadlines, adding a paper), Claude Desktop connects in three steps, and the box can warn you and update itself if you ask it to. To update from 0.9: `sudo box update`. Your data and settings stay in place, and nothing optional turns itself on. The update adds one rule to Paperless: every new paper bears an empty "Deadline" field (not wanted? disable the rule, without deleting it). Installing for the first time: [before you start](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/avant-de-commencer.en.md), then [the box](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/box.en.md). The details below are in French.

### Ajouté

**Essayer sans rien installer**
- La démo ouvre aussi l'écran du foyer dans le navigateur (`serve --http --demo`, puis `/home/`), avec une famille inventée : plus besoin d'un assistant IA pour voir à quoi sert Hearthold.

**Installer et utiliser la box**
- Un guide « Avant de commencer », d'un vieux PC à une machine prête, sans rien savoir de Linux ([français](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/avant-de-commencer.md), [anglais](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/avant-de-commencer.en.md)). Toute la documentation existe aussi en anglais, en commençant par [la box](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/box.en.md).
- Une commande installe la dernière version publiée (`box/get.sh`). Elle vérifie d'abord la signature de l'archive, même sur une machine neuve, et n'installe rien si elle n'est pas valable. La fin de l'installation dit quoi faire, dans l'ordre.
- L'installation, les commandes `box`, la page d'accueil et les alertes parlent français ou anglais, selon la langue du système. Pour en changer : `sudo box setup --lang fr` ou `--lang en`.
- La page d'accueil de la box commence par les premiers pas, dans l'ordre : certificat, mots de passe, premier papier, téléphone, adresse à réserver, sauvegarde. Un bouton les replie quand c'est fait.
- `sudo box secrets share` montre les mots de passe sur une page de la box pendant 5 minutes, pour les copier sans les recopier à la main.
- `box apps` montre les applications, en ajoute ou en arrête une. `sudo box setup` relance l'installation, pour réparer ou changer un réglage.
- `sudo box report` prépare un texte à joindre à une demande d'aide, sans rien du foyer : ni nom, ni adresse, ni titre, ni ligne de journal. Rien n'est envoyé.

**Sur les téléphones**
- Un écran du foyer : la semaine et les échéances, sans IA, avec le budget du mois en option. `sudo box devices add` relie un téléphone par un code à usage unique, et on peut le couper à tout moment ([docs/accueil.md](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/accueil.md)).
- Ajouter un papier dans Paperless depuis un téléphone : photo, fichier, ou « Partager » d'Android. Éteint par défaut, autorisé téléphone par téléphone (`sudo box devices add --deposit`).
- `sudo box pair --iphone` règle les agendas d'un iPhone ou d'un iPad par QR code.
- Un guide pour régler les téléphones, application par application ([docs/telephones.md](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/telephones.md)).

**L'assistant IA**
- **Claude Desktop en trois gestes** : télécharger `hearthold.mcpb` sur la page d'accueil de la box, double-cliquer, coller le jeton. Le fichier ne contient pas le jeton et ne parle qu'à cette box ([docs/clients.md](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/clients.md)).
- Outil `check_subscriptions`, éteint par défaut (`privacy.finances.subscription_checks`) : hausses de prix, doubles paiements, abonnements déclarés deux fois, paiements réguliers sans abonnement. Le nom des bénéficiaires non déclarés reste masqué, sauf avec `"all"`.

**La box veille**
- La page d'accueil dit si tout va bien, ou ce qui ne va pas (contrôle toutes les 15 minutes).
- `sudo box alerts on` prévient sur le téléphone (ntfy ou Discord) quand une application ne marche plus, que le disque est presque plein ou que la sauvegarde est en retard.
- Mises à jour automatiques, éteintes au départ (`sudo box update auto on`) : la nuit, seulement si une sauvegarde est réglée, 3 jours après la sortie d'une version. Une version qui a échoué n'est pas retentée toute seule.
- Accès depuis l'extérieur avec Tailscale, seulement si vous le demandez (`sudo box apps add tailscale`) : aucun port à ouvrir, mêmes adresses qu'à la maison.

**Les papiers et le budget**
- Chaque nouveau papier porte déjà le champ « Échéance », prêt à remplir. Avant, il fallait savoir l'ajouter dans Paperless.
- `hearthold dossier logement` (ou `pret`, `caf`, `impots`, ou vos propres listes) rassemble les papiers d'une démarche dans un fichier ZIP et dit ce qui manque. Sans IA ([docs/dossier.md](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/dossier.md)).
- `hearthold dossier inventaire` : les preuves d'achat des objets du foyer pour l'assurance, avec un tableau (date, prix lu sur la facture, fin de garantie).
- Un récap une fois par mois, éteint par défaut (`notify.monthly_recap`) : dépensé et reçu, écart avec l'habitude, budgets dépassés, abonnements et échéances des 30 jours.
- Le triage des nouveaux papiers peut passer chaque jour à heure fixe (`triage.schedule`), éteint par défaut et plafonné. Toujours des propositions seulement ([docs/triage.md](https://github.com/hearthold-app/hearthold/blob/v0.10.0-alpha.1/docs/triage.md)).
- Une fiche à imprimer pour un baby-sitter ou un invité (numéros, allergies, consignes, Wi-Fi avec QR code), depuis la page d'accueil. Ce qu'on y écrit reste dans le navigateur.

### Sécurité
- Chaque application de la box n'atteint plus que ce dont elle a besoin. Les bases de données ne sont joignables que par leur application, et Vaultwarden seulement par la page web de la box. Avant, toutes les applications partageaient un même réseau.
- `--public` n'ouvre plus l'administration d'AdGuard, et son avertissement dit qu'il ouvre toutes les autres applications. Il ne citait que Paperless et Hearthold.
- Sur une machine dont les dossiers transmettent leurs droits (ACL par défaut sur `/opt` ou `/srv`), les mots de passe de l'agenda, les dossiers de données et quelques fichiers de la box pouvaient s'ouvrir à d'autres comptes de la machine. Leurs droits sont maintenant fixés à la création. Un dossier de données déjà créé n'est pas modifié : `sudo ls -ld /srv/hearthold-box/*` montre ses droits.

### Corrigé
- `box` demande lui-même le mot de passe d'administrateur quand il en a besoin, au lieu d'échouer sur une erreur de Docker.
- La documentation faisait installer le travail en cours au lieu de la dernière version publiée.
- Sur une machine lente, l'installation et les mises à jour n'attendent plus deux minutes de trop le démarrage de Wallos.
- L'installation refuse un dossier de données sur un partage réseau ou un disque Windows, et dit pourquoi. Avant, la base des photos ne démarrait pas, sans explication.
- Triage : un seul passage à la fois, et un passage coupé compte dans les plafonds du jour.

## [0.9.0-alpha.1] - 2026-12-24

La box garde aussi les photos et les mots de passe, bloque les pubs si on le demande, se met à jour en une commande et se sauvegarde chaque nuit une fois la destination choisie.

**Depuis la 0.8 :** cette fois encore, relancez `install.sh` à la main (docs/box.md, « Mettre à jour »). Ensuite, `sudo box update` suffit.

### Ajouté
- Box : **photos (Immich)**, avec le compte du foyer et une clé en lecture seule pour Hearthold créés d'office (`box secrets show photos`). Installé par défaut sur les machines de 8 Go ou plus ; une box existante ne le reçoit que si on le demande (`--apps`). Voir docs/box.md.
- Box : `sudo box update` installe la dernière version publiée, après vérification de sa signature. Si une application ne redevient pas saine, l'ancienne version revient avec ses données d'avant ; une mise à jour coupée (panne de courant) est remise en ordre au lancement suivant (docs/box.md).
- Box : **mots de passe (Vaultwarden)**. Inscriptions fermées : `sudo box invite ADRESSE` laisse une personne ouvrir son compte. Jamais relié à Hearthold ; page d'administration injoignable.
- Box : `sudo box backup setup` choisit un dossier (disque USB, NAS monté) ou un stockage distant, puis la box se sauvegarde chaque nuit, chiffrée, sans s'arrêter (restic). `sudo box restore` remet une sauvegarde en place, sur la même box ou sur une nouvelle ; ce que la box contenait est mis de côté. Sur une machine à une autre adresse, les liens donnés par l'assistant suivent (docs/box.md).
- Box : **blocage des pubs (AdGuard Home)**, seulement si demandé (`--apps …,adguard`). Réglé pour un foyer : réseau local seulement, un jour d'historique au lieu de 90, serveur DNS européen avec un secours. Rien ne change à la maison tant que la box internet ne l'utilise pas comme DNS.

### Sécurité
- Box : le dossier `/opt/hearthold-box/hearthold` appartient maintenant à root seul. Depuis la 0.6, il appartenait au compte de numéro 1000 (souvent le premier créé sur la machine), qui pouvait y placer un lien et faire écraser un fichier du système au prochain `install.sh`. Il fallait déjà un compte sur la machine ; rien n'était possible par le réseau. Relancer `install.sh` en 0.9 corrige une box existante.
- Box : `box restore` prépare tout dans un dossier fermé aux autres comptes avant de le mettre en place, pour la même raison.

### Corrigé
- Box : à la première installation, une base de données pouvait être annoncée prête juste avant de redémarrer, et l'application démarrer sans elle.
- Box : après une mise à jour coupée, `box update` refuse de remettre en ordre une box dont le disque de données n'est pas monté (elle repartait vide).
- Box : une machine de 3 Go n'est plus signalée comme trop petite (elle annonce un peu moins de 3 Go utilisables).
- Box : quand l'adresse ou le domaine de la box change, les liens donnés par l'assistant suivent ; une adresse changée à la main dans `hearthold.json` est gardée.
- Box : seuls les ports des applications choisies sont exigés et ouverts (80 et 443 seulement avec un domaine).
- Box : si `install.sh` échoue avant d'avoir appliqué les nouveaux réglages, il dit que la box tourne encore avec les anciens.

### Modifié
- Box : `box update` affiche à la fin les avertissements de l'installation, qui restaient dans son journal.
- Box : le téléchargement des images est retenté si le registre ou le réseau l'interrompt.
- Box : `install.sh` ne demande 20 Go libres qu'à la première installation (2 Go ensuite), et refuse de tourner en même temps qu'une autre commande de la box.
- Box : image Hearthold 0.8.0-alpha.1 figée dans `box/versions.lock` (`box pair` fonctionne avec l'image publiée).

## [0.8.0-alpha.1] - 2026-12-24

La box se règle sur un téléphone par QR code, crée le compte Wallos elle-même et signale quand son adresse a changé.

### Ajouté
- Box : `box status` et `box up` signalent une adresse de machine qui a changé depuis l'installation, et comment réparer ; bail fixe ajouté aux prérequis (docs/box.md).
- Box : `box pair` affiche dans le terminal des QR codes pour régler un téléphone : page d'accueil (certificat, liens), puis agendas dans DAVx5 avec adresse, compte et mot de passe déjà remplis (Android). Générateur de QR codes sans dépendance (`src/qr.mjs`).
- Releases : une archive signée de la box (`hearthold-box-<version>.tar.gz`), figée sur l'image de sa propre version ; elle servira à la future commande `box update`.

### Corrigé
- Box : `install.sh` relancé sans options garde les réglages de la box installée (dossier de données, domaine, langue, applications, `--public`) au lieu de revenir aux valeurs par défaut ; `--local` et `--domain none` pour revenir en arrière. Il refuse de repartir sur un dossier de données vide.
- Box : changer `--lang` sur une box installée ne renomme plus le compte du foyer (agendas, abonnements).
- Box : `install.sh` relancé applique vraiment les nouveaux réglages à une box qui tourne. Avant, Caddy et Hearthold gardaient les anciens : `--local` laissait ouverte une box installée avec `--public`, et une application ajoutée par `--apps` n'était pas servie. Une application retirée par `--apps` est arrêtée (ses données restent). La box est fermée le temps de l'installation.
- Box : un dossier de données dont le nom contient un espace ne casse plus la commande `box`.

### Modifié
- Box : image Hearthold 0.7.0-alpha.1 figée dans `box/versions.lock` (agendas, budget et abonnements fonctionnent avec l'image publiée).

### Sécurité
- Box : le compte du foyer de Wallos est créé pendant l'installation, avant que Wallos soit joignable (`box secrets show subscriptions`) ; avant, le premier visiteur du réseau local en devenait administrateur. Un compte déjà présent est gardé tel quel.

## [0.7.0-alpha.1] - 2026-12-20

La box installe aussi les agendas, le budget et les abonnements, reliés à Hearthold.

### Ajouté
- Box : **agendas (Radicale), budget (Actual) et abonnements (Wallos)**, installés et reliés à Hearthold (`--apps` pour choisir). Radicale : compte du foyer avec un premier agenda, compte `hearthold` en lecture seule ; Actual : mot de passe du serveur choisi par la box ; Hearthold lit les fichiers d'Actual et la base de Wallos en lecture seule. Une application ajoutée plus tard est ajoutée à la configuration existante sans la modifier. `box secrets show agenda|budget`. Voir docs/box.md.

### Modifié
- Box : les ports sont publiés sur l'adresse de la machine seulement (plus sur toutes les interfaces).
- `hearthold check` : un budget pas encore créé dans Actual est un avertissement, plus une erreur ; `hearthold init` ne bloque plus sur un bloc dont le secret arrive plus tard (mot de passe CalDAV, clé Immich).
- Box : image Hearthold 0.6.0-alpha.1 figée dans `box/versions.lock` (la box s'installe désormais hors CI) ; le jeton administrateur de Paperless créé pour le câblage est supprimé de Paperless juste après.

## [0.6.0-alpha.1] - 2026-12-20

Les notifications, et une première préversion de la box (installation en une commande).

### Ajouté
- **La box (préversion)** : `box/install.sh` installe Paperless et Hearthold derrière Caddy en une commande, sur Debian 12+ ou Ubuntu 22.04+ (amd64, arm64). Contrôles de la machine avant tout changement ; Docker proposé depuis son dépôt officiel s'il manque ; secrets générés dans des fichiers en mode 600 ; compte Paperless en lecture seule pour Hearthold, avec un workflow qui lui montre les nouveaux documents ; types de départ FR/EN et champs d'échéance ; configuration écrite par `hearthold init` ; HTTPS par une autorité locale (certificat racine et guide d'installation sur la page d'accueil) ou Let's Encrypt avec `--domain` ; images figées par empreinte dans `box/versions.lock`. Commande `box` : `status`, `secrets show`, `logs`, `up`/`down`, `uninstall [--purge]`. Réinstallation idempotente. Testée en CI par une vraie installation. Pas encore de sauvegarde automatique. Voir docs/box.md.
- Box : **réseau local seulement par défaut**, y compris avec `--domain` (une connexion depuis une adresse publique est coupée par Caddy, ports publiés en IPv4 pour que l'adresse du client reste visible) ; `--public` pour ouvrir, avec un avertissement. `box uninstall --purge` n'efface que les dossiers créés par la box (marqueur `.hearthold-box`, refus de `/` et d'un point de montage, confirmation demandée avant tout arrêt) ; un `--data-dir` qui contient déjà autre chose reçoit un sous-dossier `hearthold-box`. `--ip` et `--domain` contrôlés. Le mot de passe administrateur de Paperless n'est posé qu'à la création (un changement fait dans Paperless survit à la réinstallation) : le câblage utilise un jeton administrateur temporaire, effacé aussitôt.
- `hearthold init --extra FICHIER` (blocs ajoutés à la configuration générée) et `--no-env` ; « RIB » refusé et « quittance » autorisé dans les propositions.
- `hearthold notify` : les échéances qui arrivent à leur date de rappel, envoyées en un message vers ntfy, Discord ou un webhook JSON (`notify.format`, adresse dans `HEARTHOLD_NOTIFY_URL`). Mêmes données et mêmes règles que `upcoming_deadlines` et l'agenda ICS ; chaque échéance annoncée au plus deux fois (date de rappel, puis le jour même, retard de 7 jours rattrapé) ; prélèvements mensuels ignorés par défaut ; état retenu seulement après un envoi réussi (fichier en mode 600) ; `titles: false` pour n'envoyer que les dates ; mentions Discord désactivées ; HTTPS obligatoire hors réseau local ; `--dry-run`, `--demo`. Voir docs/notifications.md.

## [0.5.0-alpha.1] - 2026-12-20

Nouveau nom, et une première configuration guidée.

### Modifié
- **Gardya devient Hearthold** (le nom Gardya est une marque déposée par un tiers). Dépôt `github.com/hearthold-app/hearthold`, image `ghcr.io/hearthold-app/hearthold`, commande `hearthold`, variables d'environnement `HEARTHOLD_*` (au lieu de `GARDYA_*`) et fichier d'exemple `config/hearthold.example.json`. Pour une installation existante : renommer les variables dans `.env` et changer l'image dans le compose ; la configuration et les règles ne changent pas.

### Ajouté
- `hearthold init` : première configuration guidée. Interroge Paperless (noms des types, champs personnalisés, droits du jeton ; jamais un document), propose les règles de confidentialité à partir des noms de types (FR/EN ; un nom inconnu est refusé et signalé), choisit le champ d'échéance, écrit `config/hearthold.json`, `config/privacy.json` et `.env` (noms de variables vides, mode 600) sans aucun secret. S'arrête si le jeton peut écrire (`--accept-write-token` pour passer outre), n'écrase rien sans `--force` (avec sauvegarde datée), avertit si `.env` n'est pas ignoré par git. `--yes` et `--paperless-url` pour une installation sans questions ; `--demo` montre ce qui serait écrit, sans Paperless. Voir docs/installation.md.

## [0.4.1-alpha.1] - 2026-12-20

Correctif de confidentialité : un papier sensible rangé dans un mauvais type (par exemple une fiche de paie classée « Courrier ») pouvait apparaître dans les recherches et les lectures. Mettez à jour.

### Sécurité
- Un document mal classé (une fiche de paie rangée en « Courrier », par exemple) pouvait être renvoyé par la recherche et lu, puisque les règles reposaient sur le type. Nouveau réglage `privacy.documents.sensitive_patterns`, prérempli en français et en anglais (bulletin de salaire, fiche de paie, relevé de compte, relevé d'identité bancaire, ordonnance, arrêt de travail, compte rendu médical, résultats d'analyses, payslip, bank statement…). Testé sur le titre et le texte, sans tenir compte des accents ni de la casse, pour les types autorisés et « date seule » : un document qui correspond est refusé comme un type confidentiel en recherche (compté dans « withheld ») et en lecture, et son échéance ne montre que la date. En recherche, le test porte sur le texte renvoyé par Paperless (titre, début, extrait) ; en lecture, sur le texte complet. Le triage réutilise cette liste ; `triage.never_send` ne garde que ses ajouts. `hearthold check` affiche le nombre de motifs actifs. Voir docs/confidentialite.md, « Papiers mal classés ».
- `privacy.documents.trusted_types` (vide par défaut) : les types partagés exprès malgré leur contenu sensible (par exemple « Fiche de paie »). Un document dont le type est à la fois dans `allowed_types` et `trusted_types` n'est pas soumis à `sensitive_patterns` ; les autres le sont toujours. `hearthold check` les signale. Voir « Poser des questions sur ses revenus ».

## [0.4.0-alpha.1] - 2026-12-20

Le triage IA des nouveaux papiers : des propositions d'abord, puis une application et une annulation explicites.

### Ajouté
- `hearthold triage` : triage IA des nouveaux papiers Paperless, **en proposition seulement** (rien n'est écrit). Titre générique, type, correspondant et échéance proposés pour les champs vides. N'importe quelle API compatible OpenAI (`llm.url`, `llm.model`, `HEARTHOLD_LLM_KEY`), sans modèle imposé. Types refusés, « date seule », `block_patterns` et `triage.never_send` jamais envoyés ; documents sans type non envoyés par défaut ; texte masqué et tronqué ; correspondants proposés limités à ceux des types autorisés. Réponse validée (listes existantes, dates plausibles, titres propres). Plafonds par jour en documents et en jetons, estimation et coût affichés. Aucun appel réseau en démo. Voir docs/triage.md.
- `hearthold triage --apply <run>` / `--undo <run>` : écrit les propositions d'un passage dans Paperless, ou remet les valeurs d'origine. Seulement avec `triage.write: true` et un jeton d'écriture séparé (`HEARTHOLD_PAPERLESS_WRITE_TOKEN`), lu par ces deux commandes seulement. Récapitulatif avant écriture ; document ignoré s'il a changé depuis la proposition ; seulement les champs encore vides ; rien de créé ni de supprimé ; annulation champ par champ, seulement si la valeur est encore celle écrite par Hearthold. Audit : numéros et noms de champs seulement.
- Triage : un correspondant de `triage.exclude_correspondents` n'est plus envoyé comme correspondant du document ; son nom est masqué dans le titre et l'extrait.

## [0.3.0-alpha.1] - 2026-12-20

Les membres du foyer : chacun son jeton et son périmètre, et un plan de sortie propre quand quelqu'un s'en va.

### Ajouté
- Membres du foyer : un jeton par membre (`HEARTHOLD_TOKEN_<ID>`), chaque source réduite à son périmètre (tags ou propriétaire Paperless, agendas, comptes Actual, payeur Wallos, propriétaire Immich) **avant** les règles de confidentialité. Les données attribuées à personne sont masquées par défaut (`members_unassigned`), le commun est explicite (`shared`). Flux `calendar.ics` par membre (`HEARTHOLD_CALENDAR_TOKEN_<ID>`), facultatif. Le jeton du foyer voit tout, comme avant. Identifiants validés, jetons de 32 caractères au moins, tous différents. Auteur de chaque appel dans l'audit. `serve --stdio --member <id>`. Famille Martin fictive dans la démo.
- `hearthold member report <id>` : inventaire de ce qui est attribué à un membre (papiers, agendas, comptes, abonnements, utilisateurs Immich, activité de son jeton), commun exclu, attribution conjointe signalée ; titres seulement si les règles les autorisent, jamais de contenu. `hearthold member remove <id>` : plan de sortie (configuration et secrets à retirer, actions par source, check-list générique). Aucune écriture nulle part. `--json`.
- Démo : les membres de la famille Martin (Camille, Dominique, Sacha, tag « Commun » partagé) sont définis, avec un jeton par membre généré et affiché au démarrage ; `hearthold member report sacha --demo` fonctionne sans configuration.

## [0.2.0-alpha.1] - 2026-12-20

Trois nouvelles sources : le budget, les agendas et les photos, avec les mêmes garanties : lecture seule par défaut, confidentialité appliquée dans le code, zéro dépendance.

### Ajouté
- Connecteur Actual Budget en lecture seule, sans dépendance : lit les fichiers du serveur Actual (montés en lecture seule) et applique les modifications synchronisées depuis le dernier envoi. Outils `spending_by_category` (dépensé, budgété et reste par catégorie, mois par mois ; jamais d'opération ni de libellé) et `account_balances` (désactivé par défaut). Règles `finances` : catégories ou groupes masqués (santé par défaut), soldes, profondeur d'historique. Budget fictif dans la démo.
- Connecteur CalDAV (Radicale, Nextcloud, Baïkal…), sans dépendance : agendas découverts par PROPFIND, événements récurrents dépliés par le serveur, fuseaux horaires convertis. Outil `upcoming_events` (rendez-vous et tâches ouvertes, en retard d'abord ; descriptions et participants jamais transmis ; événements privés, agendas privés et titres ressemblant à des secrets réduits à « Busy »). Outil `create_reminder` désactivé par défaut (`caldav.write`) : ajoute un seul événement avec alarme, sans jamais écraser (`If-None-Match`), plafonné par jour. Règles `calendar` : agendas privés, lieu, horizon. Agenda fictif dans la démo.
- Connecteur Immich en lecture seule (clé `asset.read`) : outil `search_photos`, recherche intelligente par description et par dates. Date, type, ville et lien seulement ; jamais d'image, de légende, de coordonnées GPS ni de nom de fichier ; archives, dossier verrouillé et corbeille exclus. Règles `photos` : lieu, personnes (désactivé par défaut), archives, nombre de résultats. Photos fictives dans la démo.

### Corrigé
- `isDate` refuse les dates impossibles comme le 30 février.
- CalDAV : une entité XML invalide dans une réponse ne fait plus échouer la lecture (caractère ignoré).

## [0.1.0-alpha.1] - 2026-12-20

Première version publique, issue d'un usage quotidien dans un homelab depuis novembre 2026.

### Ajouté
- Serveur MCP sans dépendance, en stdio et en HTTP (*Streamable HTTP*, réponses JSON), protocoles 2024-11-05 à 2025-06-18.
- Connecteur Paperless-ngx en lecture seule : recherche plein texte (repli sur « l'un des mots »), lecture d'un document, échéances via un champ personnalisé.
- Connecteur Wallos (base SQLite montée en lecture seule) : abonnements actifs, coût mensuel, prochains prélèvements.
- Outils `search_documents`, `read_document`, `upcoming_deadlines`, `list_subscriptions`, `privacy_rules`.
- Moteur de confidentialité déclaratif : refus par défaut, types « date seule », secrets toujours bloqués, masquage IBAN, NIR, carte (Luhn) et longs numéros, troncature.
- Journal d'audit JSON Lines (identifiants seulement) et commande `hearthold audit`.
- Flux ICS des échéances (`/calendar.ics?key=…`), avec des rappels selon la nature de l'échéance.
- Foyer fictif pour la démo et les tests (`--demo`), profils de règles français et anglais.
- Image Docker non root, épinglée par empreinte ; CI : lint, tests (Node 22 et 24), gitleaks, Trivy, essai de l'image.
