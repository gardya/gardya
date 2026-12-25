# Écran d'accueil du foyer

[English version](accueil.en.md)

Une page pour le téléphone, à l'adresse `/home/` de Hearthold : les rendez-vous des 7 prochains jours, les tâches, les échéances des 30 jours et des liens vers vos applications. Aucune IA n'intervient, sauf si vous allumez l'assistant, et rien ne peut y être modifié. Éteint par défaut.

```json
"home": {
  "enabled": true,
  "public_url": "https://hearthold.example.org",
  "state_dir": "/data/home",
  "links": [{ "name": "Papiers", "url": "https://paperless.example.org" }]
}
```

`public_url` est l'adresse HTTPS de Hearthold vue du téléphone. **HTTPS est obligatoire** : sans lui, le navigateur refuse de garder la clé.

`"budget": true` ajoute le budget du mois : dépensé, reçu et budgets dépassés. Seuls les téléphones reliés avec `--household` le voient. C'est éteint par défaut, car un écran de téléphone se montre facilement. Les catégories masquées comptent dans le total, sans être nommées.

## Ajouter un papier depuis le téléphone

`"deposit": true` permet à **certains** téléphones d'envoyer des papiers dans Paperless : photo d'une ou plusieurs pages (réunies en un PDF sur le téléphone), fichier déjà présent ou, sur Android, menu « Partager » une fois l'écran installé. C'est éteint par défaut.

1. Dans Paperless, créez un utilisateur à part qui a **seulement** le droit d'ajouter des documents et de voir ses tâches, puis son jeton d'API.
2. Donnez ce jeton dans `HEARTHOLD_PAPERLESS_DEPOSIT_TOKEN` (ou `HEARTHOLD_PAPERLESS_DEPOSIT_TOKEN_FILE`). Hearthold refuse de démarrer si c'est le même que le jeton de lecture ou celui du tri.
3. Reliez le téléphone avec `--deposit` : `hearthold home pair --household --deposit --config …`. Un téléphone déjà relié ne gagne pas ce droit : reliez-le de nouveau.

- **L'IA reste en lecture seule** : aucun outil MCP ne reçoit ce jeton, ni ne peut ajouter un papier.
- PDF, JPEG, PNG, WebP et TIFF, 30 Mo au plus, 60 envois par heure et par téléphone. Le type est vérifié sur le contenu.
- Hearthold ne garde pas le fichier sur son disque. Le journal d'audit note le téléphone, le type et la taille, pas le nom.
- Rien ne part d'un « Partager » sans un appui sur « Envoyer » : un site malveillant pourrait imiter ce menu.
- Le téléphone n'apprend que l'état de ses propres envois. Un membre ne sait pas si quelqu'un d'autre avait déjà ajouté le même papier.
- Avec des membres, un papier qui vient d'arriver n'est attribué à personne : il leur reste caché tant que vous ne l'avez pas classé ([membres.md](membres.md)).
- Dans Paperless, un papier ajouté par l'API appartient au compte qui l'envoie : le compte de lecture ne le voit pas. Créez un workflow Paperless (déclencheur « début de la consommation ») qui retire ce propriétaire. **Un papier sans propriétaire est visible de tous les comptes Paperless qui ont le droit de voir les documents**, jusqu'à ce que vous lui en donniez un.

## Poser une question à la maison (assistant)

`"assistant": true` ajoute un champ « Posez une question à la maison ». C'est éteint par défaut, et Hearthold n'impose aucun modèle :

```json
"llm": { "url": "http://ollama:11434/v1", "model": "le-modèle-choisi", "at_home": true },
"home": { "enabled": true, "assistant": true, "assistant_tokens_per_day": 150000 }
```

La clé éventuelle va dans `HEARTHOLD_LLM_KEY`. Le modèle doit savoir appeler des outils.

