# Tester la box / Testing the box

La box est une **préversion**. Votre essai sert surtout à trouver ce qui bloque quelqu'un qui n'a jamais vu le projet.

1. **Prenez une machine à part** : un vieux PC, un mini-PC ou une machine virtuelle, avec Debian 12 ou plus récent ou Ubuntu 22.04 ou plus récent ([ce qu'il faut](box.md#ce-quil-faut)). Pas la machine qui fait déjà tourner vos services.
2. **Gardez vos originaux.** N'y mettez rien dont vous n'avez pas une copie ailleurs.
3. **Installez** ([box.md](box.md#installer)) et notez l'heure de début et de fin.
4. **Essayez ce qui vous servirait** : un papier photographié, un agenda sur le téléphone, une question à votre assistant IA.
5. **Dites-nous** ce qui a bloqué, même si vous avez trouvé tout seul, avec le modèle [« Aide pour la box »](https://github.com/hearthold-app/hearthold/issues/new?template=aide-box.yml). Joignez le texte de `sudo box report` après l'avoir relu : il ne contient ni nom, ni adresse, ni titre de papier.

Une fuite de données ou une faille ? Jamais en public : [signalement privé](https://github.com/hearthold-app/hearthold/security/advisories/new).

Pour tout enlever : `sudo box uninstall` garde vos données, `sudo box uninstall --purge` les efface.

---

**In English.** The box is a preview. Use a spare machine or a virtual machine (Debian 12+ or Ubuntu 22.04+), keep your originals elsewhere, install it ([box.md](box.md#installer), in French for now), try what you would really use, then tell us what got in your way with the ["Help with the box"](https://github.com/hearthold-app/hearthold/issues/new?template=aide-box.yml) form. Join the text of `sudo box report` after reading it: it holds no name, address or paper title. Security problem or data leak: [report it privately](https://github.com/hearthold-app/hearthold/security/advisories/new).
