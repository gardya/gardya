# Régler les téléphones

[English version](telephones.en.md)

Une seule fois par téléphone, sur le Wi-Fi de la maison. Commencez par le certificat : sans lui, les applications refusent la box.

## 1. Le certificat (sauf si la box a un domaine)

Sur la box, `box pair` affiche un QR code. Scannez-le : la page d'accueil de la box s'ouvre avec un avertissement, normal cette seule fois. Ouvrez-y « Installer le certificat de la box » : les étapes de votre téléphone s'affichent en premier. Le certificat s'appelle « Caddy Local Authority » dans les listes.

- **Android** : téléchargez-le, puis cherchez « certificat CA » dans les paramètres du téléphone. Choisissez **Certificat CA** (ni « Wi-Fi », ni « VPN et application »), « Installer quand même », puis le fichier. Introuvable ? Sur un Pixel : Sécurité et confidentialité → Autres paramètres de sécurité → Chiffrement et identifiants → Installer un certificat ; les noms changent selon la marque. Android affiche ensuite « réseau peut-être surveillé » : c'est l'effet de tout certificat ajouté à la main.
- **iPhone, iPad** : dans **Safari**, téléchargez-le et touchez « Autoriser », puis Réglages → Profil téléchargé → Installer. **Il reste une étape, souvent oubliée** : Réglages → Général → Informations → Réglages des certificats, tout en bas → activez-le.

Fermez le navigateur et rouvrez la page d'accueil : elle ne doit plus afficher d'avertissement.

## 2. Les applications

Installez seulement celles dont vous vous servez. Les adresses sont sur la page d'accueil de la box.

| Pour | Application | À saisir | Mot de passe |
|---|---|---|---|
| Photos | Immich | « URL du point d'accès au serveur » : adresse des photos (`https://<adresse>:8448`) | `sudo box secrets show photos` |
| Mots de passe | Bitwarden, sur l'écran de connexion : « Auto-hébergé » | « URL du serveur » : adresse des mots de passe (`https://<adresse>:8449`) | celui choisi par la personne, après `sudo box invite ADRESSE` |
| Agendas, Android | DAVx5, puis l'agenda habituel du téléphone | rien : second QR code de `box pair` | dans le QR code |
| Agendas, iPhone (le plus simple) | aucune : un profil à installer (Réglages → Profil téléchargé) | QR code de `sudo box pair --iphone`, valable 5 minutes | compris dans le profil |
| Agendas, iPhone | Réglages → Apps → Calendrier → Comptes Calendrier → Ajouter un compte → Autre → Compte CalDAV | adresse des agendas (`https://<adresse>:8445`) | `sudo box secrets show agenda` |
| La semaine et les échéances, sans IA | aucune : le navigateur, puis « Ajouter à l'écran d'accueil » | QR code de `box devices add` ; avec `--deposit`, le téléphone peut aussi ajouter des papiers ([accueil.md](accueil.md)) | aucun : le code sert une fois |
| Papiers, budget, abonnements | aucune : le navigateur | menu du navigateur → Ajouter à l'écran d'accueil | `sudo box secrets show paperless`, `budget` ou `subscriptions` |

- **Immich** : créez un compte par personne ; celui de `sudo box secrets show photos` administre tout. Dans « Sauvegarde », choisissez les albums, puis activez la sauvegarde.
- **Bitwarden** : le mot de passe maître ne peut pas être retrouvé. Notez-le en lieu sûr.
- **DAVx5** : cochez les agendas à synchroniser à la fin du réglage. L'application est gratuite sur F-Droid, payante sur Google Play.

## 3. Si ça ne marche pas

- **Rien ne répond** : le téléphone est-il sur le Wi-Fi de la maison, et non en 4G ou sur le Wi-Fi « invités » ? La box ne répond qu'au réseau local.
- **« Certificat non fiable » dans une application** : refaites l'étape 1 ; sur iPhone, c'est presque toujours l'activation dans les réglages de confiance qui manque.
- **Tout s'est arrêté d'un coup** : l'adresse de la box a peut-être changé. `box status` le dit ([docs/box.md](box.md)).

## Ce qui a été vérifié

- Dans leur code source (décembre 2026) : Immich, Bitwarden et DAVx5 pour Android acceptent un certificat installé par l'utilisateur, et les noms de menus cités pour Immich et Bitwarden sont les leurs.
- Dans l'aide d'Apple et de Google : les chemins de l'iPhone et ceux du Pixel jusqu'à « Installer un certificat ». Ils changent parfois d'une version à l'autre.
- **Pas encore essayé sur un vrai téléphone**, ni sur Android ni sur iPhone.
