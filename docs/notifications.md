# Notifications : `hearthold notify`

[English version](notifications.en.md)

`hearthold notify` envoie les échéances qui arrivent à leur date de rappel : un seul message, sur votre téléphone ou votre messagerie. À lancer une fois par jour (cron, minuteur systemd, ou la box).

- **Mêmes données, mêmes règles** que l'outil `upcoming_deadlines` et l'agenda `calendar.ics` : papiers autorisés (titre), types « date seule » (titre et date, jamais le contenu), papiers confidentiels ou mal classés (« document confidentiel »), prélèvements des abonnements. Un type refusé n'est jamais annoncé.
- **Chaque échéance est annoncée deux fois au plus** : quand sa date de rappel arrive (90 jours avant pour une pièce d'identité, 30 pour un contrat… : `reminders` dans les règles), puis le jour même. Une échéance manquée la semaine passée est rattrapée.
- **Pas de bruit** : les prélèvements mensuels ne sont pas annoncés (sauf `reminders.monthly_subscriptions: true`). Rien à annoncer = rien d'envoyé.
- **Rien n'est perdu** : ce qui a été envoyé est noté dans `notify.state_file` (mode 600) seulement après un envoi réussi ; si le service ne répond pas, tout repart au passage suivant.

```sh
hearthold notify --demo                      # le message du foyer fictif, sans rien envoyer
hearthold notify --dry-run --config …        # le message d'aujourd'hui, sans l'envoyer ni le retenir
hearthold notify --config …                  # envoi
```

## Réglages

Dans `config/hearthold.json` :

```json
"notify": { "enabled": true, "format": "ntfy", "titles": true, "lang": "fr" }
```

| Réglage | Par défaut | Rôle |
|---|---|---|
| `format` | `ntfy` | `ntfy`, `discord` ou `json` (n'importe quel webhook : Home Assistant, n8n, Gotify via un pont…) |
| `titles` | `true` | `false` : « un papier », « un abonnement » à la place des titres, pour un service hors de chez vous |
| `lang` | `fr` | `fr` ou `en` |
| `title` | `Hearthold` | titre du message (ASCII) |
| `horizon_days` | 120 | jusqu'où regarder (le plus long rappel par défaut est de 90 jours) |
| `max_items` | 20 | au-delà, « … et N de plus », envoyés au passage suivant |
| `monthly_recap` | `false` | une fois par mois, le récap du mois passé (voir plus bas) |
| `state_file` | `state/notify.json` | ce qui a déjà été envoyé (relatif au fichier de configuration) |

L'adresse d'envoi est un **secret** (elle permet de publier) : `HEARTHOLD_NOTIFY_URL`, ou un fichier via `HEARTHOLD_NOTIFY_URL_FILE`. HTTPS obligatoire, sauf sur le réseau local (`http://ntfy:80/…` dans le même compose).

- **ntfy** : l'adresse du sujet, par exemple `https://ntfy.sh/un-nom-long-et-imprevisible` (sur ntfy.sh, le nom du sujet est le seul secret : faites-le long) ou votre propre serveur ntfy.
- **Discord** : l'URL du webhook du salon (Paramètres du salon → Intégrations → Webhooks). Les mentions sont désactivées : un titre comme « @everyone » ne notifie personne.
- **json** : `POST` d'un objet `{ title, text, items: [{ date, title, source, stage, overdue, link }] }`.

## Récap mensuel

Avec `"monthly_recap": true`, `hearthold notify` envoie aussi, au premier passage de chaque mois, un résumé du mois passé : dépensé, reçu et reste, écart avec les trois mois d'avant, cinq principales dépenses, budgets dépassés, coût des abonnements et échéances des 30 jours. Si `subscription_checks` est ouvert dans les règles, il signale aussi les hausses de prix et les doubles paiements. `hearthold notify --demo` en montre un exemple.

- Il est fait des chiffres que l'IA peut demander, avec les **mêmes règles** : les catégories masquées restent une seule ligne sans nom. Aucune IA n'intervient.
- Il part **une seule fois**, après un envoi réussi. Si le budget n'a pas été mis à jour depuis la fin du mois, il attend jusqu'au 10, puis part en le disant.

## Ce qui sort de chez vous

**Le récap mensuel contient des montants** : c'est pourquoi il est éteint par défaut. Avec `titles: false`, il garde les totaux, mais plus aucun nom de catégorie, d'abonnement ni de papier.

Avec `titles: true`, les titres des échéances autorisées partent vers le service choisi, comme dans l'agenda du téléphone. Si ce service n'est pas chez vous (ntfy.sh, Discord), pesez-le : `titles: false` n'envoie que les dates et la nature (« un papier »). Chaque envoi est inscrit au journal d'audit (numéros des documents seulement).

## Lancer tous les jours

```cron
30 8 * * *  docker compose -f /srv/hearthold/compose.yaml run --rm hearthold notify --config /config/hearthold.json
```

Le dossier de `state_file` doit être accessible en écriture (dans l'image : sous `/data`, par exemple `"state_file": "/data/notify.json"`).
