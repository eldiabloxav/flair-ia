"""Page « Performance de Flair IA » — échecs inclus.

Calculée UNIQUEMENT à partir des prédictions figées (fichiers immuables)
comparées aux résultats réels. Mesures : Brier, log-loss, taux de bons
favoris, calibration, comparaison modèle / IA / marché, classement public
des IA, test A/B de l'intuition, utilité du score de risque (AUC, fausses
alertes), post-mortem des erreurs à plus de 70 %, poids du méta-modèle.
"""
from __future__ import annotations

import math
from pathlib import Path

from .. import db
from . import journal

MIN_SAMPLE_META = 300   # matchs avant de pondérer les IA par leur performance
MIN_SAMPLE_AB = 200     # matchs avant de donner un poids à l'intuition


def _metrics(rows: list[tuple[dict, str]]) -> dict | None:
    rows = [(p, o) for p, o in rows if p]
    if not rows:
        return None
    ll = br = hit = 0.0
    for p, o in rows:
        ll += -math.log(max(p[o], 1e-6))
        br += sum((p[s] - (1.0 if s == o else 0.0)) ** 2 for s in "HDA")
        hit += 1 if max(p, key=p.get) == o else 0
    n = len(rows)
    return {"n": n, "logloss": round(ll / n, 4), "brier": round(br / n, 4), "accuracy": round(100 * hit / n, 1)}


def _auc(scores: list[float], labels: list[int]) -> float | None:
    pos = [s for s, y in zip(scores, labels) if y]
    neg = [s for s, y in zip(scores, labels) if not y]
    if not pos or not neg:
        return None
    wins = sum(1.0 if p > q else (0.5 if p == q else 0.0) for p in pos for q in neg)
    return round(wins / (len(pos) * len(neg)), 3)


