# Tableau des sources (étape 4 — modules B et K)

⚠️ Les licences et quotas ci-dessous viennent du README de « Mes paris foot » (vérifié en décembre 2026) et de ce que les sites annoncent. **Ce ne sont pas des avis juridiques** : relis chaque CGU avant la mise en ligne publique, surtout pour **republier** des données (une app publique n'est pas un usage personnel).

| Source | Données | Licence / usage (à confirmer) | Limites | Fiabilité | Action avant mise en ligne |
|---|---|---|---|---|---|
| football-data.co.uk (CSV) | résultats, mi-temps, arbitre (Angleterre), xG d'équipe, tirs, corners, cartons, cotes d'ouverture et de clôture | données publiques, usage libre annoncé | MAJ 1 à 2 fois par semaine | élevée | relire la page « Notes » du site |
| openfootball (GitHub) | calendrier, journées | domaine public (CC0) annoncé | horaires tardifs | moyenne | aucune |
| football-data.org | calendrier officiel, statuts, Ligue des champions, buteurs | offre gratuite ; vérifier si l'affichage public est autorisé | 10 requêtes/min | élevée | **relire les CGU** |
| Highlightly | compositions officielles, Europa / Conference League | offre gratuite | 100 requêtes/jour | élevée | **relire les CGU** |
| The Odds API | cotes 1/N/2 et plus/moins de nombreux bookmakers | offre gratuite ; **republication publique des cotes à vérifier** | 500 crédits/mois | élevée | **relire les CGU** — si c'est interdit, afficher seulement l'écart modèle / marché |
| ClubElo | Elo européen | accès libre | souvent injoignable | élevée | l'app se rabat sur l'Elo calculé par Flair |
| Open-Meteo | météo au coup d'envoi | CC BY 4.0, gratuit pour un usage non commercial (annoncé) | ≈ 10 000 appels/jour annoncés | élevée | ajouter la mention « Météo : Open-Meteo » (déjà dans le dossier) |
| API-Football | blessés, stats joueurs | offre gratuite limitée aux saisons 2022-2024 (d'après ton README) | — | — | non utilisée sans offre Pro |
| Flux RSS de médias | titres + liens | flux prévus pour être repris ; **titres et liens seulement**, jamais l'article | 1 lecture / 90 min | variable | choisir les flux et relire leurs conditions |
| StatsBomb open data, Understat, FBref | (cités dans le brief) | — | — | — | **non branchés** : StatsBomb ne couvre pas la saison en cours ; d'après ton README, FBref a retiré ses stats avancées ; Understat : pas d'API officielle connue (à vérifier) |

## Marchés de cotes (module K)
| Marché | Disponible ? |
|---|---|
| 1/N/2 (ouverture, actuel, clôture, mouvements) | ✅ |
| Double chance, remboursé si nul | ✅ calculés à partir du 1/N/2 |
| Plus/moins de 2,5 buts | ✅ |
| Handicap asiatique | ✅ ouverture et clôture (football-data.co.uk) |
| Handicap européen, score exact, mi-temps / fin, les deux marquent, buts par équipe, buteur, cartons, corners, tirs | ❌ « indisponible » : aucune source gratuite trouvée. Alternative : offre payante d'une API de cotes, ou retrait du MVP (choix actuel) |

## Ce qui n'est pas disponible gratuitement (affiché « indisponible »)
Blessés et suspendus en temps réel, compositions probables, entraîneurs, assistants de l'arbitre, état de la pelouse, conférences de presse, possession et pressing, événements de match. Sans ces données, l'incertitude est plus grande : le risque de surprise monte et la confiance baisse.
