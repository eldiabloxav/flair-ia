# Tests, déploiement, dérive du modèle et risques (étape 11)

## Tests
| Quoi | Comment | Résultat au 13/12/2026 |
|---|---|---|
| Moteur Python (25 tests) | `python -m pytest tests -q` | ✅ 25 / 25 (bout en bout sur la vraie base comprise) |
| Paliers J-3 → H-1, fichier figé non réécrit, falsification détectée | `test_flair.py` | ✅ |
| IA : JSON strict, ajustement sans donnée citée rejeté, ancre ±10 pts, mots interdits filtrés | `test_flair.py` | ✅ (2 bugs trouvés et corrigés) |
| Le risque de surprise ne fait que baisser la confiance | `test_flair.py` | ✅ |
| Aucun mot interdit, aucun lien d'opérateur, aucune clé dans le code, mentions 18+ / 09 74 75 13 13 | `test_flair.py` | ✅ |
| Règles du jeu entre amis (mise 10 à 10 %, match commencé, pause 24 h, limite par jour, règlement, remboursement, classement, suppression anonymisée) | `supabase/schema.sql` testé sur PostgreSQL 16 | ✅ |
| App : affichage mobile, dossier, performance, pari virtuel, partage + QR | navigateur automatisé (Chromium), 0 erreur JavaScript | ✅ |
| Connexion anonyme Supabase et appels réels aux IA | — | ⚠️ **non testés ici** (il faut de vraies clés) : à vérifier lors de la mise en ligne |

## Déploiement
Voir le README, étapes A à E. Avant d'ouvrir au public :
1. Vérifier les CGU (`docs/SOURCES.md`) et la conformité (`docs/CONFORMITE.md`).
2. Lancer Lighthouse sur l'adresse Netlify (objectif : 90 ou plus en performance et en accessibilité).
3. Laisser tourner le robot 1 à 2 semaines « en privé » pour avoir des premières versions figées.

## Dérive du modèle (quand le football change)
- **Ce qui la signale** : sur la page Performance, la log-loss glissante monte, ou la calibration s'écarte de la diagonale. Comparer surtout à la colonne « Marché », qui sert de témoin.
- **Seuil d'alerte proposé** : sur les 100 derniers matchs, une log-loss supérieure de plus de 0,03 à celle du backtest (≈ 1,00), ou une tranche de calibration avec plus de 100 cas écartée de plus de 8 points.
- **Que faire** : relancer le backtest (automatique chaque semaine), revoir la demi-vie de Dixon-Coles (180 jours) et l'avantage du terrain de l'Elo. Ne **jamais** modifier une version déjà figée : la nouvelle version du modèle porte un nouveau numéro (`model_version`).

## Risques principaux
| Risque | Gravité | Parade |
|---|---|---|
| Une CGU interdit d'afficher les cotes publiquement | haute | n'afficher que l'écart modèle / marché, ou retirer la section Marché |
| Le robot GitHub part en retard et rate H-1 | moyenne | c'est le dernier palier publié avant le match qui compte ; c'est indiqué dans l'app |
| Crédits Netlify épuisés : site en pause | moyenne | la règle `ignore` évite les mises en ligne inutiles ; surveiller l'onglet Usage de Netlify |
| Dépassement du budget IA | faible | plafond dur dans le code : au-delà, les IA sont coupées et le modèle seul est utilisé |
| ClubElo ou une autre source tombe | faible | repli automatique ; la donnée est affichée « indisponible » et la confiance baisse |
| Prompt injection via un titre de presse | faible | titres traités comme données ; IA bornées à ±10 pts ; tout ajustement doit citer une donnée |
| Le jeu virtuel donne envie de parier pour de vrai | à surveiller | aucun lien d'opérateur, pause 24 h, limite par jour, message 09 74 75 13 13, aucune mécanique de rétention |
| Données personnelles | faible | pas de compte sauf pseudonyme ; rien d'autre ne quitte l'appareil ; suppression en 1 geste |
| Le dépôt public expose le code | faible | voulu (transparence) ; les clés restent dans les Secrets GitHub |
