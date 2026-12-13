"""Module A — backtest multi-saisons, validation temporelle SANS fuite du futur.

Pour chaque semaine, le modèle Dixon-Coles est réentraîné avec les seuls
matchs joués AVANT le lundi de cette semaine ; l'Elo utilisé est celui
d'avant le match. On compare : modèle pur, Dixon-Coles seul, Elo seul,
cotes de clôture (marché) et un modèle de référence naïf (fréquences
domicile / nul / extérieur de la saison précédente).
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta

from .. import db
from ..services import models
from .performance import _metrics


def run(competitions: tuple, seasons: list[str], w_dc: float = 0.4) -> dict:
    pre = models.compute_local_elo(store=False)["pre"]
    rows = []
    for season in seasons:
        for comp in competitions:
            if comp not in models.LEAGUES:
                continue
            ms = db.query("SELECT * FROM matches WHERE competition_id=? AND season=? AND status='FINISHED' AND fthg IS NOT NULL "
                          "ORDER BY utc_date", (comp, season))
            week, model = None, None
            for m in ms:
                wk = datetime.fromisoformat(m["utc_date"]).strftime("%G-%V")
                if wk != week:
                    week = wk
                    mon = datetime.fromisoformat(m["utc_date"]).replace(hour=0, minute=0, second=0)
                    mon -= timedelta(days=mon.weekday())
                    model = models.fit_dixon_coles(models._matches_for_fit(comp, mon.isoformat()), mon.isoformat(),
                                                   db.get_setting_float("dc_half_life_days"), db.get_setting_float("dc_use_xg"))
                lam = models.dc_lambdas(model, m["home_id"], m["away_id"]) if model else None
                if not lam or m["id"] not in pre:
                    continue
                dc = models.markets_from_matrix(models.score_matrix(lam[0], lam[1], model["rho"]))["1X2"]
                rh, ra = pre[m["id"]]
                elo = models.elo_prediction(rh, ra, lam[0] + lam[1])["markets"]["1X2"]
                close = db.query("SELECT * FROM odds WHERE match_id=? AND kind='close' AND market='1X2'", (m["id"],))
                mk = models.market_probs(close).get("1X2", {}).get("probs")
                o = "H" if m["fthg"] > m["ftag"] else ("D" if m["fthg"] == m["ftag"] else "A")
                rows.append({"season": season, "comp": comp, "dc": dc, "elo": elo, "mk": mk, "o": o})
    if not rows:
        return {"available": False}
    pure = lambda r: {s: w_dc * r["dc"][s] + (1 - w_dc) * r["elo"][s] for s in "HDA"}  # noqa: E731
    fair = [r for r in rows if r["mk"]]
    out = {"available": True, "generated_at": db.utcnow(), "seasons": seasons, "competitions": list(competitions),
           "method": "Réentraînement hebdomadaire, uniquement avec le passé ; cotes de clôture pour le marché",
           "weights": {"dixon_coles": w_dc, "elo": round(1 - w_dc, 2)}, "n": len(fair), "by_season": {}}
    def block(sub):
        prev_freq = {"H": 0.44, "D": 0.26, "A": 0.30}
        return {"Modèle Flair (pur)": _metrics([(pure(r), r["o"]) for r in sub]),
                "Dixon-Coles seul": _metrics([(r["dc"], r["o"]) for r in sub]),
                "Elo seul": _metrics([(r["elo"], r["o"]) for r in sub]),
                "Marché (clôture)": _metrics([(r["mk"], r["o"]) for r in sub]),
                "Référence naïve 44/26/30": _metrics([(prev_freq, r["o"]) for r in sub])}
    out["overall"] = block(fair)
    for s in seasons:
        sub = [r for r in fair if r["season"] == s]
        if sub:
            out["by_season"][s] = block(sub)
    buckets: dict = {}
    for r in fair:
        p = pure(r)
        for s in "HDA":
            b = min(int(p[s] * 10), 9)
            v = buckets.setdefault(b, [0, 0.0, 0])
            v[0] += 1
            v[1] += p[s]
            v[2] += 1 if s == r["o"] else 0
    out["calibration"] = [{"bucket": f"{b * 10}-{b * 10 + 10} %", "annonce": round(100 * v[1] / v[0], 1),
                           "observe": round(100 * v[2] / v[0], 1), "n": v[0]} for b, v in sorted(buckets.items())]
    mf, mm = out["overall"]["Modèle Flair (pur)"], out["overall"]["Marché (clôture)"]
    out["verdict"] = ("Le modèle fait mieux que le marché sur cet échantillon." if mf["logloss"] < mm["logloss"] else
                      f"Le marché reste meilleur (log-loss {mm['logloss']:.3f} contre {mf['logloss']:.3f}). C'est attendu : "
                      "les cotes de clôture intègrent énormément d'informations. Nous le disons publiquement.")
    return out
