# Feuille de route et coûts (étape 3)

## Où on en est (13/12/2026)
Tout le code des modules A à K est écrit, avec 25 tests automatiques qui passent, un backtest sur 1 614 matchs et les règles du jeu entre amis testées sur PostgreSQL. **Rien n'est encore en ligne** : il reste à faire le guide du README (≈ 30 min).

## 2 semaines — MVP en ligne
- Mettre en ligne (README, étapes A à D) avec L1 + PL, sans IA.
- Laisser tourner le robot : les premières versions figées (J-3 → H-1) apparaissent, puis les premiers résultats sur la page Performance.
- Vérifier les 4 CGU de l'étape 4 (cotes, Highlightly, football-data.org, Open-Meteo).
- Mesurer Lighthouse sur l'adresse Netlify (Chrome → F12 → Lighthouse) et corriger.

## 1 mois — IA et jeu
- Ajouter la clé Claude + une 2ᵉ IA, avec un budget de 5 €/mois : comparer IA seule, collaboration, modèle et marché.
- Activer Supabase (étape E) et tester un groupe avec 3 ou 4 amis.
- Ajouter 1 ou 2 flux RSS de médias après vérification de leurs conditions.

## 3 mois — mesurer et ajuster
- Environ 300 matchs notés en L1 + PL : premières conclusions solides sur la calibration, l'AUC du score de risque et l'intérêt des IA.
- Ajuster les points du score de risque d'après les fausses alertes.
- Décider (chiffres à l'appui) d'un poids pour l'intuition, ou le laisser à 0 et le dire.
- Ajouter le gradient boosting (LightGBM) **seulement si** le backtest montre un gain par rapport à Dixon-Coles + Elo.
- Étendre à d'autres ligues si le budget et les quotas le permettent.

## Coûts mensuels (estimations — à vérifier sur les pages tarifs officielles)
| Poste | Coût | Détail |
|---|---|---|
| Netlify (offre Free) | 0 € | 300 crédits/mois. Une mise en ligne = 15 crédits ; bande passante = 20 crédits par Go. Avec 5 mises en ligne par mois, il reste ≈ 11 Go, soit de l'ordre de 100 000 visites (estimation : ≈ 50 Ko par visite, données compressées) |
| GitHub Actions | 0 € | gratuit pour un dépôt public (≈ 8 exécutions par jour de 2 à 5 min) |
| GitHub Pages | 0 € | limites d'usage raisonnable de GitHub, à vérifier |
| Supabase (offre gratuite) | 0 € | pour quelques centaines de joueurs ; limites à vérifier |
| Sources de données | 0 € | offres gratuites ; API-Football Pro (19 $/mois d'après ton README) **non nécessaire** |
| IA | 0 à 5 € | plafond dur réglable (`AI_MONTHLY_BUDGET_EUR`). Estimation prudente avec les prix par défaut (5 € / 25 € par million de jetons, **à remplacer par les vrais prix**) : ≈ 0,20 € par match avec 2 IA × 2 paliers × 2 appels. 5 € couvrent ≈ 25 matchs par mois. Pour tout couvrir en L1 + PL (≈ 80 matchs par mois), il faut ≈ 16 €, ou bien une seule IA, ou seulement le palier H-1 |
| **Total** | **0 à 5 €** | |
