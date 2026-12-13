# ⚽ Flair IA — Pronostics football par IA

> **Des probabilités, pas des promesses.**
> Gratuit · sans pub · sans abonnement · sans argent réel · 18+
> Joueurs Info Service : **09 74 75 13 13** (appel non surtaxé)

Flair IA calcule pour chaque match de football trois probabilités (1 / N / 2), un niveau de confiance, un risque de surprise et une explication en 3 puces. Chaque pronostic est **figé avant le match**, et une page publique **Performance** montre tous les résultats, échecs compris.

Ce projet reprend le meilleur de « Mes paris foot » : les sources, le rapprochement des équipes, les modèles Dixon-Coles et Elo, et le backtest. **Toute la partie argent réel a été retirée** (bankroll, Kelly, « value bets », bouton Parier). « Mes paris foot » reste intacte de son côté.

---

## 1. Comment ça marche (schéma)

```
GitHub (gratuit)                                   Netlify (gratuit)
┌──────────────────────────────┐                   ┌───────────────────────────┐
│ Robot toutes les 3 h          │  fichiers JSON   │ App Flair IA (PWA)         │
│ collecte → calcul → paliers   │ ───────────────▶ │ Matchs · Performance ·     │
│ figés → publication gh-pages  │  (GitHub Pages)  │ Jeu · Infos                │
└──────────────────────────────┘   via /data/*     └───────────────────────────┘
        │ (facultatif)                                       │ (facultatif)
        └────────── Supabase : jeu entre amis ◀──────────────┘
```

Pourquoi ce découpage : Netlify ne fait pas tourner Python, et chaque mise en ligne coûte 15 des 300 crédits gratuits du mois. Le calcul se fait donc sur GitHub, et Netlify ne republie que quand l'app elle-même change. Détails : `docs/ARCHITECTURE.md`.

---

## 2. Mettre en ligne, pas à pas (≈ 30 minutes, une seule fois)

### Étape A — Créer le dépôt GitHub
1. Crée un compte sur <https://github.com> si tu n'en as pas.
2. Clique sur **New repository**. Nom : `flair-ia`. Coche **Public** : les minutes du robot sont alors gratuites et illimitées, et GitHub Pages fonctionne. Tes clés restent secrètes, voir l'étape B.
3. Sur la page du dépôt vide, clique sur **uploading an existing file**. Glisse **tout le contenu** du dossier `FlairIA` (sauf `data/` s'il existe), puis **Commit changes**.
   - ⚠️ Le dossier caché `.github` doit être envoyé aussi. S'il n'apparaît pas dans l'Explorateur Windows : *Affichage → Afficher → Éléments masqués*.

### Étape B — Ranger les clés (facultatif, mais recommandé)
Dans le dépôt : **Settings → Secrets and variables → Actions → New repository secret**. Ajoute chaque clé que tu as (les mêmes que dans « Mes paris foot ») :

| Secret | À quoi ça sert | Obligatoire ? |
|---|---|---|
| `FOOTBALL_DATA_ORG_KEY` | calendrier officiel, statuts | conseillé |
| `HIGHLIGHTLY_KEY` | compositions officielles (≈ 1 h avant) | conseillé |
| `ODDS_API_KEY` | cotes récentes (comparaison avec le modèle) | conseillé |
| `ANTHROPIC_API_KEY` | avis de Claude (modules D, E, J) | non |
| `OPENAI_API_KEY` ou `MISTRAL_API_KEY` | 2ᵉ IA pour la concurrence et la critique croisée | non |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | jeu entre amis (groupes, classements) | non |

Dans l'onglet **Variables** du même écran, tu peux régler : `FLAIR_COMPETITIONS` (défaut `FL1,PL`), `FLAIR_SITE_URL` (l'adresse Netlify, pour les aperçus de partage), `AI_MONTHLY_BUDGET_EUR` (défaut 5), `AI_MAX_SHIFT_POINTS` (défaut 10), `OPENAI_MODEL` / `MISTRAL_MODEL` (nom du modèle choisi chez ce fournisseur), `FLAIR_RSS_FEEDS` (flux RSS de médias, séparés par des virgules).

> Les clés ne sont **jamais** écrites dans le code ni dans le chat. GitHub les injecte seulement au moment où le robot tourne.

### Étape C — Lancer le robot une première fois
1. Onglet **Actions** → si GitHub le demande, clique sur *I understand my workflows, go ahead and enable them*.
2. Clique sur **Robot Flair IA**, puis **Run workflow**. La première fois, il faut 5 à 10 minutes : il télécharge 4 saisons d'historique.
3. Quand c'est vert ✅ : **Settings → Pages → Source : Deploy from a branch → Branch : `gh-pages` / root → Save**.
4. Vérifie : `https://TON-PSEUDO.github.io/flair-ia/data/matches.json` doit afficher du texte.

