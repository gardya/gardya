# Choisir son IA

[English version](ia.en.md)

Hearthold marche **sans IA** : agenda, échéances, notifications, papiers. L'IA sert à poser des questions et à trier. Elle est éteinte tant que vous n'en choisissez pas une, et Hearthold n'en impose aucune.

| | Chez vous | Un service en ligne |
|---|---|---|
| Ce qui sort de la maison | rien | la question et ce qu'il faut pour y répondre (titres et extraits de papiers, échéances, agenda, abonnements, dates et lieux de photos, budget si vous l'affichez), après les [règles de confidentialité](confidentialite.md) |
| Matériel | une machine assez puissante, souvent avec une carte graphique | aucun |
| Qualité des réponses | dépend beaucoup de la machine | bonne avec les modèles récents |
| Prix | l'électricité | à l'usage, souvent quelques centimes par jour |

Dans les deux cas, le modèle doit savoir **appeler des outils** (« tool calling »).

## Avant de choisir un service en ligne

L'abonnement grand public (ChatGPT, Claude, Le Chat ou Vibe) et l'accès par clé (« API ») n'ont pas les mêmes règles. **Hearthold utilise l'accès par clé.** Trois questions à poser : mes données servent-elles à entraîner les modèles ? combien de temps sont-elles gardées ? dans quel pays ?

Ce que disaient les pages officielles le **25/12/2026**, pour l'accès par clé :

| Service | Entraînement sur vos données | À faire |
|---|---|---|
| Mistral (France) | possible, avec un droit de refus à tout moment ([source](https://help.mistral.ai/en/articles/455207-can-i-opt-out-of-my-input-or-output-data-being-used-for-training)) | **refusez-le dans la console d'administration, rubrique confidentialité, avant de créer la clé** |
| OpenAI (États-Unis) | non, sauf si vous l'acceptez ([source](https://developers.openai.com/api/docs/guides/your-data)) ; journaux de surveillance des abus gardés jusqu'à 30 jours, sauf exception | ne pas activer le partage de données |
| Anthropic (États-Unis) | non, sauf si vous l'acceptez ([source](https://privacy.claude.com/en/articles/7996885-is-my-data-used-for-model-training)) | ne pas rejoindre un programme de partage |

Ces règles changent : relisez la page avant de payer. Nous n'avons aucun lien avec ces entreprises. Un service absent du tableau n'est pas mauvais, il n'a simplement pas été vérifié.

Fixez aussi une limite de dépense chez le fournisseur. Hearthold a la sienne, en jetons par jour ; elle s'ajoute à l'autre, elle ne la remplace pas.

## La régler

Sur la box : `sudo box ai on`. La commande demande l'adresse du service, le nom du modèle et la clé (elle ne s'affiche pas), essaie avec une question très courte, puis règle tout. Rien n'est changé si l'essai échoue. `sudo box ai` montre ce qui est réglé, `sudo box ai off` coupe et efface la clé de la box.

- Un modèle chez vous : donnez l'adresse de la machine sur votre réseau, pas « localhost », même s'il tourne sur la box. Il doit accepter les connexions du réseau.
- Sans clavier : `sudo box ai on --url ADRESSE --model NOM --key-file FICHIER`, puis effacez ce fichier. La clé n'est jamais acceptée dans la commande : elle resterait dans l'historique.

Sans la box : voir [Poser une question à la maison](accueil.md#poser-une-question-à-la-maison-assistant). N'écrivez jamais la clé dans le fichier de configuration : elle va dans `HEARTHOLD_LLM_KEY`.

## Ce que l'IA ne peut pas faire

- Voir un papier que vos règles gardent confidentiel.
- Payer, envoyer, supprimer ou modifier quoi que ce soit depuis l'écran du foyer : ses outils ne font que lire.
- Être sûre d'elle à votre place : sous chaque réponse, les papiers montrés à l'IA vous permettent de vérifier.
