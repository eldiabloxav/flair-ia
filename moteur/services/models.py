"""Modèles de pronostic.

1. Dixon-Coles : chaque équipe a une force d'attaque et de défense ; les buts
   suivent une loi de Poisson, corrigée pour les petits scores (0-0, 1-0, 0-1,
   1-1). Les matchs récents comptent plus (demi-vie réglable) et les buts
   peuvent être mélangés aux xG (moins de hasard).
2. Elo : un classement qui monte/descend après chaque match. La différence
   d'Elo donne une espérance de victoire, convertie en buts attendus.
3. Marché : les cotes des bookmakers, débarrassées de leur marge.

La probabilité finale est une moyenne pondérée des trois (poids réglables).
"""
from __future__ import annotations

import json
import math
import threading
from collections import defaultdict
from datetime import datetime, timedelta, timezone

import numpy as np
from scipy.optimize import minimize, minimize_scalar
from scipy.stats import poisson

from .. import db

MAX_GOALS = 10
LEAGUES = ("PL", "PD", "SA", "BL1", "FL1")
SYNTHETIC_BOOKS = ("Meilleure cote", "Moyenne marché")
# Bourse d'échange : cotes hors commission, inaccessibles aux parieurs en France -> exclue de la meilleure cote
NOT_BETTABLE = ("Betfair Exchange",)
_cache: dict = {}
_lock = threading.RLock()


def clear_cache() -> None:
    with _lock:
        _cache.clear()


# ---------------------------------------------------------------------------
# Outils Poisson
# ---------------------------------------------------------------------------

def _tau_matrix(lh: float, la: float, rho: float) -> np.ndarray:
    tau = np.ones((MAX_GOALS + 1, MAX_GOALS + 1))
    tau[0, 0] = 1 - lh * la * rho
    tau[0, 1] = 1 + lh * rho
    tau[1, 0] = 1 + la * rho
    tau[1, 1] = 1 - rho
    return np.clip(tau, 0, None)


def score_matrix(lh: float, la: float, rho: float = 0.0) -> np.ndarray:
    goals = np.arange(MAX_GOALS + 1)
    m = np.outer(poisson.pmf(goals, lh), poisson.pmf(goals, la)) * _tau_matrix(lh, la, rho)
    return m / m.sum()


def markets_from_matrix(m: np.ndarray) -> dict:
    """Toutes les probabilités utiles à partir de la matrice des scores."""
    n = m.shape[0]
    i, j = np.indices(m.shape)
    total = i + j
    diff = i - j
    out = {
        "1X2": {"H": float(m[diff > 0].sum()), "D": float(m[diff == 0].sum()), "A": float(m[diff < 0].sum())},
        "OU": {}, "BTTS": {"Y": float(m[(i > 0) & (j > 0)].sum())},
        "AH": {}, "exact": [], "clean_sheet": {"H": float(m[:, 0].sum()), "A": float(m[0, :].sum())},
        "xg": {"H": float((i * m).sum()), "A": float((j * m).sum())},
    }
    out["BTTS"]["N"] = 1 - out["BTTS"]["Y"]
    out["DC"] = {"1X": out["1X2"]["H"] + out["1X2"]["D"], "X2": out["1X2"]["A"] + out["1X2"]["D"],
                 "12": out["1X2"]["H"] + out["1X2"]["A"]}
    for line in (0.5, 1.5, 2.5, 3.5, 4.5):
        over = float(m[total > line].sum())
        out["OU"][str(line)] = {"O": over, "U": 1 - over}
    # Handicap asiatique (côté domicile) : probabilités gagné / remboursé / perdu
    for line in (-2.5, -2.0, -1.5, -1.0, -0.5, 0.0, 0.5, 1.0, 1.5, 2.0):
        adj = diff + line
        out["AH"][str(line)] = {"win": float(m[adj > 0].sum()), "push": float(m[adj == 0].sum()),
                                "lose": float(m[adj < 0].sum())}
    flat = [(float(m[a, b]), f"{a}-{b}") for a in range(min(n, 6)) for b in range(min(n, 6))]
    out["exact"] = [{"score": s, "p": p} for p, s in sorted(flat, reverse=True)[:8]]
    return out


