# LowRoute

GPS pour voitures de sport basses : il contourne les ralentisseurs trop hauts pour la garde au sol de chaque modèle.

Version de test réel, étape 1 : ville au choix (OpenStreetMap), position GPS, itinéraire selon la voiture, guidage, recalcul et alertes 350 m avant chaque ralentisseur.

**LowRoute est une aide à la conduite : le conducteur reste seul responsable.**

Données cartographiques © contributeurs OpenStreetMap (ODbL). Adresses : Géoplateforme (IGN) et geo.api.gouv.fr.

À chaque mise à jour, changer le numéro `V` dans `sw.js` pour que les téléphones reçoivent la nouvelle version.

Tests : `cd tests && gunzip -k *.gz && node engine.test.js && node e2e.js` (Chrome et Playwright requis pour le second).
