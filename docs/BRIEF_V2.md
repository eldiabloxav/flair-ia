# Brief v2 — Flair IA (validé le 13/12/2026, « champ libre »)

**Produit** : Flair IA, pronostics football par IA. « Des probabilités, pas des promesses. » Football uniquement.
Gratuit, sans pub, sans abonnement, sans revenu, sans affiliation. Aucun argent réel, aucun lot, aucun lien vers un opérateur. 18+, France / Europe.

## Champs renseignés (avec les valeurs par défaut proposées à l'étape 0)
| Champ | Valeur retenue | Origine |
|---|---|---|
| Stack | Robot Python 3.12 (NumPy, SciPy, httpx) sur GitHub Actions ; données JSON sur GitHub Pages ; app PWA HTML/CSS/JS sur Netlify ; option Supabase (PostgreSQL) pour le jeu entre amis | diagnostic étape 1 + étape 2 |
| Fonctions existantes | celles de « Mes paris foot » : fiche match, modèles Dixon-Coles + Elo + marché, backtest, sources gratuites, carnet de paris réels | diagnostic |
| Problèmes actuels | app locale seulement ; le mélange utilisait 60 % de cotes ; aucune prédiction conservée ; ClubElo injoignable ; partie argent réel incompatible | diagnostic |
| Ligues du MVP | Ligue 1 + Premier League (réglable : `FLAIR_COMPETITIONS`) | proposition par défaut |
| Budget mensuel | 0 € d'hébergement ; IA plafonnées à 5 €/mois (réglable) | proposition par défaut |
| Équipe | seul | contexte |
| Niveau en code | débutant (guide pas à pas) | contexte |
| Mise max (jeu virtuel) | 10 % du solde | proposition par défaut |
| Écart max IA / modèle | 10 points de pourcentage | proposition par défaut |

## Décisions qui corrigent le brief v1
1. **Deux apps séparées** : « Mes paris foot » (perso, intacte) et Flair IA (publique, sans argent réel).
2. **Version notée = la dernière publiée avant le coup d'envoi** (H-1 normalement). Toutes les versions restent visibles.
3. **Pas de plafond d'affichage à 85 %** : on affiche la vraie probabilité, avec la phrase « un favori à X % ne gagne pas environ 1 match sur N ». Afficher un chiffre modifié contredirait « tout chiffre traçable ».
4. **RGPD vs journal immuable** : les prédictions de Flair restent immuables ; les paris virtuels d'un joueur qui supprime son compte sont **anonymisés**, pas conservés à son nom.
5. **Compte léger** (pseudonyme, connexion anonyme) uniquement pour les groupes ; tout le reste marche sans compte.
6. **Le modèle statistique est « pur »** : les cotes n'entrent plus dans le calcul, elles servent de comparaison.
7. **Intuition (E)** : poids 0 dans le pronostic tant que le test A/B n'a pas prouvé un gain.
8. **IA (D, J)** : branchées mais éteintes sans clé ; consultées seulement à J-1 et H-1 pour tenir le budget.
9. **Réseaux sociaux, forums, tipsters** : non branchés (accès souvent payant ou interdit par les CGU). Seuls les flux RSS de médias, avec titres et liens uniquement.
10. **Marchés de cotes** : seuls 1/N/2, plus/moins 2,5 et handicap asiatique existent dans nos sources gratuites. Les autres sont affichés « indisponible ».

## Critères de réussite (inchangés, mesurés)
Pronostic visible en 0 clic depuis l'accueil · Lighthouse élevé · calibration publiée (même si elle est moins bonne que le marché) · tout chiffre traçable à une source datée · dossier depuis le cache en < 3 s · groupe créé en < 30 s.
