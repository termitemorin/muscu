# Programmes

Chaque fichier `.txt` de ce dossier est un bloc que l'app peut charger (onglet Programme › Charger un programme).

## Ajouter un bloc depuis l'ordi

Sur GitHub : **Add file › Create new file**, nomme-le par exemple `programmes/bloc-2.txt`, colle le programme, puis **Commit changes**. Sur l'iPhone : Programme › Charger un programme › Importer.

## Format

```
nom: Bloc 2 - Force
debut: 2027-03-01
semaines: 8

# Lundi - Haut du corps
Développé couché 4x6-8 @ 80
Rowing barre 4x8
Élévations latérales 3x12-15 (repos 60 s)

# Jeudi - Bas du corps
Squat 4x5
Soulevé de terre roumain 3x8
```

- `nom`, `debut` (AAAA-MM-JJ) et `semaines` sont optionnels. Sans `debut`, le bloc commence le lendemain de la fin du bloc précédent.
- Une ligne `# Jour - Nom` par séance, puis une ligne par exercice : `séries x reps`, `@ poids` optionnel, note entre parenthèses.
- Si tu modifies un fichier déjà importé, l'app propose « Mettre à jour » : l'historique du bloc est conservé.
