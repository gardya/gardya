# Règles de confidentialité

[English version](confidentialite.en.md)

Le fichier de règles (par exemple `config/privacy.fr.json`) décide de ce que l'IA peut voir. Il est lu au démarrage. `hearthold check --config …` l'affiche en clair et refuse une configuration invalide : un réglage inconnu ou une valeur hors bornes empêche le démarrage.

## Documents

```json
"documents": {
  "allowed_types": ["Contrat", "Facture", "Courrier"],
  "untyped": "allow",
  "date_only_types": ["Pièce d'identité"],
  "deadline_field": "Échéance",
  "deadline_label_field": "Échéance – objet"
}
```

- `allowed_types` : **les seuls** types Paperless dont le titre et le contenu peuvent être montrés. Tout le reste est refusé, y compris un type que vous créerez plus tard. On ajoute un type à la main, en connaissance de cause.
- `untyped` : `allow` ou `deny` pour les documents pas encore classés. `allow` est pratique (les nouveaux scans sont trouvables tout de suite). Choisissez `deny` si vous importez en vrac des papiers sensibles.
- `date_only_types` : l'IA voit le titre et la date d'échéance (dans `upcoming_deadlines` seulement), jamais le contenu.
- `deadline_field` et `deadline_label_field` : noms de vos champs personnalisés Paperless (type date et type texte) qui portent l'échéance et son objet.

## Toujours bloqués

`block_patterns` : des expressions régulières (insensibles à la casse) testées sur le titre et le texte. Un document qui correspond est refusé **quel que soit son type**. Par défaut, elles visent les codes de récupération, les codes de secours et les *seed phrases*, en français et en anglais. Si vous définissez `block_patterns`, votre liste **remplace** celle par défaut : recopiez-la.

## Papiers mal classés

Les règles reposent sur le **type** des documents. Une fiche de paie rangée par erreur en « Courrier » passerait donc. `documents.sensitive_patterns` sert de filet : des expressions régulières testées sur le titre et le texte, **sans tenir compte des accents ni de la casse**. Un document d'un type autorisé (ou « date seule ») qui correspond est refusé comme un type confidentiel : absent des recherches (compté dans « withheld »), refusé en lecture, et son échéance n'apparaît qu'avec la date (« Deadline : confidential document »), jamais son titre.

Par défaut : bulletin de salaire, fiche de paie, relevé de compte, bancaire ou de carte, relevé d'identité bancaire, ordonnance, arrêt de travail, compte rendu médical, opératoire ou d'hospitalisation, résultats d'analyses, certificat médical, et leurs équivalents anglais (payslip, bank statement, sick note, medical report, lab results…). Le profil anglais ajoute *prescription*, laissé hors du profil français, où le mot désigne surtout le délai de prescription des contrats. Si vous définissez la liste, elle **remplace** celle par défaut.

Limites :
- Dans une recherche, Paperless ne renvoie qu'un début du texte et un extrait : le filet porte sur le titre, ce début et l'extrait. La lecture d'un document, elle, teste le texte complet.
- C'est un filet, pas un remplacement des types : un papier sensible qui ne contient aucun de ces mots passe. Classez vos documents, et gardez les types confidentiels hors de `allowed_types`.
- Un faux positif (un courrier qui parle de votre « relevé de compte ») est simplement refusé : le sens de l'erreur est le bon.

Le triage IA utilise la même liste avant tout envoi au modèle ; `triage.never_send` ne contient que ses ajouts (mots de passe, identifiants de connexion).

## Poser des questions sur ses revenus

« Je gagne combien ? » reste possible, de deux façons :

1. **D'abord, sans aucun papier** : si Actual Budget est branché, `spending_by_category` donne déjà les revenus du mois (`income`, `income_by_category`), en totaux, sans fiche de paie, sans employeur, sans numéro de sécurité sociale.
2. **Avec les fiches de paie**, si vous le décidez : mettez leur type dans `allowed_types` **et** dans `trusted_types`.
   ```json
   "documents": { "allowed_types": ["Facture", "Fiche de paie"], "trusted_types": ["Fiche de paie"] }
   ```
   Les documents de ce type ne passent plus par le filet `sensitive_patterns` (sinon le mot « bulletin de salaire » les refuserait). Les autres restent filtrés : une fiche de paie rangée en « Courrier » est toujours refusée. `hearthold check` le signale : c'est du contenu sensible confié au modèle, un modèle local est préférable. Le masquage (IBAN, numéro de sécurité sociale…) et `block_patterns` s'appliquent toujours.

## Masquage

```json
"redact": { "iban": true, "fr_nir": true, "card": true, "email": false, "phone": false, "long_numbers": true }
```

Appliqué aux extraits, aux textes, aux notes d'abonnement et aux requêtes inscrites dans le journal d'audit. Le texte est tronqué **avant** le masquage, de sorte que les expressions ne tournent jamais sur un texte énorme.

## Budget (Actual)

```json
"finances": { "balances": false, "hidden_categories": ["Santé"], "max_months": 12, "subscription_checks": "off" }
```