def compute(out_dir: Path) -> dict:
    pdir = out_dir / "predictions"
    records = []
    if pdir.exists():
        for d in pdir.iterdir():
            if not d.is_dir() or not d.name.isdigit():
                continue
            m = db.query_one("SELECT m.*, th.name AS home, ta.name AS away FROM matches m JOIN teams th ON th.id=m.home_id "
                             "JOIN teams ta ON ta.id=m.away_id WHERE m.id=?", (int(d.name),))
            if not m or m["status"] != "FINISHED" or m["fthg"] is None:
                continue
            off = journal.official(journal.load_all(out_dir, m["id"]), m["utc_date"])
            if not off or not off.get("final_probs"):
                continue
            o = "H" if m["fthg"] > m["ftag"] else ("D" if m["fthg"] == m["ftag"] else "A")
            records.append({"m": m, "p": off, "o": o})
    records.sort(key=lambda r: r["m"]["utc_date"])

    out: dict = {"n_matches": len(records), "generated_at": db.utcnow(),
                 "rule": "Seule compte la dernière version publiée avant le coup d'envoi (fichier figé et vérifié)."}
    if not records:
        out["message"] = ("Aucun match terminé avec une prédiction figée pour l'instant. Les chiffres apparaîtront "
                          "dès les premiers résultats. En attendant, voir le backtest (simulation sur le passé).")
        return out

    flair = [(r["p"]["final_probs"], r["o"]) for r in records]
    model = [(r["p"].get("model_probs"), r["o"]) for r in records]
    mkt = [(r["p"].get("market_probs"), r["o"]) for r in records]
    out["metrics"] = {"Flair IA (final)": _metrics(flair), "Modèle statistique": _metrics(model),
                      "Marché (cotes sans marge)": _metrics(mkt)}
    # Comparaison sur les seuls matchs où le marché est connu (comparaison équitable)
    both = [r for r in records if r["p"].get("market_probs")]
    out["fair_comparison"] = {"n": len(both),
                              "Flair IA": _metrics([(r["p"]["final_probs"], r["o"]) for r in both]),
                              "Marché": _metrics([(r["p"]["market_probs"], r["o"]) for r in both])}
    # Classement public des IA (même matchs, mêmes données)
    ais: dict = {}
    for r in records:
        for name, p in (r["p"].get("ai_probs") or {}).items():
            ais.setdefault(name, []).append((p, r["o"]))
    board = [{"name": k, **_metrics(v)} for k, v in ais.items()]
    board += [{"name": "Modèle statistique", **(out["metrics"]["Modèle statistique"] or {"n": 0})},
              {"name": "Marché", **(out["metrics"]["Marché (cotes sans marge)"] or {"n": 0})}]
    out["leaderboard"] = sorted([b for b in board if b.get("n")], key=lambda b: b["logloss"])
    # Historique de réussite par IA (et par source) : taux de favori trouvé + 10 derniers résultats
    hist: dict = {}
    def add(name, p, r):
        if not p:
            return
        h = hist.setdefault(name, {"name": name, "rows": []})
        h["rows"].append((p, r))
    for r in records:
        add("Flair IA (final)", r["p"].get("final_probs"), r)
        add("Modèle statistique", r["p"].get("model_probs"), r)
        add("Marché", r["p"].get("market_probs"), r)
        for name, p in (r["p"].get("ai_probs") or {}).items():
            add(name, p, r)
    ai_history = []
    for h in hist.values():
        met = _metrics([(p, r["o"]) for p, r in h["rows"]]) or {}
        last = [{"match_id": r["m"]["id"], "match": f"{r['m']['home']} - {r['m']['away']}",
                 "ok": max(p, key=p.get) == r["o"]} for p, r in h["rows"][-10:]][::-1]
        ai_history.append({"name": h["name"], **met, "last": last,
                           "is_ai": h["name"] not in ("Flair IA (final)", "Modèle statistique", "Marché")})
    out["ai_history"] = sorted(ai_history, key=lambda x: (-x.get("accuracy", 0), x.get("logloss", 9)))
    n_ai = min((len(v) for v in ais.values()), default=0)
    out["meta_model"] = {"weights": "égaux" if n_ai < MIN_SAMPLE_META else "à recalculer",
                         "note": f"Pondération par la performance récente seulement après {MIN_SAMPLE_META} matchs "
                                 f"par IA (actuellement {n_ai})."}
    # Test A/B de l'intuition : calcul seul vs calcul + intuition (petit décalage)
    def with_intuition(r):
        p = r["p"].get("model_probs")
        it = (r["p"].get("intuition") or {}).get("score")
        if not p or not it:
            return p
        shift = 0.0005 * (it["home"] - it["away"])  # ±10 points max
        q = {"H": max(p["H"] + shift, 0.01), "D": p["D"], "A": max(p["A"] - shift, 0.01)}
        t = sum(q.values())
        return {k: v / t for k, v in q.items()}
    ab = [r for r in records if (r["p"].get("intuition") or {}).get("score")]
    out["intuition_ab"] = {"n": len(ab), "calcul_seul": _metrics([(r["p"]["model_probs"], r["o"]) for r in ab]),
                           "calcul_plus_intuition": _metrics([(with_intuition(r), r["o"]) for r in ab]),
                           "decision": f"poids 0 tant que n < {MIN_SAMPLE_AB} ou sans gain mesuré"}
    # Calibration
    buckets: dict = {}
    for p, o in flair:
        for s in "HDA":
            b = min(int(p[s] * 10), 9)
            v = buckets.setdefault(b, [0, 0.0, 0])
            v[0] += 1
            v[1] += p[s]
            v[2] += 1 if s == o else 0
    out["calibration"] = [{"bucket": f"{b * 10}-{b * 10 + 10} %", "annonce": round(100 * v[1] / v[0], 1),
                           "observe": round(100 * v[2] / v[0], 1), "n": v[0]} for b, v in sorted(buckets.items())]
    # Score de risque : est-il utile ?
    scores, labels, alerts, false_alerts = [], [], 0, 0
    for r in records:
        p = r["p"]["final_probs"]
        fav = max(p, key=p.get)
        miss = int(fav != r["o"])
        sc = (r["p"].get("surprise_risk") or {}).get("score")
        if sc is None:
            continue
        scores.append(sc)
        labels.append(miss)
        if sc > 60:
            alerts += 1
            false_alerts += 0 if miss else 1
    out["risk_score"] = {"auc": _auc(scores, labels), "alerts": alerts, "false_alerts": false_alerts,
                         "note": "AUC = 0,5 : le score ne sert à rien ; plus proche de 1 : il repère bien les surprises."}
    # Post-mortem des erreurs à plus de 70 %
    pm = []
    for r in records:
        p = r["p"]["final_probs"]
        fav = max(p, key=p.get)
        if p[fav] > 0.70 and fav != r["o"]:
            rk = r["p"].get("surprise_risk") or {}
            cause = ("malchance normale probable : rien d'anormal n'était visible" if rk.get("score", 0) < 30
                     else "contexte signalé avant le match : " + "; ".join(i["text"] for i in rk.get("items", [])[:2]))
            pm.append({"match_id": r["m"]["id"], "match": f"{r['m']['home']} - {r['m']['away']}", "date": r["m"]["utc_date"],
                       "score": f"{r['m']['fthg']}-{r['m']['ftag']}", "favourite_prob": round(p[fav], 3),
                       "risk_score": rk.get("score"), "cause": cause,
                       "lesson": "Un favori à " + f"{p[fav]:.0%}" + f" perd ou fait nul environ {round((1 - p[fav]) * 100)} fois sur 100."})
    out["post_mortems"] = pm[-30:]
    out["recent"] = [{"match_id": r["m"]["id"], "match": f"{r['m']['home']} - {r['m']['away']}", "date": r["m"]["utc_date"],
                      "score": f"{r['m']['fthg']}-{r['m']['ftag']}", "probs": r["p"]["final_probs"], "outcome": r["o"],
                      "ok": max(r["p"]["final_probs"], key=r["p"]["final_probs"].get) == r["o"],
                      "palier": r["p"]["palier"]} for r in records[-40:]][::-1]
    return out