def lambdas_from_win_expectancy(we: float, total: float = 2.7) -> tuple[float, float]:
    """Trouve les buts attendus (domicile, extérieur) qui reproduisent une espérance Elo."""
    def expect(s: float) -> float:
        lh, la = max((total + s) / 2, 0.08), max((total - s) / 2, 0.08)
        mk = markets_from_matrix(score_matrix(lh, la))["1X2"]
        return mk["H"] + 0.5 * mk["D"]

    lo, hi = -total + 0.2, total - 0.2
    for _ in range(40):
        mid = (lo + hi) / 2
        if expect(mid) < we:
            lo = mid
        else:
            hi = mid
    s = (lo + hi) / 2
    return max((total + s) / 2, 0.08), max((total - s) / 2, 0.08)


# ---------------------------------------------------------------------------
# Dixon-Coles
# ---------------------------------------------------------------------------

def _matches_for_fit(comp: str, before: str, years: float = 3.0) -> list[dict]:
    lo = (datetime.fromisoformat(before) - timedelta(days=int(365 * years))).isoformat()
    return db.query(
        "SELECT home_id, away_id, fthg, ftag, home_xg, away_xg, utc_date FROM matches "
        "WHERE competition_id=? AND status='FINISHED' AND fthg IS NOT NULL AND utc_date < ? AND utc_date >= ? "
        "ORDER BY utc_date", (comp, before, lo))


def fit_dixon_coles(matches: list[dict], ref_date: str, half_life_days: float = 180.0,
                    xg_weight: float = 0.4, ridge: float = 0.05) -> dict | None:
    if len(matches) < 60:
        return None
    teams = sorted({m["home_id"] for m in matches} | {m["away_id"] for m in matches})
    idx = {t: k for k, t in enumerate(teams)}
    n = len(teams)
    ref = datetime.fromisoformat(ref_date)
    xi = math.log(2) / max(half_life_days, 1)
    hi = np.array([idx[m["home_id"]] for m in matches])
    ai = np.array([idx[m["away_id"]] for m in matches])
    gh = np.array([m["fthg"] for m in matches], dtype=float)
    ga = np.array([m["ftag"] for m in matches], dtype=float)
    xh = np.array([m["home_xg"] if m["home_xg"] is not None else np.nan for m in matches], dtype=float)
    xa = np.array([m["away_xg"] if m["away_xg"] is not None else np.nan for m in matches], dtype=float)
    has_xg = ~np.isnan(xh) & ~np.isnan(xa)
    yh = np.where(has_xg, (1 - xg_weight) * gh + xg_weight * np.nan_to_num(xh), gh)
    ya = np.where(has_xg, (1 - xg_weight) * ga + xg_weight * np.nan_to_num(xa), ga)
    days = np.array([(ref - datetime.fromisoformat(m["utc_date"])).total_seconds() / 86400 for m in matches])
    w = np.exp(-xi * np.clip(days, 0, None))
    w = w / w.mean()

    def loss_grad(p: np.ndarray):
        mu, home = p[0], p[1]
        att, dfn = p[2:2 + n], p[2 + n:]
        lh = np.exp(mu + home + att[hi] + dfn[ai])
        la = np.exp(mu + att[ai] + dfn[hi])
        ll = w * (yh * np.log(lh) - lh + ya * np.log(la) - la)
        loss = -ll.sum() + ridge * (att @ att + dfn @ dfn) + 100 * att.sum() ** 2
        rh, ra = w * (yh - lh), w * (ya - la)
        g = np.zeros_like(p)
        g[0] = -(rh.sum() + ra.sum())
        g[1] = -rh.sum()
        g_att = -(np.bincount(hi, rh, n) + np.bincount(ai, ra, n)) + 2 * ridge * att + 200 * att.sum()
        g_def = -(np.bincount(ai, rh, n) + np.bincount(hi, ra, n)) + 2 * ridge * dfn
        g[2:2 + n], g[2 + n:] = g_att, g_def
        return loss, g

    p0 = np.zeros(2 + 2 * n)
    p0[0] = math.log(max((gh.mean() + ga.mean()) / 2, 0.3))
    p0[1] = 0.2
    res = minimize(loss_grad, p0, jac=True, method="L-BFGS-B", options={"maxiter": 500})
    p = res.x
    mu, home, att, dfn = p[0], p[1], p[2:2 + n], p[2 + n:]

    # rho : estimé sur les vrais scores (petits scores)
    lh_all = np.exp(mu + home + att[hi] + dfn[ai])
    la_all = np.exp(mu + att[ai] + dfn[hi])
    gh_i, ga_i = gh.astype(int), ga.astype(int)

    def rho_loss(rho: float) -> float:
        t = np.ones_like(lh_all)
        t = np.where((gh_i == 0) & (ga_i == 0), 1 - lh_all * la_all * rho, t)
        t = np.where((gh_i == 0) & (ga_i == 1), 1 + lh_all * rho, t)
        t = np.where((gh_i == 1) & (ga_i == 0), 1 + la_all * rho, t)
        t = np.where((gh_i == 1) & (ga_i == 1), 1 - rho, t)
        return -(w * np.log(np.clip(t, 1e-9, None))).sum()

    rho = float(minimize_scalar(rho_loss, bounds=(-0.25, 0.25), method="bounded").x)
    games = defaultdict(int)
    for m in matches[-400:]:
        games[m["home_id"]] += 1
        games[m["away_id"]] += 1
    return {
        "mu": float(mu), "home": float(home), "rho": rho, "n_matches": len(matches),
        "teams": {t: {"att": float(att[idx[t]]), "def": float(dfn[idx[t]]), "recent_games": games.get(t, 0)} for t in teams},
        "params": {"half_life_days": half_life_days, "xg_weight": xg_weight, "ridge": ridge},
        "avg_goals": float((gh.mean() + ga.mean())),
    }


