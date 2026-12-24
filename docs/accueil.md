# Écran d'accueil du foyer

Une page pour le téléphone, à l'adresse `/home/` de Hearthold : les rendez-vous des 7 prochains jours, les tâches, les échéances des 30 jours et des liens vers vos applications. Aucune IA n'intervient, et rien ne peut y être modifié. Éteint par défaut.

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

## Relier un téléphone

```
hearthold home pair --member camille --config hearthold.json   # ce que Camille a le droit de voir
hearthold home pair --household --config hearthold.json        # tout le foyer
hearthold home devices --config hearthold.json                 # téléphones reliés, ce qu'ils voient, dernière utilisation
hearthold home remove 1a2b3c4d --config hearthold.json         # couper un téléphone perdu
```

Le code affiché sert **une seule fois, pendant 5 minutes** ; cinq essais ratés l'annulent. Pour garder Hearthold comme une application, ajoutez d'abord la page à l'écran d'accueil, ouvrez-la, puis tapez le code.

**Un téléphone relié avant d'avoir configuré des membres continue de voir tout le foyer.** `home devices` l'affiche (« THE WHOLE HOUSEHOLD ») : retirez-le, puis reliez-le avec `--member`.

## Ce qui est protégé

- Mêmes règles de confidentialité que pour l'IA (docs/confidentialite.md), même cloisonnement par membre (docs/membres.md). Un membre retiré de la configuration perd ses téléphones au redémarrage de Hearthold.
- Chaque téléphone a sa propre clé, qui n'ouvre que cette page : ni l'accès de l'IA, ni l'agenda ICS. Hearthold n'en garde qu'une empreinte. Un téléphone inutilisé pendant 180 jours est oublié.
- Les données ne sont pas enregistrées sur le téléphone. Sans connexion à la box, la page le dit et n'affiche rien d'ancien.
- **Après avoir restauré une sauvegarde**, un téléphone retiré depuis pourrait revenir : videz `state_dir`, puis reliez de nouveau les téléphones.

Sur la box, tout est déjà réglé : `box devices add` (voir [docs/box.md](box.md)).

L'installation comme application demande un certificat reconnu par le téléphone ; sinon la page marche comme un simple raccourci.
