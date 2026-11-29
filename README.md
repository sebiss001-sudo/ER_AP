# Suivi des dépenses professionnelles

Application web statique en français pour saisir des dépenses personnelles ou de travail, joindre des reçus OneDrive et exporter la sélection dans Excel.

## Déploiement

GitHub Pages publie `index.html` depuis la racine de `main`. L’URL de la page doit être inscrite comme URI de redirection de type SPA dans l’inscription d’application Microsoft Entra. Le code utilise les comptes Microsoft personnels et l’autorisation déléguée `Files.ReadWrite.AppFolder`.

## Données et récupération

Dans OneDrive, le dossier de l’application contient `depenses.json` et `Travail/depenses-travail.json`. Les nouveaux reçus vont dans `Reçus personnels` ou `Reçus de travail`. Les photos et images prises en charge par le navigateur sont converties en PDF sur l’appareil avant le transfert vers OneDrive. Les PDF d’origine sont conservés tels quels, jusqu’à 4 Mo. Les reçus existants restent à leur emplacement et dans leur format d’origine. Dans Excel, les reçus PDF sont des liens OneDrive et les anciennes photos restent intégrées au classeur. Les dépenses référencent les reçus par leur ID OneDrive.

Sauvegarder le dossier complet, y compris les deux fichiers JSON et les anciens dossiers de reçus. En cas de suppression accidentelle, vérifier la corbeille OneDrive et l’historique des versions du fichier JSON correspondant. Avant de restaurer une version, conserver une copie de la version actuelle et fermer les autres onglets de l’application.

Si un enregistrement échoue après le téléversement d’un reçu, recharger les dépenses puis vérifier l’état de la dépense avant de réessayer. Un reçu téléversé peut rester dans OneDrive si l’application n’a pas reçu la confirmation de l’enregistrement.

## Kilométrage et taxes

Choisir la date de la dépense et le type **Kilométrage**, puis sélectionner **Modifier le taux de l’année**. Chaque mode (personnel ou travail) conserve ses propres taux par année. Une année sans taux personnalisé utilise le taux de base du mode. Les dépenses déjà enregistrées conservent leur taux tant qu’elles restent dans la même année.

Le mode **Taxes Incluses (QC)** calcule la TPS et la TVQ. Le mode **Taxes Incluses (CA)** calcule uniquement la TPS. **Sans taxes (hors CA)** laisse les deux champs vides. Les taxes applicables sont calculées à partir du montant payé après déduction du pourboire.

## Vérifications avant publication

- Sur un compte de test, créer la première dépense avec reçu dans chaque mode et vérifier les deux fichiers JSON.
- Renommer un rapport existant et ouvrir un ancien reçu. Supprimer un rapport de test et vérifier les reçus des autres rapports.
- Dans deux onglets, modifier le même rapport et vérifier que le conflit déclenche un rechargement.
- Lors d’une recherche de taux de change, saisir un taux manuel et vérifier qu’il reste sélectionné après la réponse.
- Joindre une photo, une image et un PDF, puis vérifier les fichiers et les aperçus OneDrive. Vérifier que les formats non pris en charge sont refusés.
- Exporter un rapport de chaque mode et ouvrir le classeur Excel.
