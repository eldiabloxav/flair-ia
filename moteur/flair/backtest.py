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


def retro(competitions: tuple, seasons: list[str], w_dc: float = 0.4, max_days: int = 400) -> dict:
    """Rétro-analyse : on rejoue les journées passées comme si l'app avait proposé ses tickets la veille.

    Modèle réentraîné chaque semaine avec les seuls matchs déjà joués (aucune fuite du futur), puis les
    mêmes règles que l'app : « 10 tickets du jour » et « Sélection du jour » (≥ 80 %). Sans les IA ni les
    cotes (absentes du passé), donc c'est le modèle statistique seul qui est jugé."""
    from . import report
    pre = models.compute_local_elo(store=False)["pre"]
    names = {t["id"]: t["name"] for t in db.query("SELECT id, name FROM teams")}
    played: dict[int, dict] = {}
    by_day: dict[str, list[dict]] = {}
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
                mx = models.markets_from_matrix(models.score_matrix(lam[0], lam[1], model["rho"]))
                rh, ra = pre[m["id"]]
                elo = models.elo_prediction(rh, ra, lam[0] + lam[1])["markets"]["1X2"]
                p = {s: w_dc * mx["1X2"][s] + (1 - w_dc) * elo[s] for s in "HDA"}
                goals = {f"O{ln}": mx["OU"][ln]["O"] for ln in ("0.5", "1.5", "2.5", "3.5", "4.5")}
                goals.update({"H_scores": 1 - mx["clean_sheet"]["A"], "A_scores": 1 - mx["clean_sheet"]["H"]})
                home, away = names.get(m["home_id"], "?"), names.get(m["away_id"], "?")
                card = {"id": m["id"], "home": home, "away": away, "competition": comp, "utc_date": m["utc_date"],
                        "status": "programmé", "risk": {"score": 0}, "data_quality": 1.0,
                        "markets": report.markets(p, {"goals": goals, "btts": mx["BTTS"]["Y"]}, home, away),
                        "ai_markets": {}, "value_bets": []}
                by_day.setdefault(report._paris_day(m["utc_date"]), []).append(card)
                played[m["id"]] = m
    days = sorted(by_day)[-max_days:]
    form: dict[str, dict] = {}
    sel = {"n": 0, "ok": 0, "announced": 0.0, "days": 0, "days_all_ok": 0}
    fam: dict[str, dict] = {}
    for day in days:
        cards = by_day[day]
        before = datetime.fromisoformat(min(c["utc_date"] for c in cards)) - timedelta(hours=1)
        for t in report.ten_tickets(cards, day, before)["tickets"]:
            res = [report.outcome(x["selection"], played[x["match_id"]]["fthg"], played[x["match_id"]]["ftag"]) for x in t["legs"]]
            won = all(res)
            f = form.setdefault(t["nom"], {"n": 0, "ok": 0, "announced": 0.0, "gain": 0.0})
            f["n"] += 1; f["ok"] += int(won); f["announced"] += t["prob"]
            f["gain"] += ((1 / t["prob"]) * (1 - report.MARGIN) - 1) if won else -1
        s = report.selection(cards, day, before)
        if s["picks"]:
            res = []
            for x in s["picks"]:
                r = report.outcome(x["selection"], played[x["match_id"]]["fthg"], played[x["match_id"]]["ftag"])
                res.append(r)
                sel["n"] += 1; sel["ok"] += int(r); sel["announced"] += x["prob"]
                a = fam.setdefault(report.family(x["selection"]), {"n": 0, "ok": 0, "announced": 0.0})
                a["n"] += 1; a["ok"] += int(r); a["announced"] += x["prob"]
            sel["days"] += 1; sel["days_all_ok"] += int(all(res))
    def fin(a):
        return {"n": a["n"], "ok": a["ok"], "rate": round(100 * a["ok"] / a["n"], 1) if a["n"] else None,
                "announced": round(100 * a["announced"] / a["n"], 1) if a["n"] else None}
    formules = [dict(fin(v), nom=k, gain_pour_1_euro=round(v["gain"] / v["n"], 3)) for k, v in form.items() if v["n"]]
    formules.sort(key=lambda x: (-x["gain_pour_1_euro"], -(x["rate"] or 0)))
    return {"available": bool(days), "generated_at": db.utcnow(), "days": len(days), "matches": len(played),
            "period": [days[0], days[-1]] if days else None, "competitions": [c for c in competitions if c in models.LEAGUES],
            "formules": formules, "selection": dict(fin(sel), days=sel["days"], days_all_ok=sel["days_all_ok"]),
            "par_type": {k: fin(v) for k, v in fam.items()}, "margin_pct": round(report.MARGIN * 100),
            "method": "Journées passées rejouées avec le modèle réentraîné chaque semaine, uniquement avec le passé. "
                      "Sans IA ni cotes (absentes de l'historique) : c'est le modèle statistique seul qui est jugé."}
