# Avant de commencer

[In English](avant-de-commencer.en.md)

Cette page mène d'un vieux PC à une machine prête pour la box, sans rien savoir de Linux. Comptez **une à deux heures** la première fois, surtout de l'attente. Si vous avez déjà une machine sous Debian ou Ubuntu, passez à l'[étape 4](#4-se-connecter-depuis-votre-ordinateur).

> ⚠️ **L'étape 3 efface tout le disque de la machine choisie** : Windows, photos, documents. Prenez une machine qui ne sert plus, et copiez ailleurs ce que vous voulez garder.

## 1. Ce qu'il vous faut

- **Une machine à part**, de 64 bits (presque tous les PC depuis 2010) : 3 Go de mémoire, ou **8 Go et un processeur d'après 2012 environ pour garder aussi vos photos**. Elle restera allumée. Pour le savoir, sous Windows : touches Windows + Pause, lignes « Processeur » et « Mémoire RAM ». Un PC portable convient s'il reste **ouvert** et branché : fermé, il se met en veille et la box ne répond plus.
- Un **câble réseau** entre elle et votre box internet. C'est plus simple et plus sûr que le Wi-Fi.
- Un écran et un clavier, pour l'installation seulement.
- Une clé USB de 2 Go ou plus. **Elle sera effacée aussi.**
- Votre ordinateur habituel.
- Pour demander de l'aide : un compte GitHub, gratuit ([en créer un](https://github.com/signup)). Vos messages y sont publics.

## 2. Préparer la clé USB (15 minutes)

Sur votre ordinateur habituel :

