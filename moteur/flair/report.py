"""Compte rendu d'un match (veille à 18 h, puis ajustement après les compositions) et « Aide à mes tickets ».

Tout ce qui est ici est INFORMATIF : des probabilités, jamais des certitudes.
- Value bet : une issue dont la probabilité estimée par Flair IA dépasse celle
  qu'implique la meilleure cote observée (espérance > +5 %). C'est une
  estimation, qui peut être fausse : un value bet perd souvent.
- Tickets : sélection des issues les plus probables (« sûr »), intermédiaires
  (« moyen ») et des value bets (« risqué »), avec la probabilité combinée.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

LAB = {"H": "1", "D": "N", "A": "2"}
EV_MIN = 0.05          # espérance minimale pour signaler un value bet (+5 %)
VALUE_P_MIN = 0.25     # pas de value bet sur les très gros outsiders (trop aléatoire)
VALUE_PRICE_MAX = 6.0
EDGE_MAX = 0.30        # au-delà, l'écart est suspect (cote erronée ou périmée) : on l'écarte
MARKET_GAP_MIN = 0.03  # Flair IA doit dépasser le consensus du marché d'au moins 3 points


def _issue_label(sel: str, home: str, away: str) -> str:
    return {"H": f"Victoire {home}", "D": "Match nul", "A": f"Victoire {away}",
            "O25": "Plus de 2,5 buts", "U25": "Moins de 2,5 buts",
            "BTTS_Y": "Les deux équipes marquent", "BTTS_N": "Au moins une équipe ne marque pas"}.get(sel, sel)


def value_bets(probs: dict | None, over25: float | None, btts: float | None, best: dict, home: str, away: str,
               market: dict | None = None) -> list[dict]:
    """Issues où la probabilité estimée bat la meilleure cote (espérance > EV_MIN)."""
    cands = {}
    if probs:
        cands.update({s: probs[s] for s in "HDA"})
    if over25 is not None:
        cands.update({"O25": over25, "U25": 1 - over25})
    if btts is not None:
        cands.update({"BTTS_Y": btts, "BTTS_N": 1 - btts})
    # Probabilités « marché » des buts et de « les deux marquent », déduites des cotes Plus/Moins et Oui/Non
    market = dict(market or {})
    for a, b in (("O25", "U25"), ("BTTS_Y", "BTTS_N")):
        if best.get(a) and best.get(b):
            ia, ib = 1 / best[a]["price"], 1 / best[b]["price"]
            market[a], market[b] = ia / (ia + ib), ib / (ia + ib)
    out = []
    for sel, p in cands.items():
        b = best.get(sel)
        if not b or not p:
            continue
        ev = p * b["price"] - 1
        if market and sel in market and p - market[sel] < MARKET_GAP_MIN:
            continue
        if EV_MIN <= ev <= EDGE_MAX and p >= VALUE_P_MIN and b["price"] <= VALUE_PRICE_MAX:
            out.append({"selection": sel, "label": _issue_label(sel, home, away), "prob": round(p, 3),
                        "best_price": b["price"], "bookmaker": b["book"], "fair_price": round(1 / p, 2),
                        "edge_pct": round(100 * ev, 1)})
    return sorted(out, key=lambda x: -x["edge_pct"])


def build(m: dict, final: dict | None, pred: dict, form_h: list, form_a: list, absences: list, h2h: dict,
          ts: dict, mk: dict, confidence: str, risk: dict, ai_res: dict, lineups: list) -> dict:
    """Compte rendu structuré, identique pour tous les lecteurs (et figé avec le palier)."""
    def pts(form):
        return sum(3 if x["result"] == "V" else 1 if x["result"] == "N" else 0 for x in form[:5])

    best = mk.get("best") or {}
    cur = (mk.get("current") or {}).get("probs")
    fav = max(final, key=final.get) if final else None
    summaries = {k: v.get("summary") for k, v in (ai_res.get("per_ai") or {}).items() if v.get("summary")}
    return {
        "forme": {
            "home": {"serie": "".join(x["result"] for x in form_h[:5]), "points_sur_15": pts(form_h),
                     "matchs": [f"{x['result']} {x['gf']}-{x['ga']} vs {x['opponent']}" for x in form_h[:5]]},
            "away": {"serie": "".join(x["result"] for x in form_a[:5]), "points_sur_15": pts(form_a),
                     "matchs": [f"{x['result']} {x['gf']}-{x['ga']} vs {x['opponent']}" for x in form_a[:5]]},
        },
        "absents": {side: [{"joueur": a["player_name"], "motif": a["kind"]} for a in absences if a["team_side"] == side][:12]
                    for side in ("home", "away")},
        "compositions_officielles": any(lu.get("kind") == "officielle" for lu in lineups),
        "confrontations": {k: h2h.get("summary", {}).get(k) for k in ("n", "home_wins", "draws", "away_wins", "goals_avg")},
        "xg": {"attendus_modele": pred.get("expected_goals"),
               "saison": {"home": {"pour": (ts.get("home") or {}).get("xg_for"), "contre": (ts.get("home") or {}).get("xg_against")},
                          "away": {"pour": (ts.get("away") or {}).get("xg_for"), "contre": (ts.get("away") or {}).get("xg_against")}}},
        "cotes": {"meilleures": best, "marche_sans_marge": cur, "reference": (mk.get("current") or {}).get("reference")},
        "probabilites": {"final": final, "plus_de_2_5": pred.get("over25"), "les_deux_marquent": pred.get("btts"),
                         "score_probable": pred.get("likely_score")},
        "favori": {"issue": fav, "label": _issue_label(fav, m["home"], m["away"]) if fav else None,
                   "prob": round(final[fav], 3) if fav else None},
        "confiance": confidence,
        "risque_surprise": {"score": risk.get("score"), "niveau": risk.get("level")},
        "value_bets": value_bets(final, pred.get("over25"), pred.get("btts"), best, m["home"], m["away"], cur),
        "avis_ia": summaries,
    }


# ---------------------------------------------------------------- Aide à mes tickets
def _pick(c: dict, sel: str, p: float, why: str) -> dict:
    b = (c.get("best_odds") or {}).get(sel)
    return {"best_price": b["price"] if b else None, "bookmaker": b["book"] if b else None,"match_id": c["id"], "match": f"{c['home']} - {c['away']}", "competition": c["competition"],
            "utc_date": c["utc_date"], "selection": sel,
            "label": {"H": f"{c['home']} gagne", "D": "Match nul", "A": f"{c['away']} gagne",
                      "HD": f"{c['home']} ou nul (1N)", "DA": f"Nul ou {c['away']} (N2)"}.get(sel, sel),
            "prob": round(p, 3), "fair_odds": round(1 / p, 2), "confidence": c.get("confidence"),
            "risk": (c.get("risk") or {}).get("score"), "why": why}


def _combo(picks: list[dict]) -> dict | None:
    if len(picks) < 2:
        return None
    p = 1.0
    for x in picks:
        p *= x["prob"]
    return {"picks": [x["match_id"] for x in picks], "prob": round(p, 3), "fair_odds": round(1 / p, 2) if p else None,
            "phrase": f"Ce combiné passe environ {round(p * 100)} fois sur 100."}


def tickets(cards: list[dict], now: datetime | None = None, hours: int = 48) -> dict:
    """Classe les matchs des prochaines heures en trois niveaux : sûr / moyen / risqué."""
    now = now or datetime.now(timezone.utc)
    horizon = now + timedelta(hours=hours)
    sure, mid, risky = [], [], []
    for c in cards:
        p = c.get("probs")
        if not p or c.get("status") == "terminé":
            continue
        ko = datetime.fromisoformat(c["utc_date"])
        if not (now < ko <= horizon):
            continue
        fav = max(p, key=p.get)
        risk = (c.get("risk") or {}).get("score") or 0
        conf = c.get("confidence")
        if fav != "D" and p[fav] >= 0.62 and risk < 30 and conf != "faible":
            sure.append(_pick(c, fav, p[fav], f"favori net ({round(p[fav] * 100)} %), risque de surprise faible"))
        elif fav != "D" and p[fav] >= 0.47:
            dc = "HD" if fav == "H" else "DA"
            pdc = p[fav] + p["D"]
            if pdc >= 0.75:
                mid.append(_pick(c, dc, pdc, f"double chance : {round(p[fav] * 100)} % victoire + {round(p['D'] * 100)} % nul"))
            else:
                mid.append(_pick(c, fav, p[fav], "favori, mais pas écrasant"))
        for vb in c.get("value_bets") or []:
            if vb["selection"] in LAB and vb["prob"] < 0.5:
                x = _pick(c, vb["selection"], vb["prob"], f"value bet : cote {vb['best_price']} chez {vb['bookmaker']} "
                                                          f"pour une cote juste de {vb['fair_price']} (+{vb['edge_pct']} %)")
                risky.append(x)
    sure.sort(key=lambda x: -x["prob"])
    mid.sort(key=lambda x: -x["prob"])
    risky.sort(key=lambda x: -x["prob"])
    return {
        "generated_at": now.replace(microsecond=0).isoformat(), "horizon_hours": hours,
        "levels": {
            "sur": {"titre": "Le plus sûr", "note": "Les favoris les plus nets. Rien n'est jamais sûr à 100 % : un favori à 70 % perd ou fait nul 3 fois sur 10.",
                    "picks": sure[:8], "combo": _combo(sure[:3])},
            "moyen": {"titre": "Moyen", "note": "Favoris moins nets ou double chance.", "picks": mid[:8], "combo": _combo(mid[:3])},
            "risque": {"titre": "Risqué", "note": "Value bets : la cote semble trop généreuse selon Flair IA, mais l'issue reste moins probable qu'improbable. À petite mise ou pas du tout.",
                       "picks": risky[:8], "combo": None},
        },
        "warning": "Information uniquement, aucun résultat garanti. Ne mise jamais plus que ce que tu peux perdre. 18+. "
                   "Joueurs Info Service : 09 74 75 13 13.",
    }
