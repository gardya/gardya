# La box (préversion)

[English version](box.en.md)

La box installe sur une seule machine les applications du foyer et Hearthold, déjà reliés entre eux, en une commande.
Elle contient Paperless (papiers), Radicale (agendas), Actual (budget), Wallos (abonnements), Vaultwarden (mots
de passe), Immich (photos) et Hearthold, derrière Caddy (HTTPS). `--apps` choisit parmi `radicale`, `actual`, `wallos`,
`vaultwarden`, `immich`, `adguard` et `tailscale` (`--apps actual,wallos`, ou `--apps none`) ; Paperless est toujours installé. Le blocage
des pubs (`adguard`) et l'accès depuis l'extérieur (`tailscale`) ne sont installés que si vous les demandez.

## Ce qu'il faut

Vous partez d'un vieux PC, ou n'avez jamais utilisé Linux ? Commencez par [Avant de commencer](avant-de-commencer.md).

- Debian 12 ou plus récent, ou Ubuntu 22.04 ou plus récent, en amd64 ou arm64 ;
- 3 Go de mémoire (2 Go au minimum, mais ce sera lent) et 20 Go libres pour les données ;
- **avec les photos (Immich) : 8 Go de mémoire** (6 Go au minimum), un processeur d'après 2012 environ (x86-64-v2, ou
  arm64) et la place de vos photos, plus 10 à 20 % pour les miniatures et les vidéos converties. Sans `--apps`, Immich est
  laissé de côté si la machine n'a pas 8 Go, et l'installation le dit ;
- les ports 80 et 443 libres sur l'adresse de la machine, et sans domaine ceux des applications choisies (8443 à 8450, voir
  « Adresses »), plus le port 53 pour AdGuard ;
- une adresse qui ne change pas, car les applications ne répondent qu'à elle. L'installation affiche à la fin l'adresse et le nom
  de la machine : réservez-la alors dans l'interface de votre box internet (« bail fixe », « bail statique » ou « réservation DHCP ») ;
- le temps du premier téléchargement : 2,3 Go, ou 3,5 Go avec les photos, soit environ 10 minutes avec la fibre et jusqu'à une heure
  avec une connexion lente ;
- Docker : s'il manque, l'installation propose de l'installer depuis le dépôt officiel de Docker.

## Installer

`curl` manque sur une Debian neuve : la première ligne l'installe.

```sh
sudo apt update && sudo apt install -y curl
curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh
sudo bash get.sh
```

Ce petit script installe la **dernière version publiée**, après avoir vérifié sa signature (il télécharge pour cela un outil
de 150 Mo, effacé ensuite). Un `git clone` du dépôt donnerait le travail en cours, pas encore
essayé : à réserver au développement.

Installation interrompue (Internet coupé, fenêtre fermée) ? `sudo bash get.sh` de nouveau : elle continue là où elle en était.

L'installation vérifie la machine avant de toucher à quoi que ce soit, puis :

