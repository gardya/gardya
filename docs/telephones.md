# Régler les téléphones

Une seule fois par téléphone, sur le Wi-Fi de la maison. Commencez par le certificat : sans lui, les applications refusent la box.

## 1. Le certificat (sauf si la box a un domaine)

Sur la box, `box pair` affiche un QR code. Scannez-le : la page d'accueil de la box s'ouvre avec un avertissement, normal cette seule fois. Téléchargez-y le certificat, puis :

- **Android** : Réglages → Sécurité → Chiffrement et identifiants → Installer un certificat → **Certificat CA**. Le nom des menus change selon la marque : cherchez « certificat » dans les réglages. Android affiche ensuite « réseau peut-être surveillé » : c'est l'effet de tout certificat ajouté à la main.
- **iPhone, iPad** : ouvrez le fichier, puis Réglages → Profil téléchargé → Installer. **Il reste une étape** : Réglages → Général → Informations → Réglages de confiance des certificats → activez-le.

Rouvrez la page d'accueil : elle ne doit plus afficher d'avertissement.

## 2. Les applications

Installez seulement celles dont vous vous servez. Les adresses sont sur la page d'accueil de la box.

| Pour | Application | À saisir | Mot de passe |
|---|---|---|---|
| Photos | Immich | adresse des photos (`https://<adresse>:8448`) | `box secrets show photos` |
| Mots de passe | Bitwarden, « auto-hébergé » | adresse des mots de passe (`https://<adresse>:8449`) | celui choisi par la personne, après `sudo box invite ADRESSE` |
| Agendas, Android | DAVx5, puis l'agenda habituel du téléphone | rien : second QR code de `box pair` | dans le QR code |
| Agendas, iPhone | Réglages → Calendrier → Comptes → Autre → Compte CalDAV | adresse des agendas (`https://<adresse>:8445`) | `box secrets show agenda` |
| Papiers, budget, abonnements | aucune : le navigateur | menu du navigateur → Ajouter à l'écran d'accueil | `box secrets show paperless`, `budget` ou `subscriptions` |

- **Immich** : créez un compte par personne ; celui de `box secrets show photos` administre tout. Choisissez ensuite les albums à sauvegarder dans l'application : rien n'est envoyé avant.
- **Bitwarden** : le mot de passe maître ne peut pas être retrouvé. Notez-le en lieu sûr.
- **DAVx5** : cochez les agendas à synchroniser à la fin du réglage. L'application est gratuite sur F-Droid, payante sur Google Play.

## 3. Si ça ne marche pas

- **Rien ne répond** : le téléphone est-il sur le Wi-Fi de la maison, et non en 4G ou sur le Wi-Fi « invités » ? La box ne répond qu'au réseau local.
- **« Certificat non fiable » dans une application** : refaites l'étape 1 ; sur iPhone, c'est presque toujours l'activation dans les réglages de confiance qui manque.
- **Tout s'est arrêté d'un coup** : l'adresse de la box a peut-être changé. `box status` le dit ([docs/box.md](box.md)).

Vérifié dans leur code source en décembre 2026 : Immich et Bitwarden pour Android acceptent un certificat installé par l'utilisateur. Le parcours complet n'a pas encore été essayé sur un vrai téléphone.
