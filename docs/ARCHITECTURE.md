# Architecture (étape 2)

```
                        ┌───────────────────── GitHub Actions (toutes les 3 h) ─────────────────────┐
 Sources gratuites ───▶ │ moteur/services/sync.py      collecte (cache + quotas, une source en panne │
 football-data.co.uk    │                              ne bloque pas les autres)                    │
 openfootball           │ moteur/flair/predict.py      modèle PUR : 40 % Dixon-Coles + 60 % Elo     │
 football-data.org      │ moteur/flair/market.py       cotes → probas sans marge (comparaison)      │
 Highlightly            │ moteur/flair/risk.py         risque de surprise + avocat du diable        │
 The Odds API           │ moteur/flair/intuition.py    RSS (titres) + mouvements de cotes           │
 ClubElo, Open-Meteo    │ moteur/flair/ai.py           orchestrateur multi-IA (J-1, H-1)            │
 Flux RSS               │ moteur/flair/dossier.py      dossier complet d'un match (JSON)            │
                        │ moteur/flair/journal.py      palier figé + SHA-256, jamais réécrit        │
                        │ moteur/flair/performance.py  notes, calibration, classement des IA        │
                        │ moteur/flair/share.py        pages /m/<id> + images Open Graph            │
                        └──────────────┬──────────────────────────────────────┬────────────────────┘
                                       │ git push (historique = journal daté) │ REST (facultatif)
                                       ▼                                      ▼
                          Branche gh-pages → GitHub Pages            Supabase (PostgreSQL)
                          data/*.json, m/*.html, og/*.png            matchs, joueurs, groupes, paris
                                       │                                      ▲
                       Netlify : /data/* et /m/* redirigés (200)              │ RPC sécurisées (RLS)
                                       ▼                                      │
                          App PWA (site/) : Matchs · Dossier · Performance · Jeu · Infos
                          service worker = hors ligne ; aucune donnée perso hors appareil
```

## Les briques demandées
| Brique | Où | Comment |
|---|---|---|
| Backend | `moteur/` (robot) | Python, exécuté par GitHub Actions ; pas de serveur à maintenir |
| API | fichiers JSON statiques | `matches.json`, `match/<id>.json`, `performance.json`, `backtest.json`, `status.json` |
| App | `site/` | une seule PWA pour Android, iOS et PC |
| Orchestrateur multi-IA | `moteur/flair/ai.py` | avis indépendants → critique croisée (1 à 2 boucles) → synthèse bornée → vérification |
| Planificateur | `.github/workflows/robot.yml` | cron 3 h + bouton manuel ; un seul robot à la fois (`concurrency`) ; reprise : chaque exécution reprend tout là où l'état l'indique |
| Journal immuable | `moteur/flair/journal.py` + historique Git de `gh-pages` | refus d'écraser, empreinte SHA-256, horodatage Git |
| Module « match unique » | `moteur/flair/dossier.py` | un JSON par match, champs absents = « indisponible » |

## Pourquoi pas tout sur Netlify ?
- Les fonctions Netlify n'acceptent que JavaScript / TypeScript et Go, pas Python.
- Offre gratuite : 300 crédits par mois ; une mise en ligne en production = 15 crédits ; au-delà du plafond, le site est mis en pause jusqu'au mois suivant.
- Donc : Netlify héberge l'app, republiée seulement quand `site/` change (règle `ignore` dans `netlify.toml`).

## Temps de réponse visé
L'app lit des fichiers déjà calculés (≈ 10 Ko compressés pour la liste, ≈ 6 Ko par dossier) : moins de 2 s sur mobile, et le dossier s'ouvre instantanément depuis le cache du service worker.
