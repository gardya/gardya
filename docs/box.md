# La box (préversion)

La box installe sur une seule machine les applications du foyer et Hearthold, déjà reliés entre eux, en une commande.
Cette première version contient Paperless (papiers) et Hearthold, derrière Caddy (HTTPS). D'autres applications viendront
dans les versions suivantes (agenda, budget, abonnements, puis photos, mots de passe, blocage des pubs).

## Ce qu'il faut

- Debian 12 ou plus récent, ou Ubuntu 22.04 ou plus récent, en amd64 ou arm64 ;
- 3 Go de mémoire (2 Go au minimum, mais ce sera lent) et 20 Go libres pour les données ;
- les ports 80, 443, 8443 et 8444 libres ;
- Docker : s'il manque, l'installation propose de l'installer depuis le dépôt officiel de Docker.

## Installer

```sh
git clone https://github.com/hearthold-app/hearthold.git
sudo hearthold/box/install.sh
```

L'installation vérifie la machine avant de toucher à quoi que ce soit, puis :

1. génère les secrets (mots de passe de la base et de l'administrateur Paperless, jeton Hearthold), dans
   `/opt/hearthold-box/secrets`, en mode 600. Ils ne sont jamais affichés pendant l'installation ;
2. démarre Paperless, crée l'administrateur `admin` et un compte `chat-ro` en **lecture seule**, le seul qu'utilise Hearthold ;
3. crée les types de documents de départ (en français si la langue du système est le français, sinon en anglais ;
   `--lang` pour choisir) et les champs « Échéance » et « Échéance – objet » ;
4. ajoute dans Paperless une règle (un « workflow ») qui donne au compte en lecture seule le droit de voir chaque nouveau
   document. Sans elle, Paperless ne montre un document qu'au compte qui l'a ajouté ;
5. écrit la configuration de Hearthold avec `hearthold init` : les fiches de paie, relevés bancaires et papiers de santé
   sont refusés d'office, les documents sans type aussi ;
6. affiche les adresses.

Si les données sont sur le disque système et qu'il reste moins de 100 Go, l'installation propose les autres disques.
`--data-dir` choisit le dossier directement. Si ce dossier contient déjà autre chose, ou si c'est un disque entier, la box
crée dedans un sous-dossier `hearthold-box` et ne mélange jamais ses fichiers avec les vôtres.

Relancer `install.sh` ne casse rien : les secrets, les données et la configuration de Hearthold déjà présents sont gardés.

## Adresses

Sans domaine, tout passe par l'adresse de la machine sur le réseau local :

| | Adresse |
|---|---|
| Page d'accueil (liens vers tout) | `https://<adresse>` |
| Paperless | `https://<adresse>:8443` |
| Hearthold (MCP, pour l'assistant IA) | `https://<adresse>:8444/mcp` |

**La box ne répond qu'au réseau local** : une connexion venant d'une adresse publique est coupée avant d'atteindre
Paperless ou Hearthold, même si un port est ouvert sur la box internet. `--public` lève cette limite (avec un
avertissement) : les mots de passe et les jetons restent alors la seule protection de vos papiers.

Les certificats viennent d'une autorité propre à la box. La page d'accueil propose son certificat racine et explique
comment l'installer une fois par appareil (Android, iPhone et iPad, Windows, macOS). Sans lui, les navigateurs préviennent
que la connexion n'est pas privée.

Avec un domaine (`--domain maison.example.org`), les adresses deviennent `https://maison.example.org`,
`https://paperless.maison.example.org` et `https://hearthold.maison.example.org/mcp`, avec des certificats Let's Encrypt.
Ces noms doivent pointer vers la box, et le port 80 doit être joignable depuis Internet : **il sert seulement à obtenir les
certificats** (et à rediriger vers HTTPS). Les applications restent limitées au réseau local, sauf avec `--public`.
N'ouvrez pas le port 443 si vous n'avez pas choisi `--public` : il ne servirait à rien.

## Au quotidien

```sh
box status                    # état, adresse et version de chaque application
box secrets show paperless    # identifiant et mot de passe de l'administrateur (celui de départ : le changer dans Paperless est possible, la réinstallation n'y touche pas)
box secrets show hearthold    # jeton à donner à l'assistant IA
box logs paperless            # journaux
box down / box up             # arrêter, redémarrer (les données restent)
sudo box uninstall            # tout retirer en gardant les données et les secrets
sudo box uninstall --purge    # supprimer aussi les papiers, réglages et secrets de la box (confirmation tapée)
```

`--purge` n'efface que ce que la box a créé (les dossiers `paperless`, `caddy` et `hearthold` du dossier de données,
marqué par un fichier `.hearthold-box`, et le dossier `/opt/hearthold-box`). Elle refuse un dossier sans ce marqueur.

## Ce qui manque encore

- **Pas de sauvegarde automatique** (prévue dans la prochaine version) : copiez `/srv/hearthold-box` et
  `/opt/hearthold-box/secrets` ailleurs.
- Pas de mise à jour automatique : les versions des images sont figées dans `box/versions.lock`.
- Pas d'accès depuis l'extérieur ni de connexion unique pour l'instant.

## Ce que contient la box

Les images sont figées par empreinte (`@sha256:…`) dans `box/versions.lock`, avec leur source ; `box/scripts/pin.sh`
donne l'empreinte d'une nouvelle version. Le conteneur Hearthold tourne en lecture seule, sans aucun privilège Linux.
Les secrets passent par des fichiers (secrets Docker), jamais par des variables d'environnement visibles dans
`docker inspect`. Chaque modification de la box est testée par une vraie installation en CI : installation, envoi d'un
document, lecture par Hearthold via HTTPS, réinstallation, désinstallation puis réinstallation.