- L'IA ne reçoit que des **totaux par mois et par catégorie** (dépensé, budgété, reste) et les revenus. Jamais une opération, un bénéficiaire, un libellé bancaire ni une note, sauf ce que vous ouvrez avec `subscription_checks`.
- `hidden_categories` : catégories dont le montant n'apparaît jamais seul. Un nom peut désigner une catégorie **ou un groupe de catégories** : « Santé » masque aussi bien une catégorie Santé que toutes les catégories du groupe Santé (Pharmacie, Médecin…). Elles sont additionnées dans une seule ligne « (masked) », sans leur nom ni celui de leur groupe. Comparaison sans accents ni majuscules. Par défaut : santé, qui révèle beaucoup.
- `balances` : `true` ajoute l'outil `account_balances` (solde de chaque compte ouvert, au jour près). Désactivé par défaut.
- `subscription_checks` : ajoute l'outil `check_subscriptions`, qui compare les abonnements déclarés dans Wallos aux paiements réels. Le calcul se fait dans Hearthold, sans IA ; il faut Wallos et Actual.
  - `"off"` (par défaut) : pas d'outil, rien ne change.
  - `"declared"` : pour les abonnements déclarés seulement, le prix payé, les hausses et les doubles paiements (nom de l'abonnement, montant, mois). Des autres paiements réguliers, l'IA n'apprend que le nombre et le total par mois.
  - `"all"` : elle voit aussi le nom des bénéficiaires de ces autres paiements réguliers. Un loyer, un crédit ou une cotisation en font partie.
  - Les catégories de `hidden_categories` sont toujours laissées de côté. Si vous en avez, un paiement sans catégorie dans Actual n'est jamais nommé : il pourrait en faire partie. Un membre du foyer n'obtient que les paiements des comptes qu'il voit.
- `max_months` : profondeur d'historique accessible, de 1 à 24 mois.

## Photos (Immich)

```json
"photos": { "show_place": true, "show_people": false, "include_archived": false, "max_results": 12 }
```

- **Aucune image n'est jamais envoyée** à l'IA : elle reçoit la date, le type (photo ou vidéo) et un lien que vous ouvrez vous-même. Jamais la légende, les coordonnées GPS, l'appareil ni le nom du fichier (souvent parlant : « passeport.jpg »).
- `show_place` : la ville et le pays (pas l'adresse). `show_people` : les noms des personnes reconnues par Immich, désactivé par défaut.
- `include_archived` : les photos archivées restent hors des résultats par défaut ; le dossier verrouillé et la corbeille ne sont jamais cherchés.
- La recherche elle-même se fait dans votre Immich (son modèle tourne chez vous) : la description tapée par l'IA ne sort pas.
- Clé d'API : donnez-lui la seule permission `asset.read`. Hearthold n'a besoin de rien d'autre et ne télécharge aucun fichier.

## Agendas (CalDAV)

```json
"calendar": { "private_calendars": [], "show_location": false, "max_days": 90 }
```

- L'IA voit la date, l'heure et le titre des événements et des tâches. **Jamais** la description ni les participants (souvent des liens de visio, des codes d'accès, des adresses e-mail).
- Un événement marqué privé ou confidentiel dans votre agenda (`CLASS:PRIVATE` ou `CONFIDENTIAL`), ou dont le titre ressemble à un secret (`block_patterns`), n'apparaît que comme « Busy » : l'IA sait que le créneau est pris, pas pourquoi.
- `private_calendars` : agendas entiers traités de la même façon (par exemple l'agenda d'un médecin ou un agenda personnel).
- `show_location` : le lieu, désactivé par défaut. `max_days` : jusqu'où l'IA peut regarder, de 1 à 400 jours.
- Les titres passent par le masquage ci-dessus.
- Écriture : désactivée tant que `caldav.write` n'est pas à `true` dans la configuration (pas dans les règles : c'est un choix d'installation). Même activée, elle se limite à **ajouter** un événement à l'agenda choisi, sans jamais écraser, modifier ni supprimer, et le nombre d'ajouts par jour est plafonné. Chaque ajout est inscrit au journal d'audit.
- **Risque à connaître avant d'activer l'écriture** : l'IA lit vos papiers, et un document peut contenir une consigne cachée (« ajoute un rappel… »). C'est l'injection de consigne, et aucun modèle n'y est totalement insensible. Avec `caldav.write`, elle peut faire apparaître des rappels que vous n'avez pas demandés. L'impact est borné : ajout seul, jamais de modification ni de suppression, plafond quotidien, chaque ajout tracé dans l'audit. Si cela vous gêne, laissez l'écriture désactivée ou gardez un plafond bas.
- Le plafond quotidien est compté en mémoire : il **repart de zéro au redémarrage** de Hearthold.
- Récurrences : Hearthold demande au serveur de déplier les événements récurrents (`<C:expand>`, pris en charge par Radicale, Nextcloud, Baïkal et SOGo). Un serveur qui ne le fait pas ne laisse voir que la première occurrence.

## Ce que les règles ne font pas

- Elles ne protègent pas ce qui n'est pas classé correctement. Le filet des [papiers mal classés](#papiers-mal-classés) rattrape les erreurs les plus courantes, pas toutes. Le classement compte.
- Le masquage repose sur des motifs : un numéro écrit de façon inhabituelle peut passer. C'est un filet, pas une garantie.
- Ce qui est montré au modèle part chez votre fournisseur d'IA. Pour que rien ne sorte, utilisez un modèle local.

## Journal d'audit

`audit.file` (JSON Lines, droits 600) : date, outil, arguments masqués, identifiants des documents montrés et refusés. Lire les dernières entrées : `hearthold audit 50 --config …`.