1. Téléchargez Debian : [debian.org/download](https://www.debian.org/download). Le fichier s'appelle `debian-13…-amd64-netinst.iso` et fait moins de 1 Go. « amd64 » convient aussi aux processeurs Intel.
2. Installez [Rufus](https://rufus.ie/fr/) (Windows) ou [balenaEtcher](https://etcher.balena.io/) (Windows, Mac).
3. Branchez la clé, choisissez le fichier de Debian, vérifiez que c'est bien **la clé** qui est choisie, puis lancez. Si Rufus pose une question sur le mode d'écriture, gardez la réponse recommandée.

## 3. Installer Debian (20 à 40 minutes)

Branchez la clé, le câble réseau, l'écran et le clavier sur la machine, puis allumez-la en appuyant plusieurs fois sur la touche du menu de démarrage (souvent F12, F11, F9 ou Échap) et choisissez la clé. Si Windows démarre quand même, éteignez et recommencez, en appuyant dès l'allumage.

Choisissez « Install », votre langue et votre pays. Pour presque tout le reste, la réponse proposée convient. Attention à ces écrans, dans l'ordre :

| Écran | Quoi répondre |
|---|---|
| Nom de machine, puis domaine | `hearthold`, puis rien. Ce nom vous aidera à la retrouver dans la liste de votre box internet. |
| **Mot de passe du superutilisateur (« root »)** | **Laissez vide**, deux fois. Sinon la commande `sudo`, utilisée partout ensuite, n'est pas installée. |
| Nom d'utilisateur et mot de passe | Un nom court sans accent (`camille`) et un bon mot de passe. **Notez les deux.** |
| Partitionner les disques | « Assisté, utiliser un disque entier », le disque de la machine (**pas la clé USB** : regardez la taille), puis « Tout dans une seule partition ». **C'est ici que le disque est effacé**, quand vous répondez « Oui » à la dernière question. |
| Sélection des logiciels | **Décochez** l'environnement de bureau, **cochez « serveur SSH »** (barre d'espace), gardez « utilitaires usuels ». |
| Programme de démarrage GRUB (pas sur toutes les machines) | « Oui », puis le disque de la machine, souvent `/dev/sda`, et non « Choix manuel ». |

À la fin, retirez la clé. La machine redémarre sur un écran noir qui demande `login:`. C'est normal : il n'y a pas de bureau.

Tapez votre nom, puis votre mot de passe (**rien ne s'affiche pendant que vous le tapez**), puis :

```sh
hostname -I
```

Notez la première suite de nombres, du genre `192.168.1.23`. C'est l'adresse de la machine. Rien ne s'affiche ? Le câble réseau est débranché, ou la box internet éteinte.

## 4. Se connecter depuis votre ordinateur

Vous pouvez maintenant débrancher l'écran et le clavier, et tout faire depuis votre ordinateur habituel, sur le même réseau. Cela permet aussi de copier et coller.

- **Windows 10 ou 11** : menu Démarrer, tapez `powershell`, ouvrez « Windows PowerShell ».
- **Mac** : ouvrez l'application Terminal.

Tapez, avec **votre** nom et **votre** adresse à la place de ceux de l'exemple, puis Entrée :

```sh
ssh camille@192.168.1.23
```

La première fois, répondez `yes` à la question sur l'« authenticity » de la machine, puis donnez votre mot de passe. La ligne commence maintenant par `camille@…` : **ce que vous tapez dans cette fenêtre s'exécute sur la machine de la box**. `exit` pour en sortir.

Pour coller dans la fenêtre : clic droit sous Windows, Cmd + V sur Mac.

Si vous avez réinstallé Debian et que la fenêtre affiche « REMOTE HOST IDENTIFICATION HAS CHANGED » : tapez `ssh-keygen -R 192.168.1.23` (votre adresse), puis recommencez.

Si la connexion est refusée ou n'aboutit pas : vérifiez l'adresse, que les deux machines sont sur le même réseau, et que « serveur SSH » était coché. Pour l'ajouter après coup, sur la machine : `sudo apt install -y openssh-server`.

## 5. Un dernier outil

Tapez ces deux lignes, l'une après l'autre, avec Entrée à la fin de chacune :

```sh
sudo apt update
sudo apt install -y curl
```

`sudo` veut dire « en tant qu'administrateur » et demande **votre** mot de passe, celui de l'étape 3. Là encore, rien ne s'affiche pendant que vous le tapez.

## 6. Installer la box

Toujours dans cette fenêtre, ces deux lignes, l'une après l'autre :

```sh
curl -fsSL https://raw.githubusercontent.com/hearthold-app/hearthold/main/box/get.sh -o get.sh
sudo bash get.sh
```

L'installation vérifie la machine, puis demande si elle peut installer Docker, le programme qui fait tourner les applications : Entrée pour accepter. Si la machine a plusieurs disques, elle peut aussi demander lequel utiliser. Gardez la fenêtre ouverte et votre ordinateur allumé jusqu'à « La box est prête ».

**Ça s'est arrêté** (Internet coupé, fenêtre fermée) ? Reconnectez-vous (étape 4) et retapez `sudo bash get.sh` : l'installation continue, sans rien perdre.

**Combien de temps ?** L'installation télécharge environ **3,5 Go** avec les photos, 2,3 Go sans. Comptez environ 10 minutes avec la fibre, jusqu'à une heure avec une connexion lente, puis quelques minutes de démarrage, plus sur une vieille machine. L'écran peut rester longtemps sans bouger : ce n'est pas bloqué.

## 7. Ouvrir la box

À la fin, l'installation affiche l'adresse de la page d'accueil de la box, du genre `https://192.168.1.23`. Tapez-la **en entier, avec `https://`**, dans la barre d'adresse d'un navigateur, sur un ordinateur ou un téléphone connecté au Wi-Fi de la maison. Le navigateur dit que la connexion n'est pas privée : c'est normal la première fois. Choisissez « Paramètres avancés », « Avancé » ou « Afficher les détails », puis le lien pour continuer vers le site.

Suivez ensuite **« Pour commencer »**, en haut de cette page, dans l'ordre : le certificat, les mots de passe, un premier papier, votre téléphone, l'adresse à réserver, la sauvegarde. Les commandes `box …` se tapent dans la fenêtre de l'étape 4 ; si l'une demande un mot de passe, c'est celui de l'étape 3.

Ne sautez pas l'adresse à réserver, dans les réglages de votre box internet : si elle change, plus rien ne répond. Ces réglages s'ouvrent dans un navigateur, souvent à `http://192.168.1.1` (Freebox : `http://mafreebox.freebox.fr`, Bbox : `https://mabbox.bytel.fr`). Le mot de passe est en général sur l'étiquette de la box internet. Cherchez « DHCP », « bail fixe » ou « bail statique ».

*Cette page suit la documentation de Debian, mais n'a pas encore été essayée du début à la fin par quelqu'un qui débute. Si une étape vous arrête, [dites-le-nous](https://github.com/hearthold-app/hearthold/issues/new?template=aide-box.yml).*
