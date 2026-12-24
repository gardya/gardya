# Ma box est morte

[In English](box-morte.en.md)

La machine ne démarre plus, ou elle a disparu. Vos papiers, vos photos et vos agendas sont dans la sauvegarde. Il vous faut **trois choses** :

- le **disque des sauvegardes** ;
- le **mot de passe des sauvegardes**, noté le jour où vous les avez réglées. Sans lui, personne ne peut les lire, nous non plus ;
- une **autre machine**, même ancienne. Son disque sera effacé.

La sauvegarde date en général de la nuit d'avant la panne. Ce qui a été ajouté après n'y est pas.

> Si l'ancienne machine démarre encore, ne la jetez pas et n'effacez pas son disque avant d'avoir tout retrouvé.

## 1. Préparer la nouvelle machine

Suivez [Avant de commencer](avant-de-commencer.md), puis installez la box comme la première fois. **Débranchez le disque des sauvegardes pendant l'installation de Debian**, pour ne pas l'effacer par erreur.

## 2. Remettre la sauvegarde

Branchez le disque des sauvegardes, puis tapez sur la machine :

```sh
sudo box restore
```

1. La commande montre les disques branchés. Tapez le numéro du vôtre. Elle n'efface et ne formate aucun disque.
2. Tapez le mot de passe des sauvegardes. Il s'affiche pendant que vous le tapez, et vous avez cinq essais.
3. Elle donne la date de la sauvegarde et le nombre de papiers. Si c'est bien la vôtre, tapez `restaurer`.

Avec beaucoup de photos, la copie peut durer plusieurs heures. Ne débranchez pas le disque.

**« La sauvegarde contient des applications qui ne sont pas installées ici »** : tapez la commande affichée, puis de nouveau `sudo box restore`.

**Vos sauvegardes sont sur un NAS ou un stockage distant ?** Voir [Sauvegarder et restaurer](box.md#sauvegarder-et-restaurer).

## 3. Reprendre vos habitudes

- **Les mots de passe** sont ceux d'avant. Pour les revoir : `sudo box secrets share`.
- **L'adresse** a sans doute changé. Dans les réglages de votre box internet, donnez à la nouvelle machine l'adresse de l'ancienne, puis tapez `sudo box setup`. Sinon, corrigez l'adresse sur vos appareils.
- **Les téléphones** qui montraient l'écran du foyer sont à relier de nouveau : `sudo box devices add`.
- **Les sauvegardes** reprennent toutes seules la nuit suivante, sur le même disque.

Ouvrez quelques papiers et quelques photos pour vérifier. Si quelque chose manque, [demandez de l'aide](https://github.com/hearthold-app/hearthold/issues/new?template=aide-box.yml) avant d'effacer quoi que ce soit. Ce message est public : n'y mettez ni mot de passe ni document.

## Le mot de passe est perdu ?

Si l'ancienne machine démarre encore, tapez dessus `sudo box backup password`. Sinon, la sauvegarde est illisible. Il reste ce que vos appareils ont gardé : photos des téléphones, papiers d'origine, agendas synchronisés.

**Votre box marche encore ?** C'est le bon moment : `sudo box backup password` affiche ce mot de passe. Écrivez-le sur papier, et rangez-le ailleurs qu'à côté de la box.
