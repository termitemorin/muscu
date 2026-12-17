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
~ Ballistic Warm-up (high knees, butt kicks, A-skips)
~ Treadmill 5 min
~ Mobility (scap push-up x10, band pull-apart x15)
Développé couché 4x6-8 @ 80 (repos 2 min)
Rowing barre 4x8
Élévations latérales 3x12-15 (repos 60 s)

# Jeudi - Bas du corps
Squat S1 5x5 @ 70% · S2 5x5 @ 75% · S3-4 5x3 @ 82.5% (repos 3 min)
Soulevé de terre roumain 3x8
```

- `nom`, `debut` (AAAA-MM-JJ) et `semaines` sont optionnels. Sans `debut`, le bloc commence le lendemain de la fin du bloc précédent.
- Une ligne `# Jour - Nom` par séance, puis une ligne par exercice : `séries x reps`, `@ poids` optionnel, note entre parenthèses.
- Charges en % du 1RM : `@ 75%` pour tout le bloc, ou une prescription par semaine `S1 5x5 @ 70% · S2 5x5 @ 75% · S3-4 5x3 @ 80%`. L'app affiche la semaine en cours et suggère le poids à partir du 1RM entré dans l'onglet Profil (sinon ton 1RM estimé).
- Temps de repos : dans la parenthèse, `repos 90 s`, `repos 2 min`, `repos 1:30` ou `repos 1min30`. Le minuteur démarre avec ce temps quand tu valides une série (sinon : repos par défaut des réglages).
- Échauffement : lignes qui commencent par `~`. Elles s'affichent dans un encadré à cocher en haut de la séance et ne comptent pas dans les progrès. Treadmill, vélo ou rameur ont des champs vitesse (km/h) et durée.
- Vidéo : par défaut, « Plus de détails » ouvre une recherche YouTube sur le nom de l'exercice. Pour une vidéo précise, ajoute son lien à la fin de la ligne : `Power Clean 6x3 (repos 2:30) https://youtu.be/...`.
- Si tu modifies un fichier déjà importé, l'app propose « Mettre à jour » : l'historique du bloc est conservé.