def dc_model(comp: str, ref_date: str | None = None) -> dict | None:
    ref_date = ref_date or datetime.now(timezone.utc).replace(microsecond=0).isoformat()
    hl = db.get_setting_float("dc_half_life_days")
    xw = db.get_setting_float("dc_use_xg")
    key = ("dc", comp, ref_date[:10], hl, xw)
    with _lock:
        if key in _cache:
            return _cache[key]
    model = fit_dixon_coles(_matches_for_fit(comp, ref_date), ref_date, hl, xw)
    with _lock:
        _cache[key] = model
    return model


def dc_lambdas(model: dict, home_id: int, away_id: int) -> tuple[float, float] | None:
    th, ta = model["teams"].get(home_id), model["teams"].get(away_id)
    if not th or not ta:
        return None
    lh = math.exp(model["mu"] + model["home"] + th["att"] + ta["def"])
    la = math.exp(model["mu"] + ta["att"] + th["def"])
    return lh, la


# ---------------------------------------------------------------------------
# Elo
# ---------------------------------------------------------------------------
ELO_K = 20.0
ELO_HFA = 60.0


def _goal_mult(gd: int) -> float:
    gd = abs(gd)
    return 1.0 if gd <= 1 else (1.5 if gd == 2 else (11 + gd) / 8)


