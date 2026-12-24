# Préparer un dossier

`hearthold folder` cherche dans Paperless les papiers qu'on demande le plus souvent, et dit lesquels sont prêts, lesquels manquent et lesquels sont trop vieux.

```
hearthold folder location --config hearthold.json              # louer un logement
hearthold folder location --for Camille --config hearthold.json  # les papiers d'une personne
hearthold folder pret --config hearthold.json                  # emprunter
hearthold folder impots --year 2026 --config hearthold.json    # justificatifs des revenus 2026
hearthold folder location --demo                               # essayer sans rien installer
```

- **L'IA n'y a pas accès.** Fiches de paie, pièces d'identité et relevés sont confidentiels : cette liste s'affiche seulement pour la personne qui lance la commande.
- **Rien n'est modifié ni copié.** Chaque ligne donne le lien du papier dans Paperless, d'où vous le téléchargez.
- Le tri se fait sur les **titres et les types** : un papier mal nommé n'est pas trouvé. Ouvrez chaque papier avant de l'envoyer.
- `--for` garde, parmi les papiers personnels (identité, paie, impôt…), ceux dont le titre, le correspondant ou une étiquette contient ce nom.
- Seuls apparaissent les papiers que le compte Paperless de Hearthold a le droit de voir.

Les listes sont indicatives : celle du propriétaire, de la banque ou des impôts fait foi.