- **Ce qui part vers le modèle** : la question, et ce que les outils ont trouvé, après les [règles de confidentialité](confidentialite.md) et le cloisonnement par membre. Les papiers confidentiels ne partent pas ; IBAN et numéros longs sont masqués, même tapés dans la question.
- **`at_home: true`** affiche « rien ne sort de la maison ». Ne le mettez que si le modèle tourne vraiment chez vous : une passerelle locale peut tout transmettre à un service extérieur, et Hearthold ne peut pas le savoir.
- **Service extérieur** : lisez ses conditions (entraînement sur vos données, conservation, pays) avant de le choisir.
- **Lecture seule** : l'assistant n'a aucun outil qui écrit, même si les rappels sont permis à une autre IA. Le budget ne lui est ouvert que si l'écran le montre (`"budget": true`, téléphones du foyer).
- **Pas de facture surprise** : la limite du jour vaut pour tout le foyer et tient après un redémarrage. En plus, 30 questions par heure et par téléphone.
- Sous chaque réponse : les papiers montrés à l'IA. La conversation n'est gardée ni sur le téléphone ni sur la box ; le journal d'audit note les outils appelés, avec leurs mots de recherche.
- Une IA peut se tromper : ouvrez le papier avant de payer ou de signer.

## Être prévenu sur le téléphone (notifications)

`"notifications": true` ajoute « Activer sur cet appareil » dans l'onglet Maison. Chaque téléphone choisit pour lui, et peut couper à tout moment :

```json
"home": { "enabled": true, "notifications": true, "notifications_at": "08:00", "timezone": "Europe/Paris" }
```

- Un message d'échéances au plus par jour : celles qui arrivent à leur date de rappel, chacune annoncée une fois avant et une fois le jour même. Un membre ne reçoit que ce que son écran montre.
- **Le contenu est chiffré pour ce téléphone** (norme Web Push). Le service du navigateur (Google, Apple, Mozilla ou Microsoft) le transporte sans pouvoir le lire. Il connaît l'heure, la taille approximative et l'adresse Internet de la maison.
- Aucun compte et aucun serveur du projet : la box envoie directement.
- Le titre d'un papier s'affiche sur le téléphone, même verrouillé selon ses réglages. Un papier confidentiel est annoncé sans son titre.
- Il faut l'adresse HTTPS et, sur une box sans nom de domaine, son certificat installé sur le téléphone. Sur iPhone (iOS 16.4 ou plus), ajoutez d'abord la page à l'écran d'accueil. **Essayé sur Android avec Chrome ; pas encore sur un vrai iPhone.**
- Un appareil retiré ne reçoit plus rien.
- `hearthold home alert` envoie aux téléphones du foyer (jamais à ceux d'un membre) le texte lu sur son entrée : un script peut ainsi signaler une panne. Ces messages s'ajoutent à celui du jour. Si Hearthold lui-même est arrêté, rien ne part par ce chemin.

## Relier un téléphone

```
hearthold home pair --member camille --config hearthold.json   # ce que Camille a le droit de voir
hearthold home pair --household --config hearthold.json        # tout le foyer
hearthold home devices --config hearthold.json                 # téléphones reliés, ce qu'ils voient, dernière utilisation
hearthold home remove 1a2b3c4d --config hearthold.json         # couper un téléphone perdu
```

Le code affiché sert **une seule fois, pendant 5 minutes** ; cinq essais ratés l'annulent. Pour garder Hearthold comme une application, ajoutez d'abord la page à l'écran d'accueil, ouvrez-la, puis tapez le code.

**Un téléphone relié avant d'avoir configuré des membres continue de voir tout le foyer.** `home devices` l'affiche (« TOUT LE FOYER », ou « THE WHOLE HOUSEHOLD » en anglais) : retirez-le, puis reliez-le avec `--member`.

## Ce qui est protégé

- Mêmes règles de confidentialité que pour l'IA (docs/confidentialite.md), même cloisonnement par membre (docs/membres.md). Un membre retiré de la configuration perd ses téléphones au redémarrage de Hearthold.
- Chaque téléphone a sa propre clé, qui n'ouvre que cette page : ni l'accès de l'IA, ni l'agenda ICS. Hearthold n'en garde qu'une empreinte. Un téléphone inutilisé pendant 180 jours est oublié.
- Les données ne sont pas enregistrées sur le téléphone, sauf les notifications affichées, tant que vous ne les effacez pas. Sans connexion à la box, la page le dit et n'affiche rien d'ancien.
- **Après avoir restauré une sauvegarde**, un téléphone retiré depuis pourrait revenir : videz `state_dir`, puis reliez de nouveau les téléphones.

Sur la box, relier un téléphone est déjà réglé : `box devices add` (voir [docs/box.md](box.md)).

L'installation comme application demande un certificat reconnu par le téléphone ; sinon la page marche comme un simple raccourci.