def compute_local_elo(store: bool = True) -> dict:
    """Elo calculé sur tout l'historique stocké. Renvoie aussi les Elo d'avant-match."""
    rows = db.query("SELECT id, competition_id, season, home_id, away_id, fthg, ftag, utc_date FROM matches "
                    "WHERE status='FINISHED' AND fthg IS NOT NULL ORDER BY utc_date")
    ratings: dict[int, float] = {}
    first_season: dict[str, str] = {}
    pre: dict[int, tuple[float, float]] = {}
    history: list[tuple] = []
    for m in rows:
        comp = m["competition_id"]
        first_season.setdefault(comp, m["season"])
        for t in (m["home_id"], m["away_id"]):
            if t not in ratings:
                # Une équipe qui apparaît après la 1re saison est souvent un promu
                ratings[t] = 1500.0 if (comp not in LEAGUES or m["season"] == first_season[comp]) else 1440.0
        rh, ra = ratings[m["home_id"]], ratings[m["away_id"]]
        pre[m["id"]] = (rh, ra)
        we = 1 / (1 + 10 ** (-(rh + ELO_HFA - ra) / 400))
        res = 1.0 if m["fthg"] > m["ftag"] else (0.5 if m["fthg"] == m["ftag"] else 0.0)
        delta = ELO_K * _goal_mult(m["fthg"] - m["ftag"]) * (res - we)
        ratings[m["home_id"]] = rh + delta
        ratings[m["away_id"]] = ra - delta
        day = m["utc_date"][:10]
        history.append((m["home_id"], day, ratings[m["home_id"]], "local"))
        history.append((m["away_id"], day, ratings[m["away_id"]], "local"))
    if store and history:
        with db.get_conn() as conn:
            conn.execute("DELETE FROM elo WHERE source='local'")
            conn.executemany("INSERT OR REPLACE INTO elo(team_id, date, rating, source) VALUES (?,?,?,?)", history)
    with _lock:
        _cache["elo_pre"] = pre
        _cache["elo_now"] = ratings
    return {"ratings": ratings, "pre": pre}


def team_elo(team_id: int, at: str | None = None) -> tuple[float | None, str]:
    """Elo d'une équipe : ClubElo si disponible (comparable entre pays), sinon Elo local."""
    if at is None:
        row = db.query_one("SELECT rating FROM elo WHERE team_id=? AND source='clubelo' ORDER BY date DESC LIMIT 1", (team_id,))
        if row:
            return row["rating"], "clubelo"
    with _lock:
        now = _cache.get("elo_now")
    if now is None:
        now = compute_local_elo(store=False)["ratings"]
    if at is None:
        r = now.get(team_id)
        return (r, "local") if r is not None else (None, "")
    row = db.query_one("SELECT rating FROM elo WHERE team_id=? AND source='local' AND date < ? ORDER BY date DESC LIMIT 1",
                       (team_id, at[:10]))
    return (row["rating"], "local") if row else (None, "")


def elo_prediction(rh: float, ra: float, total_goals: float = 2.7, hfa: float = ELO_HFA, neutral: bool = False) -> dict:
    dr = rh - ra + (0 if neutral else hfa)
    we = 1 / (1 + 10 ** (-dr / 400))
    lh, la = lambdas_from_win_expectancy(we, total_goals)
    mk = markets_from_matrix(score_matrix(lh, la))
    return {"rating_home": round(rh, 1), "rating_away": round(ra, 1), "diff": round(dr, 1), "win_expectancy": we,
            "lambda_home": lh, "lambda_away": la, "markets": mk}


# ---------------------------------------------------------------------------
# Marché
# ---------------------------------------------------------------------------

def latest_odds(match_id: int) -> list[dict]:
    """Dernière cote connue par bookmaker / marché / sélection (clôture prioritaire si le match est joué)."""
    return db.query(
        "SELECT o.* FROM odds o JOIN (SELECT bookmaker, market, selection, line, MAX(fetched_at || kind) AS k "
        "FROM odds WHERE match_id=? AND kind IN ('live','open','close') GROUP BY bookmaker, market, selection, line) x "
        "ON o.bookmaker=x.bookmaker AND o.market=x.market AND o.selection=x.selection AND o.line=x.line "
        "AND (o.fetched_at || o.kind)=x.k WHERE o.match_id=?", (match_id, match_id))


