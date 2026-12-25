# Contribuer

Merci ! Les issues et les pull requests sont bienvenues, en français ou en anglais.

## Règles du projet

1. **Zéro dépendance à l'exécution.** Node.js et la bibliothèque standard seulement. C'est un choix de sécurité : moins de code tiers à auditer pour un outil qui touche des données personnelles.
2. **La confidentialité est dans le code.** Toute nouvelle source de données passe par `Policy` (`src/privacy.mjs`) et par le journal d'audit. Jamais de règle confiée à une consigne au modèle.
3. **Lecture seule par défaut.** Un outil qui écrit doit être explicitement activé dans la configuration, et documenté.
4. **Des tests avec le foyer fictif.** Aucune donnée réelle dans le dépôt, ni dans les tests, ni dans les issues. Pour reproduire un bug, utilisez ou complétez `demo/household.json`.
5. **Rien sur stdout en dehors du protocole.** En mode stdio, stdout est le canal MCP : les journaux vont sur stderr.

## Développer

```sh
npm run lint
npm test
node src/cli.mjs serve --stdio --demo
```

`test/leaks.test.mjs` appelle tout ce que Hearthold peut donner (outils, écran, agenda, messages, commandes, IA, journaux) sur un foyer inventé où chaque donnée porte une marque, et échoue si une marque sort là où la règle l'interdit. Une nouvelle sortie (outil, route, commande, option, module qui envoie ou écrit) le fait échouer tant qu'elle n'y est pas appelée, dans `test/leaks/run.mjs`. Une donnée d'un genre nouveau s'ajoute dans `test/leaks/family.mjs`.

Pour une nouvelle source de données : un connecteur dans `src/connectors/`, son équivalent dans `demo.mjs`, un ou des outils dans `src/tools.mjs`, des tests, et une ligne dans le README.

## Licence des contributions

En proposant une contribution, vous acceptez qu'elle soit publiée sous licence AGPL-3.0.
