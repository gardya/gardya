# Hearthold sur iPhone (essai)

Premier jet, **pas encore utilisable** : il n'a tourné que dans le simulateur de la CI, jamais sur un vrai iPhone, et rien n'est distribué. En attendant, ajoutez la page `/home/` à l'écran d'accueil ([docs/accueil.md](../docs/accueil.md)).

L'application affiche `/home/` de la box, et rien d'autre. Elle se relie avec le QR code de `box devices add`, le même que pour Android : `https://ADRESSE:PORT/home/#CODE.EMPREINTE`.

## À qui elle fait confiance

Une box sans nom de domaine a sa propre autorité, que l'iPhone ne connaît pas. L'application ne demande pas d'installer un certificat :

1. Elle lit dans le QR code l'empreinte SHA-256 de cette autorité.
2. Elle télécharge `/hearthold-box-root.crt`. **C'est la seule connexion qui accepte n'importe quel certificat.** Rien n'y est envoyé et ce fichier est public. Il n'est gardé que si son empreinte est celle du QR code, si c'est bien une autorité et si elle est en cours de validité.
3. Toutes les connexions suivantes sont vérifiées avec cette seule autorité : chaîne, dates et adresse. Le code du QR ne part qu'à ce moment. Si la vérification échoue, la connexion est coupée, sans bouton « continuer quand même ».

Avec un nom de domaine public, il n'y a pas d'empreinte : l'iPhone vérifie comme pour n'importe quel site.

## Les notifications

L'application demande elle-même à la box s'il y a un message. Rien ne passe par Apple ni par un relais. En contrepartie, **c'est l'iPhone qui décide quand elle peut regarder**, et Apple ne garantit rien :

- un message peut arriver des heures plus tard, ou seulement à l'ouverture de l'application. Elle regarde à chaque ouverture, et la box garde un message jusqu'à ce qu'il soit affiché ;
- une application fermée en la balayant ne regarde plus, jusqu'à la prochaine ouverture ;
- il faut « Actualiser en arrière-plan » dans les réglages, et être à la maison ou relié par le VPN.

L'application le dit au moment d'activer. Pour être prévenu à l'heure, la page `/home/` ajoutée à l'écran d'accueil est plus sûre : ses messages passent par le service d'Apple, chiffrés de la box au téléphone. Pour une panne de la box, préférez ntfy ou Discord (`sudo box alerts on --to ADRESSE`).

Le réveil par iOS **n'a pas été essayé** : le simulateur ne le permet pas. Seule l'application ouverte l'a été.

## Essayer

Il faut un Mac avec Xcode 26. `node ios/ci/box.mjs /tmp/box` lance une box d'essai au foyer inventé (OpenSSL 3.4 ou plus récent), puis `TEST_RUNNER_BOX_FOLDER=/tmp/box xcodebuild test -project ios/Hearthold.xcodeproj -scheme Hearthold -destination …`. La CI fait de même (`.github/workflows/ios.yml`) et garde les images de l'écran.