def market_probs(odds_rows: list[dict]) -> dict:
    """Probabilités « justes » (sans marge) du marché + marge moyenne."""
    books: dict = defaultdict(lambda: defaultdict(dict))
    for o in odds_rows:
        if o["bookmaker"] in SYNTHETIC_BOOKS:
            continue
        key = (o["market"], o["line"])
        books[key][o["bookmaker"]][o["selection"]] = o["price"]
    out: dict = {}
    for (market, line), per_book in books.items():
        sels = ("H", "D", "A") if market == "1X2" else (("O", "U") if market == "OU" else (("Y", "N") if market == "BTTS" else None))
        if not sels:
            continue
        fair_list, margins, pinnacle = [], [], None
        for book, prices in per_book.items():
            if not all(prices.get(s) for s in sels):
                continue
            inv = {s: 1 / prices[s] for s in sels}
            total = sum(inv.values())
            fair = {s: inv[s] / total for s in sels}
            margins.append(total - 1)
            fair_list.append(fair)
            if book == "Pinnacle":
                pinnacle = fair
        if not fair_list:
            continue
        consensus = pinnacle or {s: sum(f[s] for f in fair_list) / len(fair_list) for s in sels}
        label = market if market == "1X2" or market == "BTTS" else f"OU{line}"
        out[label] = {"probs": consensus, "margin": sum(margins) / len(margins), "books": len(fair_list),
                      "reference": "Pinnacle" if pinnacle else "moyenne des bookmakers"}
    return out


def best_prices(odds_rows: list[dict]) -> dict:
    best: dict = {}
    for o in odds_rows:
        if o["bookmaker"] in SYNTHETIC_BOOKS or o["bookmaker"] in NOT_BETTABLE:
            continue
        key = f"{o['market']}|{o['line']}|{o['selection']}"
        if key not in best or o["price"] > best[key]["price"]:
            best[key] = {"price": o["price"], "bookmaker": o["bookmaker"], "market": o["market"],
                         "line": o["line"], "selection": o["selection"]}
    return best


# ---------------------------------------------------------------------------
# Prédiction complète d'un match
# ---------------------------------------------------------------------------

def _weights() -> dict:
    return {"dc": db.get_setting_float("model_weight_dc"), "elo": db.get_setting_float("model_weight_elo"),
            "market": db.get_setting_float("model_weight_market")}


def _blend(parts: list[tuple[float, dict]]) -> dict:
    parts = [(w, p) for w, p in parts if p and w > 0]
    if not parts:
        return {}
    total = sum(w for w, _ in parts)
    keys = parts[0][1].keys()
    return {k: sum(w * p[k] for w, p in parts) / total for k in keys}


