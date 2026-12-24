# Tester la box

[English version](tester-la-box.en.md)

La box est une **préversion**. Votre essai sert surtout à trouver ce qui bloque quelqu'un qui n'a jamais vu le projet.

1. **Prenez une machine à part** : un vieux PC, un mini-PC ou une machine virtuelle, avec Debian 12 ou plus récent ou Ubuntu 22.04 ou plus récent ([ce qu'il faut](box.md#ce-quil-faut)). Pas la machine qui fait déjà tourner vos services. Jamais fait ? [Avant de commencer](avant-de-commencer.md) part d'un vieux PC, pas à pas.
2. **Gardez vos originaux.** N'y mettez rien dont vous n'avez pas une copie ailleurs.
3. **Installez** ([box.md](box.md#installer)) et notez l'heure de début et de fin.
4. **Essayez ce qui vous servirait** : ajouter un papier, l'agenda sur le téléphone, vos photos. Relier un assistant IA peut attendre ([clients.md](clients.md)).
5. **Dites-nous** ce qui a bloqué, même si vous avez trouvé tout seul, avec le modèle [« Aide pour la box »](https://github.com/hearthold-app/hearthold/issues/new?template=aide-box.yml) (il faut un compte GitHub, gratuit). Joignez le texte de `sudo box report` après l'avoir relu : il ne contient ni nom, ni adresse, ni titre de papier.

Une fuite de données ou une faille ? Jamais en public : [signalement privé](https://github.com/hearthold-app/hearthold/security/advisories/new).

Pour tout enlever : `sudo box uninstall` garde vos données, `sudo box uninstall --purge` les efface.
