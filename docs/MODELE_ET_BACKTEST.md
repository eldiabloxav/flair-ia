# Modèle et backtest (chantier A)

## Le modèle « pur »
- **Dixon-Coles** : une force d'attaque et une force de défense par équipe, estimées sur 3 saisons. Les matchs récents comptent plus (demi-vie de 180 jours), les buts sont mélangés aux xG (40 %), et les petits scores (0-0, 1-0, 1-1) sont corrigés. Le modèle donne les buts attendus et la probabilité de chaque score (loi de Poisson).
- **Elo** : un classement qui monte et descend après chaque match, avec un avantage du terrain de 60 points. Il est calculé par Flair sur tout l'historique, selon la même méthode en production et au backtest.
- **Mélange** : 40 % Dixon-Coles + 60 % Elo. **Les cotes n'entrent pas dans le calcul.**
- Poids choisis sur L1 + PL 2025-26 et 2026-27 (935 matchs). Un recalibrage appris sur 2025-26 n'a rien amélioré sur 2026-27 : il n'a donc pas été appliqué (pas de réglage inutile).

## Méthode du backtest (sans fuite du futur)
Chaque semaine, Dixon-Coles est réentraîné **uniquement** avec les matchs joués avant le lundi de cette semaine. L'Elo utilisé est celui d'**avant** le match. Le marché est représenté par les cotes de **clôture**, débarrassées de leur marge.

## Résultats — Ligue 1 + Premier League (calculés le 13/12/2026)
Log-loss : plus c'est bas, mieux c'est. « Favori trouvé » = l'issue la plus probable s'est produite.

| Saison | Matchs | Modèle Flair | Dixon-Coles seul | Elo seul | **Marché (clôture)** | Référence naïve |
|---|---|---|---|---|---|---|
| 2024-25 | 679 | 0,981 · 53,2 % | 0,985 | 0,986 | **0,964 · 55,2 %** | 1,071 |
| 2025-26 | 682 | 1,018 · 49,3 % | 1,028 | 1,019 | **0,999 · 51,2 %** | 1,074 |
| 2026-27 (en cours) | 253 | 1,010 · 51,0 % | 1,014 | 1,014 | **1,001 · 50,6 %** | 1,076 |
| **Total** | **1 614** | **1,001 · 51,2 %** | 1,008 | 1,005 | **0,984 · 52,8 %** | 1,073 |

**Lecture honnête** :
- Le modèle bat nettement la référence naïve (« toujours 44 / 26 / 30 »).
- Le mélange fait mieux que chacun de ses deux modèles pris seul.
- **Le marché reste meilleur**, c'est attendu : les cotes de clôture intègrent les compositions, les blessures et l'argent de milliers de parieurs. L'app le dit publiquement (critère de réussite : « sinon le dire »).

**Calibration** (le modèle annonce X %, combien de fois ça arrive ?) : bonne de 0 à 60 %, et de 70 à 90 %. La tranche 60-70 % est **trop confiante** : 64,7 % annoncés pour 56,4 % observés, sur 303 cas. C'est le premier point à surveiller sur la page Performance.

## Exemple chiffré d'un match raté (étape 11)
**Lens – Le Havre, 5 décembre 2026, Ligue 1. Score : 0-1.**

| | 1 (Lens) | N | 2 (Le Havre) |
|---|---|---|---|
| Modèle Flair (avant le match) | **74,0 %** | 15,7 % | 10,3 % |
| Marché, clôture sans marge | 69,6 % | 18,3 % | 12,1 % |

Ce qui s'est passé sur le terrain (football-data.co.uk) : Lens a tiré **25 fois** contre 9, pour **2,14 xG** contre **0,43**.

Diagnostic avec les deux causes d'échec du module F :
1. **Malchance normale ?** Oui, très probablement. Lens a produit cinq fois plus d'occasions dangereuses. Un favori à 74 % ne gagne pas environ **1 match sur 4** : sur 100 matchs de ce type, environ 26 se terminent comme celui-ci.
2. **Contexte non vu ?** Rien ne l'indique dans les données disponibles : le marché, qui voit les compositions, était presque d'accord (69,6 %).

**Leçon** : on ne change pas le modèle à cause d'un match. On le change si la **calibration** dérive sur des centaines de matchs. C'est exactement ce que fait la page Performance (post-mortem automatique des erreurs à plus de 70 %).

## Gradient boosting (XGBoost / LightGBM)
Prévu dans le brief, **pas encore activé** : avec environ 2 000 matchs par paire de ligues, un modèle à arbres risque de sur-apprendre et de faire moins bien que Dixon-Coles + Elo. Règle : on l'ajoute seulement s'il bat le modèle actuel au backtest, sur une saison qu'il n'a jamais vue.