def predict(match: dict, *, ref_date: str | None = None, odds_rows: list[dict] | None = None) -> dict:
    comp = match["competition_id"]
    ref = ref_date or min(match["utc_date"], datetime.now(timezone.utc).replace(microsecond=0).isoformat())
    out: dict = {"components": {}, "weights": _weights()}

    # 1) Dixon-Coles (championnats)
    dc = None
    if comp in LEAGUES:
        model = dc_model(comp, ref)
        if model:
            lam = dc_lambdas(model, match["home_id"], match["away_id"])
            if lam:
                mk = markets_from_matrix(score_matrix(lam[0], lam[1], model["rho"]))
                th, ta = model["teams"][match["home_id"]], model["teams"][match["away_id"]]
                dc = {"lambda_home": lam[0], "lambda_away": lam[1], "rho": model["rho"], "markets": mk,
                      "home_advantage": math.exp(model["home"]), "n_matches": model["n_matches"],
                      "attack_home": math.exp(th["att"]), "defence_home": math.exp(th["def"]),
                      "attack_away": math.exp(ta["att"]), "defence_away": math.exp(ta["def"]),
                      "low_data": min(th["recent_games"], ta["recent_games"]) < 8}
                out["components"]["dc"] = dc

    # 2) Elo
    at = None if ref_date is None else ref_date
    rh, src_h = team_elo(match["home_id"], at)
    ra, src_a = team_elo(match["away_id"], at)
    elo = None
    if rh is not None and ra is not None and (src_h == src_a or at is not None):
        total = dc["markets"]["xg"]["H"] + dc["markets"]["xg"]["A"] if dc else 2.7
        hfa = 65.0 if src_h == "clubelo" else ELO_HFA
        elo = elo_prediction(rh, ra, total, hfa)
        elo["source"] = "ClubElo" if src_h == "clubelo" else "Elo local"
        out["components"]["elo"] = elo
    elif rh is not None and ra is not None:
        # Sources différentes : on se rabat sur l'Elo local pour les deux
        with _lock:
            now = _cache.get("elo_now") or compute_local_elo(store=False)["ratings"]
        if match["home_id"] in now and match["away_id"] in now:
            elo = elo_prediction(now[match["home_id"]], now[match["away_id"]])
            elo["source"] = "Elo local"
            out["components"]["elo"] = elo

    # 3) Marché
    odds_rows = latest_odds(match["id"]) if odds_rows is None else odds_rows
    mkt = market_probs(odds_rows)
    if mkt:
        out["components"]["market"] = mkt

    # Mélange
    w = out["weights"]
    out["blend"] = {
        "1X2": _blend([(w["dc"], dc and dc["markets"]["1X2"]), (w["elo"], elo and elo["markets"]["1X2"]),
                       (w["market"], mkt.get("1X2", {}).get("probs"))]),
        "OU2.5": _blend([(w["dc"], dc and dc["markets"]["OU"]["2.5"]), (w["elo"], elo and elo["markets"]["OU"]["2.5"]),
                         (w["market"], mkt.get("OU2.5", {}).get("probs"))]),
        "BTTS": _blend([(w["dc"], dc and dc["markets"]["BTTS"]), (w["elo"], elo and elo["markets"]["BTTS"]),
                        (w["market"], mkt.get("BTTS", {}).get("probs"))]),
    }
    for line in ("1.5", "3.5"):
        out["blend"][f"OU{line}"] = _blend([(w["dc"], dc and dc["markets"]["OU"][line]),
                                            (w["elo"], elo and elo["markets"]["OU"][line]),
                                            (w["market"], mkt.get(f"OU{line}", {}).get("probs"))])
    base = dc or elo
    if base:
        out["expected_goals"] = {"H": base["lambda_home"], "A": base["lambda_away"]}
        out["exact"] = base["markets"]["exact"]
        out["AH"] = base["markets"]["AH"]
    return out


# ---------------------------------------------------------------------------
# Backtest (validation honnête du modèle sur le passé)
# ---------------------------------------------------------------------------

def _logloss(p: float) -> float:
    return -math.log(max(p, 1e-6))