1. génère les secrets (mots de passe de la base et de l'administrateur Paperless, jeton Hearthold), dans
   `/opt/hearthold-box/secrets`, en mode 600. Ils ne sont jamais affichés pendant l'installation ;
2. démarre Paperless, crée l'administrateur `admin` et un compte `chat-ro` en **lecture seule**, le seul qu'utilise Hearthold ;
3. crée les types de documents de départ (en français si la langue du système est le français, sinon en anglais ;
   `--lang` pour choisir) et les champs « Échéance » et « Échéance – objet » ;
4. ajoute dans Paperless une règle (un « workflow ») qui donne au compte en lecture seule le droit de voir chaque nouveau
   document. Sans elle, Paperless ne montre un document qu'au compte qui l'a ajouté. Une autre règle pose le champ « Échéance »,
   vide, sur chaque nouveau document, prêt à être rempli (vous n'en voulez pas ? désactivez-la dans Paperless, sans la supprimer) ;
5. crée dans Radicale le compte du foyer (`famille`, ou `family` en anglais) avec un premier agenda, et un compte
   `hearthold` qui ne peut que lire ; choisit le mot de passe du serveur Actual et crée le compte du foyer dans Wallos (sinon, le premier
   visiteur le ferait, et serait administrateur). Même chose pour Immich, avec en plus une clé pour Hearthold qui ne peut
   que lire les photos ;
6. écrit la configuration de Hearthold avec `hearthold init` : les fiches de paie, relevés bancaires et papiers de santé
   sont refusés d'office, les documents sans type aussi. Hearthold lit les fichiers d'Actual et la base de Wallos en
   lecture seule ;
7. affiche les adresses.

Si les données sont sur le disque système et qu'il reste moins de 100 Go, l'installation propose les autres disques. Mettez
tout le dossier de données sur le grand disque (`--data-dir`), pas `immich/library` seul.
`--data-dir` choisit le dossier directement. Si ce dossier contient déjà autre chose, ou si c'est un disque entier, la box
crée dedans un sous-dossier `hearthold-box` et ne mélange jamais ses fichiers avec les vôtres. **Il faut un disque de la machine
elle-même, au format Linux** (ext4, btrfs, xfs) : sur un partage réseau (NAS) ou un disque Windows (NTFS, exFAT), les bases de
données s'abîmeraient, et l'installation refuse. Un NAS ou un disque USB convient très bien pour `box backup`.

`sudo box setup` relance l'installation, sans rien casser : les secrets, les données et la configuration de Hearthold déjà présents sont gardés.
Les réglages aussi (dossier de données, domaine, langue, applications, `--public`) : redonnez seulement l'option à changer.
`--local` annule `--public` et `--domain none` retire le domaine. Pour changer de dossier de données, déplacez-le d'abord :
l'installation refuse de repartir sur un dossier vide.
`box apps` montre les applications installées ; `sudo box apps add immich` en ajoute une, `sudo box apps remove wallos` en arrête
une (ses données restent).
Le compte du foyer (`famille` ou `family`) garde son nom si vous changez de langue.

L'installation, les commandes `box`, la page d'accueil et les alertes parlent la langue du système, français ou anglais. Pour
en changer : `sudo box setup --lang fr` ou `--lang en`. Le rapport de `box report` suit aussi cette langue ; le nom
anglais de chaque ligne y reste entre crochets, pour les personnes qui vous aident.

## Adresses

Sans domaine, tout passe par l'adresse de la machine sur le réseau local :

| | Adresse |
|---|---|
| Page d'accueil (liens vers tout) | `https://<adresse>` |
| Paperless | `https://<adresse>:8443` |
| Hearthold (MCP, pour l'assistant IA : [le brancher](clients.md)) | `https://<adresse>:8444/mcp` |
| Agendas (Radicale) | `https://<adresse>:8445` |
| Budget (Actual) | `https://<adresse>:8446` |
| Abonnements (Wallos) | `https://<adresse>:8447` |
| Photos (Immich) | `https://<adresse>:8448` |
| Mots de passe (Vaultwarden) | `https://<adresse>:8449` |
| Blocage des pubs (AdGuard Home), si demandé | `https://<adresse>:8450` |

**La box ne répond qu'au réseau local** : une connexion venant d'une adresse publique est coupée avant d'atteindre
les applications, même si un port est ouvert sur la box internet. `--public` lève cette limite pour toutes, sauf pour
l'administration d'AdGuard (avec un avertissement) : les mots de passe et les jetons restent alors la seule protection de
vos papiers, de vos photos et du reste.

Les certificats viennent d'une autorité propre à la box. La page d'accueil propose son certificat racine et explique
comment l'installer une fois par appareil (Windows, Android, iPhone et iPad, Mac, Linux), celui que vous tenez en premier. Sans lui, les navigateurs préviennent
que la connexion n'est pas privée.

Avec un domaine (`--domain maison.example.org`), les adresses deviennent `https://maison.example.org`,
`https://paperless.maison.example.org`, `https://hearthold.maison.example.org/mcp`, `https://cal.…`, `https://budget.…` et
`https://subs.…`, `https://photos.…`, `https://vault.…`, `https://dns.…`, avec des certificats Let's Encrypt.
Ces noms doivent pointer vers la box, et le port 80 doit être joignable depuis Internet : **il sert seulement à obtenir les
certificats** (et à rediriger vers HTTPS). Les applications restent limitées au réseau local, sauf avec `--public`.
N'ouvrez pas le port 443 si vous n'avez pas choisi `--public` : il ne servirait à rien.

Une box déjà installée peut passer à un domaine : `sudo box setup --domain maison.example.org`. Les données, les comptes, les
mots de passe et les liens donnés par l'assistant suivent. Restent à changer, sur chaque appareil, les adresses déjà
enregistrées (applications, agendas : `box pair` redonne les QR codes) et celle de Hearthold dans votre assistant IA. Le
certificat de la box installé sur les téléphones ne sert plus, mais gardez-le si vous pensez revenir en arrière
(`--domain none`) : c'est le même qui resservira.

## Au quotidien

```sh
box status                    # état, adresse et version de chaque application
sudo box secrets show paperless    # identifiant et mot de passe de l'administrateur (celui de départ : le changer dans Paperless est possible, la réinstallation n'y touche pas)
sudo box secrets show hearthold    # jeton à donner à l'assistant IA (docs/clients.md)
sudo box secrets show agenda       # compte et mot de passe des agendas (DAVx5 sur Android, Réglages → Calendrier → Comptes sur iPhone)
sudo box secrets show budget       # mot de passe du serveur Actual
sudo box secrets show subscriptions  # compte et mot de passe de Wallos
sudo box secrets show photos       # adresse e-mail et mot de passe d'Immich
sudo box secrets show dns          # compte et mot de passe d'AdGuard
box apps                      # applications installées (sudo box apps add immich, sudo box apps remove wallos)
sudo box setup                # relancer l'installation : réparer, ou changer un réglage (--domain, --local…)
sudo box remote               # accès depuis l'extérieur : connexion, puis ce qu'il reste à faire
sudo box secrets share        # les mots de passe sur une page de la box, 5 minutes : à copier sur un téléphone ou un ordinateur
box pair                      # QR codes pour régler un téléphone (sudo box pair --iphone pour un iPhone)
sudo box invite lea@example.org  # laisser une personne ouvrir son compte dans Vaultwarden
sudo box dossier logement     # les papiers d'une location dans un seul fichier, à télécharger sur une page de la box (dossier.md)
box logs paperless            # journaux
box down / box up             # arrêter, redémarrer (les données restent)
sudo box update               # installer la dernière version (--check : seulement regarder s'il y en a une)
sudo box backup setup         # choisir où vont les sauvegardes, et les lancer chaque nuit
sudo box backup               # sauvegarder maintenant (list : sauvegardes disponibles)
sudo box restore              # remettre une sauvegarde en place
sudo box uninstall            # tout retirer en gardant les données et les secrets
sudo box uninstall --purge    # supprimer aussi les papiers, photos, mots de passe et tout le reste de la box (confirmation tapée)
```

**`--purge` efface les données de toutes les applications** : papiers, photos, coffres de mots de passe, agendas, budget, abonnements,
ainsi que les réglages et secrets de `/opt/hearthold-box`. Elle ne touche pas aux autres fichiers du dossier de données, et refuse
un dossier que la box n'a pas marqué (fichier `.hearthold-box`).

### Demander de l'aide

`sudo box report` prépare un texte à joindre à une demande d'aide : versions, mémoire, disque, état des applications et **nombre**
d'erreurs dans leurs journaux. Il ne contient ni nom, ni adresse, ni domaine, ni mot de passe, ni titre de papier, ni ligne de
journal. Il s'affiche d'abord, puis s'enregistre si vous le voulez ; rien n'est envoyé. `sudo box report --share`
le met sur une page de la box, pendant 5 minutes, avec un bouton pour le copier. Si l'installation échoue, `get.sh` affiche ce
rapport tout seul. Pour essayer la box et donner votre avis : [tester-la-box.md](tester-la-box.md).

### La semaine sur le téléphone

`box devices add` affiche un QR code : le téléphone qui le scanne voit les rendez-vous des 7 jours et les échéances des 30 jours, sans
IA et sans pouvoir rien modifier ([docs/accueil.md](accueil.md)). Installez d'abord le certificat de la box. `box devices` liste les
téléphones reliés, `box devices remove ID` en coupe un. Ces accès ne sont pas sauvegardés : après `box restore`, reliez les téléphones de nouveau.

`sudo box devices add --deposit` relie un téléphone qui peut aussi **ajouter des papiers** dans Paperless (photo, fichier, « Partager » d'Android).
La première fois, la box crée dans Paperless le compte `depot`, qui peut seulement ajouter, et un workflow qui retire ce compte des papiers
ajoutés, sinon Hearthold ne les verrait pas. Un papier sans propriétaire est visible de tous les comptes Paperless qui ont le droit de voir les
documents, jusqu'à ce que vous lui en donniez un. L'IA reste en lecture seule. Avec `--public`, la box refuse, sauf si vous ajoutez
`--from-internet` ; ouvrir la box à Internet plus tard éteint l'ajout de papiers.

## Mettre à jour

`sudo box update` cherche la dernière version publiée, demande confirmation, puis :

1. télécharge l'archive de la version et vérifie sa signature : elle doit venir du dépôt de Hearthold, pour cette version précise ;
2. télécharge les nouvelles images pendant que la box fonctionne encore, et lance `box backup` si une sauvegarde est configurée ;
3. arrête la box et copie sur place les bases, les réglages et les secrets ;
4. installe la nouvelle version et la contrôle, **fermée au réseau** : chaque application doit répondre, et aucun papier ne doit manquer ;
5. ouvre la box et supprime la copie.

La box est indisponible quelques minutes. Si elle sert de DNS à la maison (AdGuard), Internet ne répond plus non plus pendant
ce temps. Si une étape échoue, l'ancienne version revient avec ses données d'avant : une base convertie par une nouvelle version
ne peut pas toujours être relue par l'ancienne. L'état raté est mis de côté, pas effacé ;
`box status` dit où il est. Après une coupure de courant, relancez `sudo box update` : la box est d'abord remise en ordre.

- **Un disque pour les données ?** Mettez-y tout le dossier de données (`--data-dir`), pas seulement un de ses sous-dossiers (les
  photos, par exemple) : `box update` refuse de se lancer si un disque est monté à l'intérieur, car il ne pourrait pas revenir en
  arrière.
- Les papiers et les photos ne sont pas recopiés, ce serait trop long : la copie partage leurs fichiers (liens physiques). Elle les
  protège d'un déplacement ou d'une suppression, pas d'une réécriture sur place. Seule une vraie sauvegarde couvre ce cas.
- Une fois la mise à jour réussie, il n'y a pas de retour en arrière : il effacerait ce que vous avez ajouté depuis.
- Une nouvelle version majeure de PostgreSQL est refusée tant que la box ne sait pas la convertir.
- Une nouvelle version peut s'installer toute seule la nuit : `sudo box update auto on` (`off` pour arrêter). C'est éteint au
  départ, et il faut d'abord régler les sauvegardes. La box attend 3 jours après avoir vu une version, le temps qu'une mauvaise
  soit retirée. Si l'installation échoue, l'ancienne version revient, cette version n'est plus retentée toute seule, et la page
  d'accueil de la box le dit. Après une coupure de courant en pleine mise à jour, la box se répare au redémarrage ; au deuxième
  arrêt brutal avec la même version, elle ne la retente plus toute seule.
- Votre box date d'avant cette commande (0.8 ou plus ancienne) ? Une dernière fois, à la main, sans option : les données, les
  réglages et les mots de passe sont gardés. Il n'y a pas de retour en arrière automatique dans ce cas : faites d'abord une copie
  de `/opt/hearthold-box` et du dossier de données, box arrêtée (`box down`).
  - Box installée avec `git clone` : `git pull` dans le dossier `hearthold`, puis `sudo box/install.sh`.
  - Box installée depuis une archive : téléchargez `hearthold-box-<version>.tar.gz` depuis la
    [page des versions](https://github.com/hearthold-app/hearthold/releases), puis `tar -xzf hearthold-box-<version>.tar.gz` et
    `sudo ./hearthold-box-<version>/install.sh`.

## Être prévenu quand quelque chose ne va pas

La box se contrôle toutes les 15 minutes, et sa page d'accueil dit si tout va bien ou ce qui ne va pas (sauf sur une box ouverte à
Internet : n'importe qui le lirait). Pour recevoir aussi un message :

`sudo box alerts on` demande où envoyer les messages : un sujet [ntfy](https://ntfy.sh) (`https://ntfy.sh/un-nom-long-et-imprevisible`,
à ouvrir dans l'application ntfy du téléphone) ou un webhook Discord. Un message d'essai part aussitôt. C'est éteint au départ.

`sudo box alerts on --phones` prévient plutôt les téléphones du foyer où les [notifications](accueil.md#être-prévenu-sur-le-téléphone-notifications)
sont activées, sans autre compte ; jamais ceux reliés pour un seul membre. Si c'est Docker ou Hearthold qui s'arrête, ce chemin
s'arrête aussi : gardez en plus ntfy ou Discord (`--to ADRESSE`) si vous voulez l'apprendre. Les deux marchent ensemble.

Elle prévient si une application ne marche plus, si le disque est presque plein ou absent,
si la sauvegarde a plus de deux jours, si l'adresse de la machine a changé, ou si une mise à jour a échoué. **Un seul message** par
problème, seulement s'il dure, puis un autre quand tout est rentré dans l'ordre. `sudo box check` fait le contrôle tout de suite.

Les messages nomment des applications et des dossiers de la box, jamais un papier, une personne ou un montant. Si la machine
entière s'arrête, elle ne peut plus prévenir : il faudrait qu'une autre la surveille.

## Sauvegarder et restaurer

Branchez un disque USB, puis tapez `sudo box backup setup` : la commande montre les disques branchés et demande lequel utiliser.
Vos fichiers déjà présents sur ce disque restent. Un disque neuf et vide est préparé après votre confirmation ; le disque du
système n'est jamais proposé. Le disque choisi s'ouvre ensuite tout seul à chaque démarrage.

Pour un NAS déjà monté, donnez son dossier : `sudo box backup setup --to /mnt/nas/hearthold`.
Pour un stockage distant, donnez son adresse au format de [restic](https://restic.readthedocs.io/) et ses clés dans un fichier :
`sudo box backup setup --repo s3:https://… --env-file cles.env`.

Un NAS, ou une autre machine, marche aussi par SFTP, sans rien monter : `sudo box backup setup --repo sftp:COMPTE@NAS:/dossier`.
La box crée sa propre clé et affiche une ligne à coller dans les clés SSH de ce compte. Donnez-lui un compte réservé aux
sauvegardes. La box retient l'identité du NAS à la première connexion et s'arrête si une autre machine répond à sa place. Si vous avez remplacé
ou réinstallé le NAS, relancez la même commande : elle montre l'ancienne et la nouvelle identité, et demande confirmation.

**Notez le mot de passe affiché ailleurs que sur la box** (papier, téléphone). Les sauvegardes sont chiffrées : sans lui,
personne ne peut les relire, vous non plus. `sudo box backup password` le montre de nouveau ; `sudo box status` vous le rappelle
tant que vous n'avez pas confirmé l'avoir noté.

- La box se sauvegarde ensuite chaque nuit vers 3 h 30, sans s'arrêter. `box status` donne la date de la dernière sauvegarde réussie
  et prévient au-delà de deux jours.
- Sont sauvegardés : papiers, photos, agendas, budget, abonnements, coffres de mots de passe (Vaultwarden), réglages du blocage des pubs (sans l'historique des sites demandés), réglages, mots de passe et certificat de la box.
- Sont gardées : 7 sauvegardes quotidiennes, 4 hebdomadaires, 12 mensuelles. Une vérification a lieu chaque semaine.
- Un dossier de sauvegarde ne sert qu'à une seule box.
- Disque débranché ? La sauvegarde échoue et n'écrit rien à la place.

`sudo box restore` revient à la dernière sauvegarde (`--snapshot` pour une autre, voir `sudo box backup list`). Ce que la box contenait
est mis de côté dans un dossier `.replaced-…` du dossier de données, pas effacé. Il faut la place de garder les deux, et
aucun disque monté à l'intérieur du dossier de données.

**Machine morte ou perdue ?** Suivez [Ma box est morte](box-morte.md) : `sudo box restore` sur une machine neuve trouve le disque
et demande le mot de passe noté.

Pour un NAS ou un stockage distant, réglez d'abord `sudo box backup setup` avec la même adresse, puis `sudo box restore`.
Les mots de passe et le certificat sont ceux d'avant. Si l'adresse a changé, corrigez-la sur vos appareils.

## Si l'adresse de la machine a changé

Sans bail fixe, la box internet peut donner une autre adresse à la machine : plus rien ne répond alors. `sudo box status` le
signale et propose deux solutions :

- **rendre l'ancienne adresse à la machine** (bail fixe sur la box internet), puis `sudo box up` : rien à changer sur vos
  appareils ;
- **passer la box à la nouvelle adresse** : lancez `sudo box setup`. Les données, les réglages,
  les mots de passe et le certificat racine sont gardés ; il reste à corriger l'adresse sur vos appareils, ou les noms de votre domaine.

### Donner un nom à la box (à l'essai)

`sudo box setup --name hearthold` : la box répond aussi à `https://hearthold.local`, et ce nom reste bon quand son adresse
change. Les liens, les QR codes et les applications utilisent alors ce nom ; l'adresse en chiffres continue de marcher. Après
ce changement, reliez de nouveau les téléphones, les agendas et l'assistant IA.

Windows, macOS, iPhone et Linux avec un bureau trouvent ce nom tout seuls, sans rien régler. Android aussi, dans ses versions
récentes ; cela reste à vérifier sur de vrais téléphones. Le nom ne marche que sur le réseau de la maison, donc pas à travers
Tailscale. Pour revenir en arrière : `sudo box setup --name none`.

Pour cela, la box installe `avahi-daemon` et écoute sur toutes les adresses de la machine. Elle refuse toujours ce qui ne vient
pas d'un réseau privé.

## Premiers pas

La page d'accueil de la box commence par « Pour commencer » : le certificat, les mots de passe, un premier papier, un téléphone, l'adresse à réserver, la sauvegarde. Le détail, application par application :

- **Papiers** : déposez un PDF ou une photo dans Paperless, puis choisissez son type. Chaque nouveau papier porte déjà le champ
  « Échéance » : remplissez-le s'il y a une date à ne pas manquer.
- **Téléphones** : pas à pas, application par application, dans [docs/telephones.md](telephones.md). `box pair` affiche deux QR codes à scanner avec l'appareil photo, téléphone sur le Wi-Fi de la maison. Le
  premier ouvre la page d'accueil (certificat à installer, liens vers tout). Le second, pour Android, ouvre DAVx5 avec
  l'adresse, le compte et le mot de passe des agendas déjà remplis : il contient ce mot de passe, ne le montrez qu'au foyer.
  Sur iPhone et iPad, `sudo box pair --iphone` propose à la place un profil à installer (Réglages → Profil téléchargé) :
  installez **et approuvez** d'abord le certificat de la page d'accueil. Le profil est gardé en mémoire 5 minutes au plus, jamais sur le disque.
  Si l'adresse de la box change, supprimez l'ancien profil de l'iPhone avant d'installer le nouveau.
- **Agendas** : sans QR code, sur Android, DAVx5 → « Connexion avec une URL et un nom d'utilisateur » ; sur iPhone, Réglages →
  Calendrier → Comptes → Autre → Compte CalDAV. Adresse, compte et mot de passe : `sudo box secrets show agenda`. Hearthold
  lit tous les agendas du foyer et n'y écrit jamais.
- **Budget** : ouvrez Actual, entrez le mot de passe du serveur, créez un budget (ou importez-en un). Hearthold le trouve
  tout seul ; jusque-là, il répond que la source n'est pas disponible. Un budget chiffré de bout en bout n'est pas lu.
- **Abonnements** : ouvrez Wallos avec le compte du foyer (`sudo box secrets show subscriptions`). L'adresse e-mail du compte est
  factice : remplacez-la dans votre profil si vous voulez des rappels par e-mail. Si Wallos avait déjà un compte, la box
  n'y touche pas.
- **Mots de passe** : `sudo box invite ADRESSE` pour chaque personne, qui ouvre ensuite son compte à l'adresse affichée. Rien
  n'est envoyé par courriel. Invitez **juste avant** : tant que le compte n'est pas ouvert, quiconque connaît
  l'adresse invitée peut l'ouvrir à sa place depuis le réseau de la maison. Son mot de passe maître n'est connu que d'elle : **la box ne peut pas le retrouver**, notez-le en
  lieu sûr. Ensuite, application ou extension Bitwarden, « auto-hébergé », avec l'adresse des mots de passe. Hearthold et
  l'assistant IA n'y ont jamais accès.
- **Photos** : installez l'application Immich sur les téléphones, avec l'adresse des photos, puis l'adresse e-mail et le mot
  de passe de `sudo box secrets show photos` (l'adresse est factice, elle sert seulement d'identifiant). Ce compte administre
  Immich : créez-y un compte par personne. Hearthold cherche seulement dans les photos du compte du foyer. La première
  recherche prend une minute ou plus : Immich télécharge ses modèles (environ 2 Go, depuis `huggingface.co` et `hf.co`), qui
  tournent ensuite chez vous. Si elle ne finit jamais, un filtre DNS (Pi-hole, AdGuard Home…) bloque sans doute
  `us.aws.cdn.hf.co` ou `xethub.hf.co` : autorisez-les.

## Bloquer les pubs (AdGuard Home)

Il s'ajoute sur demande : `sudo box apps add adguard`.

**Rien ne change chez vous tant que votre box internet ne donne pas l'adresse de la machine comme serveur DNS** (réglages
DHCP). À savoir avant de le faire : **si la machine s'arrête, plus personne n'a Internet** à la maison, y compris pendant une
mise à jour ou un redémarrage. Notez l'ancien réglage de la box internet, pour pouvoir le remettre. N'ajoutez pas un second
serveur DNS « de secours » : les appareils l'utiliseraient aussi, et les pubs reviendraient par moments. Avant de retirer
AdGuard de la machine, ou de désinstaller la box, remettez l'ancien réglage. Gardez aussi un autre serveur DNS pour la machine
elle-même : si AdGuard tombait en panne, elle ne pourrait plus rien télécharger pour le réparer.

Si des pubs passent encore : la box internet annonce peut-être aussi son propre DNS en IPv6, que les appareils utilisent alors
à la place (AdGuard n'écoute ici qu'en IPv4). Et toutes les box internet ne laissent pas changer le DNS : on peut alors le
régler appareil par appareil, dans les réglages du Wi-Fi.

La box le règle pour un foyer : il ne répond qu'au réseau local, garde un jour d'historique des sites demandés (90 par défaut
chez AdGuard) et interroge DNS4EU, un service européen, avec Cloudflare en secours. Tout se change dans AdGuard, l'installation
n'y revient pas. Hearthold et l'assistant IA n'ont pas accès à cet historique.

## Accéder à la box depuis l'extérieur (Tailscale)

Sans ouvrir de port sur votre box internet, et sans nom de domaine. Les téléphones gardent les **mêmes adresses** qu'à la
maison : rien à régler deux fois.

1. `sudo box apps add tailscale`.
2. `sudo box remote` affiche un QR code : connectez-vous à Tailscale, ou créez un compte (une offre gratuite existe).
3. Relancez `sudo box remote` : il dit quoi cocher sur le site de Tailscale pour ouvrir le chemin vers la box.
4. Sur chaque téléphone, installez l'application Tailscale avec le même compte.

Si la box change d'adresse, relancez `sudo box remote` : la nouvelle est à accepter de la même façon, l'ancienne ne sert plus.

À savoir : **cet accès dépend d'un service tiers et d'un compte chez lui**, l'entreprise canadienne Tailscale. Si elle s'arrête
ou change ses conditions, vous perdez l'accès depuis l'extérieur ; à la maison, la box continue sans elle. Les échanges sont chiffrés de bout en bout, elle ne voit pas vos papiers,
mais elle connaît vos appareils et leurs adresses internet. **Qui entre dans ce compte atteint votre box** : protégez-le par
une double authentification. Les mots de passe des applications restent demandés. Toute la machine est atteignable à cette
adresse, SSH compris, mais pas les autres appareils de la maison. Pour arrêter : `sudo box apps remove tailscale`, puis
retirez « hearthold-box » sur le site. Cette connexion n'est pas dans la sauvegarde : après une restauration sur une autre
machine, relancez `sudo box remote`.

## Ce qui manque encore

- Pas de connexion unique pour l'instant.

## Fiche pour un baby-sitter ou un invité

Sur la page d'accueil de la box, « Fiche pour un baby-sitter ou un invité » ouvre une page à remplir puis à imprimer : numéros, adresse
pour les secours, allergies, consignes, Wi-Fi avec son QR code. **Rien n'est envoyé, même à la box** : le texte reste dans le
navigateur, et n'y est gardé que si vous cochez la case (jamais le mot de passe du Wi-Fi).

## Ce que contient la box

Les images sont figées par empreinte (`@sha256:…`) dans `box/versions.lock`, avec leur source ; `box/scripts/pin.sh`
donne l'empreinte d'une nouvelle version. Le conteneur Hearthold tourne en lecture seule, sans aucun privilège Linux.
Les secrets passent par des fichiers (secrets Docker), jamais par des variables d'environnement visibles dans
`docker inspect`. Chaque modification de la box est testée par une vraie installation en CI : installation, envoi d'un
document, lecture par Hearthold via HTTPS, réinstallation, désinstallation puis réinstallation.
