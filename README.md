# Dépenses MD

Application web statique en français pour saisir des dépenses personnelles, joindre des reçus OneDrive et exporter la sélection dans Excel.

## Aperçu de la branche

![Accueil après connexion simulée](docs/accueil.png)

![Éditeur avec quatre pages fictives](docs/pdf.png)

Le rapport personnel devient **Dépenses MD** et conserve le favori `#perso`. L’ancien favori Travail revient à l’accueil. La sauvegarde intégrée ne couvre que Dépenses MD. Les anciennes données de travail restent dans OneDrive sans migration ni suppression.

Pour ajouter une capture à une dépense, utiliser Ctrl+V ou ⌘V dans le formulaire, ou le bouton de collage. Le navigateur peut demander une autorisation. La conversion se fait avant le transfert habituel vers OneDrive lors de l’enregistrement.

**Combiner des PDF** traite les fichiers localement. Déplacer le séparateur pour ajuster le nombre de colonnes, le curseur pour modifier la taille des vignettes. Le mode Grille et les cases permettent de déplacer ou de tourner plusieurs pages. Un nouvel import vide l’historique des modifications. Limites cumulées de 80 Mio et 200 pages.

## Déploiement

GitHub Pages publie `index.html` depuis la racine de `main`. L’URL de la page doit être inscrite comme URI de redirection de type SPA dans l’inscription d’application Microsoft Entra. Le code utilise les comptes Microsoft personnels et l’autorisation déléguée `Files.ReadWrite.AppFolder`.

## Données et récupération

Dans OneDrive, le dossier de l’application contient `depenses.json`. Les nouveaux reçus vont dans `Reçus personnels`. Les photos et images prises en charge par le navigateur sont converties en PDF sur l’appareil avant le transfert vers OneDrive. Les PDF d’origine sont conservés tels quels, jusqu’à 4 Mo. Les reçus existants restent à leur emplacement et dans leur format d’origine. Dans Excel, les reçus PDF sont des liens OneDrive et les anciennes photos restent intégrées au classeur. Les dépenses référencent les reçus par leur ID OneDrive.

Sauvegarder le dossier complet, y compris le fichier JSON et les anciens dossiers de reçus. En cas de suppression accidentelle, vérifier la corbeille OneDrive et l’historique des versions du fichier JSON correspondant. Avant de restaurer une version, conserver une copie de la version actuelle et fermer les autres onglets de l’application.

Si un enregistrement échoue après le téléversement d’un reçu, recharger les dépenses puis vérifier l’état de la dépense avant de réessayer. Un reçu téléversé peut rester dans OneDrive si l’application n’a pas reçu la confirmation de l’enregistrement.

## Kilométrage et taxes

Choisir la date de la dépense et le type **Kilométrage**, puis sélectionner **Modifier le taux de l’année**. Dépenses MD conserve ses taux par année. Une année sans taux personnalisé utilise le taux de base du mode. Les dépenses déjà enregistrées conservent leur taux tant qu’elles restent dans la même année.

Le mode **Taxes Incluses (QC)** calcule la TPS et la TVQ. Le mode **Taxes Incluses (CA)** calcule uniquement la TPS. **Sans taxes (hors CA)** laisse les deux champs vides. Les taxes applicables sont calculées à partir du montant payé après déduction du pourboire.

## Vérifications avant publication

- Sur un compte de test, créer la première dépense avec reçu dans Dépenses MD et vérifier le fichier JSON.
- Renommer un rapport existant et ouvrir un ancien reçu. Supprimer un rapport de test et vérifier les reçus des autres rapports.
- Dans deux onglets, modifier le même rapport et vérifier que le conflit déclenche un rechargement.
- Lors d’une recherche de taux de change, saisir un taux manuel et vérifier qu’il reste sélectionné après la réponse.
- Joindre une photo, une image et un PDF, puis vérifier les fichiers et les aperçus OneDrive. Vérifier que les formats non pris en charge sont refusés.
- Exporter le rapport Dépenses MD et ouvrir le classeur Excel.

## Tests locaux

Avec Python, Playwright, PyMuPDF et Pillow, lancer `python tests/desktop.py` et `python tests/editor.py`. Définir `ENGINE=firefox` ou `ENGINE=webkit` pour les moteurs Playwright installés, ou `CHROMIUM=/chemin/vers/brave` pour Brave. Les essais utilisent des documents fictifs et une connexion simulée. Le test de presse-papiers natif `python tests/collage.py` utilise un navigateur Chromium isolé et remplace son presse-papiers. Autres tests avec `python tests/regression.py` et `CHROMIUM=/usr/bin/chromium node tests/fusion-pdf.cjs` avec playwright-core installé.

## Récupération de l’assemblage PDF

Après affichage de « Brouillon local sauvegardé », actualiser le même onglet restaure les pages, leur ordre, les rotations et le nom du PDF. Les sources sont chiffrées avec AES-GCM dans IndexedDB. La clé, les noms et la disposition sont dans sessionStorage. Ce mécanisme ne protège pas contre un script malveillant de même origine ou une personne utilisant la session ouverte. Le brouillon expire 24 h après le premier import encore présent. Les fichiers chiffrés expirés sont nettoyés au prochain démarrage de l’outil. Tout retirer et la déconnexion dans cet onglet retirent la clé de récupération. Le téléchargement conserve le brouillon.

Ne comptez pas sur la récupération après fermeture, en cas de stockage bloqué ou pendant un import. L’historique Annuler ne survit pas au rafraîchissement. Le formulaire de dépenses et les exemples préchargés de demo/ sont exclus. Exécuter python tests/reprise.py dans les mêmes conditions que tests/editor.py.