def backtest(season: str, comps: tuple[str, ...] = LEAGUES, threshold: float | None = None, progress=None) -> dict:
    threshold = db.get_setting_float("value_threshold") if threshold is None else threshold
    pre = compute_local_elo(store=False)["pre"]
    hl = db.get_setting_float("dc_half_life_days")
    xw = db.get_setting_float("dc_use_xg")
    w = _weights()
    metrics = {k: {"logloss": 0.0, "brier": 0.0, "hits": 0, "n": 0} for k in ("dc", "elo", "market", "blend")}
    calib = defaultdict(lambda: [0, 0.0, 0])  # tranche -> [n, somme p, réalisés]
    bets = {"n": 0, "staked": 0.0, "profit": 0.0, "wins": 0}
    curve = []
    for ci, comp in enumerate(comps):
        matches = db.query("SELECT * FROM matches WHERE competition_id=? AND season=? AND status='FINISHED' "
                           "AND fthg IS NOT NULL ORDER BY utc_date", (comp, season))
        if not matches:
            continue
        current_week, model = None, None
        for k, m in enumerate(matches):
            if progress and k % 50 == 0:
                progress(f"Backtest {comp}", (ci + k / len(matches)) / len(comps))
            week = datetime.fromisoformat(m["utc_date"]).strftime("%G-%V")
            if week != current_week:
                current_week = week
                monday = datetime.fromisoformat(m["utc_date"]).replace(hour=0, minute=0, second=0)
                monday -= timedelta(days=monday.weekday())
                model = fit_dixon_coles(_matches_for_fit(comp, monday.isoformat()), monday.isoformat(), hl, xw)
            outcome = "H" if m["fthg"] > m["ftag"] else ("D" if m["fthg"] == m["ftag"] else "A")
            probs: dict = {}
            lam = dc_lambdas(model, m["home_id"], m["away_id"]) if model else None
            if lam:
                probs["dc"] = markets_from_matrix(score_matrix(lam[0], lam[1], model["rho"]))["1X2"]
            if m["id"] in pre:
                rh, ra = pre[m["id"]]
                total = (lam[0] + lam[1]) if lam else 2.7
                probs["elo"] = elo_prediction(rh, ra, total)["markets"]["1X2"]
            closing = [o for o in db.query("SELECT * FROM odds WHERE match_id=? AND kind='close' AND market='1X2'", (m["id"],))]
            mk = market_probs(closing).get("1X2", {}).get("probs")
            if mk:
                probs["market"] = mk
            if not probs:
                continue
            probs["blend"] = _blend([(w["dc"], probs.get("dc")), (w["elo"], probs.get("elo")), (w["market"], probs.get("market"))])
            for name, p in probs.items():
                if not p or name not in metrics:
                    continue
                mt = metrics[name]
                mt["n"] += 1
                mt["logloss"] += _logloss(p[outcome])
                mt["brier"] += sum((p[s] - (1.0 if s == outcome else 0.0)) ** 2 for s in ("H", "D", "A"))
                mt["hits"] += 1 if max(p, key=p.get) == outcome else 0
            pb = probs["blend"]
            for s in ("H", "D", "A"):
                bucket = min(int(pb[s] * 10), 9)
                calib[bucket][0] += 1
                calib[bucket][1] += pb[s]
                calib[bucket][2] += 1 if s == outcome else 0
            # Value bets simulés à la cote de clôture Bet365 (mise fixe de 1)
            b365 = {o["selection"]: o["price"] for o in closing if o["bookmaker"] == "Bet365"}
            for s in ("H", "D", "A"):
                price = b365.get(s)
                if price and pb[s] >= 0.15 and pb[s] * price - 1 >= threshold:
                    bets["n"] += 1
                    bets["staked"] += 1
                    win = s == outcome
                    bets["wins"] += 1 if win else 0
                    bets["profit"] += (price - 1) if win else -1
                    curve.append({"date": m["utc_date"][:10], "profit": round(bets["profit"], 2)})
    for name, mt in metrics.items():
        if mt["n"]:
            mt["logloss"] = round(mt["logloss"] / mt["n"], 4)
            mt["brier"] = round(mt["brier"] / mt["n"], 4)
            mt["accuracy"] = round(mt["hits"] / mt["n"] * 100, 1)
    calibration = [{"bucket": f"{b * 10}-{b * 10 + 10}", "predicted": round(v[1] / v[0] * 100, 1),
                    "observed": round(v[2] / v[0] * 100, 1), "n": v[0]} for b, v in sorted(calib.items()) if v[0]]
    bets["roi"] = round(bets["profit"] / bets["staked"] * 100, 2) if bets["staked"] else None
    bets["profit"] = round(bets["profit"], 2)
    result = {"season": season, "competitions": list(comps), "metrics": metrics, "calibration": calibration,
              "value_bets": bets, "curve": curve[-400:], "threshold": threshold, "weights": w,
              "computed_at": db.utcnow()}
    db.set_setting(f"backtest_{season}", json.dumps(result))
    return result