### Étape D — Mettre l'app sur Netlify
1. Ouvre `netlify.toml` (sur GitHub, icône crayon) et remplace **2 fois** `VOTRE-PSEUDO-GITHUB` par ton pseudo GitHub. Enregistre (Commit).
2. Sur <https://app.netlify.com> : **Add new site → Import an existing project → GitHub → flair-ia**. Ne change rien, puis **Deploy**.
3. Ouvre l'adresse donnée par Netlify (par ex. `https://flair-ia.netlify.app`). Tu dois voir la liste des matchs.
4. Reviens dans GitHub → Variables → `FLAIR_SITE_URL` = cette adresse, pour que les aperçus de partage soient complets.

### Étape E (facultative) — Le jeu entre amis
1. Crée un projet gratuit sur <https://supabase.com>.
2. **SQL Editor → New query** : colle tout `supabase/schema.sql` → **Run**.
3. **Authentication → Sign In / Providers → Anonymous sign-ins** : active-le. Les joueurs n'ont besoin ni d'e-mail ni de mot de passe, un pseudonyme suffit.
4. **Project Settings → API** : copie l'**URL** et la clé **anon** dans `site/config.js`. La clé anon est publique par conception : la sécurité vient des règles écrites dans `schema.sql`. Copie la clé **service_role** dans les *Secrets* GitHub (`SUPABASE_SERVICE_KEY`), **jamais** dans `config.js`.

Sans Supabase, le jeu fonctionne en **solo** (« Toi vs l'IA ») sur chaque appareil.

---

## 3. Installer l'app sur un téléphone ou un PC
- **Android (Chrome)** : ouvre le site → menu ⋮ → *Installer l'application*.
- **iPhone (Safari)** : bouton Partager → *Sur l'écran d'accueil*.
- **PC (Chrome / Edge)** : icône d'installation dans la barre d'adresse.

L'app s'ouvre ensuite comme une vraie application, même hors ligne, avec les dernières données consultées.

---

## 4. Tester sur ton PC (facultatif)
```
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python -m pytest tests -q             (tests automatiques)
.venv\Scripts\python -m moteur.run --out sortie     (le robot, en local)
```
Pour réutiliser l'historique de « Mes paris foot » sans tout retélécharger : copie `Documents\MesParisFoot\data\mesparisfoot.sqlite3` vers `FlairIA\data\flair.sqlite3`.

---

## 5. Ce que contient le projet

| Dossier / fichier | Rôle | Modules |
|---|---|---|
| `moteur/sources/` | une source = un fichier (cache + quotas) | B |
| `moteur/services/` | équipes, stats, modèles Dixon-Coles / Elo | A, B |
| `moteur/flair/predict.py` | modèle **pur** (sans les cotes), confiance, « Pourquoi ? » | A |
| `moteur/flair/backtest.py` | backtest multi-saisons sans fuite du futur | A |
| `moteur/flair/market.py` | cotes → probabilités sans marge, mouvements anormaux | K |
| `moteur/flair/dossier.py` | dossier complet d'un match (JSON versionné) | K |
| `moteur/flair/risk.py` | score de risque de surprise, avocat du diable | F |
| `moteur/flair/journal.py` | paliers J-3 → H-1, fichiers figés et signés | G |
| `moteur/flair/ai.py` | IA en concurrence + collaboration, JSON strict, ancre, budget | D, J |
| `moteur/flair/intuition.py` | titres de presse (RSS) + mouvements de cotes | E |
| `moteur/flair/performance.py` | page Performance, classement des IA, post-mortems | F, D |
| `moteur/flair/share.py` | liens courts, aperçus Open Graph, images | H |
| `moteur/flair/groups_backend.py` + `supabase/schema.sql` | jeu virtuel entre amis | I |
| `site/` | l'app (PWA) : Matchs, Dossier, Performance, Jeu, Infos | C, H, I |
| `.github/workflows/robot.yml` | le robot planifié | G |
| `docs/` | brief v2, architecture, feuille de route, sources, backtest, risques, conformité | — |

---

## 6. Règles de conduite intégrées
- Aucune promesse de gain. Les mots « sûr », « garanti », « 100 % » sont filtrés, et un test automatique le vérifie.
- La règle « **un favori à 85 % ne gagne pas environ 1 match sur 7** » est affichée dans l'app.
- Donnée manquante = « indisponible » et confiance plus basse. Rien n'est deviné.
- Texte venu du web = **donnée**, jamais instruction : c'est écrit dans les consignes données aux IA.
- Mention permanente : *Information, aucun résultat garanti. 18+. 09 74 75 13 13*.
- Les obligations légales (ANJ, CNIL, boutiques d'applications) sont **à faire vérifier** : voir `docs/CONFORMITE.md`.
