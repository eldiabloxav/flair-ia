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


def weather_effect(w: dict | None) -> tuple[int, str]:
    """(niveau 0-3, phrase) : ce que la météo peut changer au match."""
    if not w:
        return 0, "Météo pas encore disponible (prévision jusqu'à 15 jours avant)."
    code, rain, wind, temp = int(w.get("code") or 0), w.get("precip_mm") or 0, w.get("wind_kmh") or 0, w.get("temp_c")
    if code >= 95:
        return 3, "Orage : match perturbé ou interrompu possible, beaucoup de hasard."
    if 71 <= code <= 77 or code in (85, 86) or code in (66, 67):
        return 3, "Neige ou verglas : terrain lourd, jeu haché, plus de surprises."
    if rain >= 5 or code in (65, 82):
        return 2, "Forte pluie : terrain lourd, ballon glissant, erreurs défensives et moins de jeu construit."
    if wind >= 40:
        return 2, "Vent fort : jeu long et centres difficiles, plus de hasard."
    if rain >= 1 or code in (61, 63, 80, 81):
        return 1, "Pluie : ballon plus rapide, quelques erreurs possibles."
    if wind >= 25:
        return 1, "Vent notable : peut gêner les longs ballons et les coups de pied arrêtés."
    if temp is not None and temp <= 0:
        return 1, "Froid glacial : terrain dur, rythme parfois plus bas."
    if temp is not None and temp >= 30:
        return 1, "Forte chaleur : rythme plus lent, fatigue en fin de match."
    return 0, "Conditions normales : pas d'effet attendu sur le match."


def meteo(w: dict | None) -> dict:
    lvl, txt = weather_effect(w)
    if not w:
        return {"disponible": False, "effet": txt, "niveau": 0}
    return {"disponible": True, "ciel": w.get("label"), "temp_c": w.get("temp_c"), "pluie_mm": w.get("precip_mm"),
            "vent_kmh": w.get("wind_kmh"), "niveau": lvl, "effet": txt}


def build(m: dict, final: dict | None, pred: dict, form_h: list, form_a: list, absences: list, h2h: dict,
          ts: dict, mk: dict, confidence: str, risk: dict, ai_res: dict, lineups: list, weather: dict | None = None) -> dict:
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
        "meteo": meteo(weather),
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


# ---------------------------------------------------------------- Tous les marchés + « Sélection du jour » (≥ 80 %)
SEL_MIN = 0.80          # probabilité estimée minimale d'un pari de la sélection
SEL_MAX = 0.94          # au-delà, la cote est trop faible pour être utile (ex. « plus de 0,5 but » à 97 %)
SEL_COUNT = 6
AI_MIN = 0.72           # si les IA donnent moins que ça au même pari, on l'écarte (désaccord)


def markets(final: dict | None, pred: dict, home: str, away: str) -> dict:
    """Toutes les formes de paris chiffrées : 1N2, double chance, buts, les deux marquent, chaque équipe marque."""
    out = {}
    if final:
        out.update({"1": (final["H"], f"Victoire {home}"), "N": (final["D"], "Match nul"), "2": (final["A"], f"Victoire {away}"),
                    "1N": (final["H"] + final["D"], f"{home} ou nul"), "N2": (final["D"] + final["A"], f"Nul ou {away}"),
                    "12": (final["H"] + final["A"], "Pas de match nul")})
    g = pred.get("goals") or {}
    for ln in ("0.5", "1.5", "2.5", "3.5"):
        if f"O{ln}" in g:
            out[f"+{ln}"] = (g[f"O{ln}"], f"Plus de {ln.replace('.', ',')} buts")
    for ln in ("1.5", "2.5", "3.5", "4.5"):
        if f"O{ln}" in g:
            out[f"-{ln}"] = (1 - g[f"O{ln}"], f"Moins de {ln.replace('.', ',')} buts")
    if pred.get("btts") is not None:
        out["BTTS_O"] = (pred["btts"], "Les deux équipes marquent")
        out["BTTS_N"] = (1 - pred["btts"], "Au moins une équipe ne marque pas")
    if "H_scores" in g:
        out["DOM_MARQUE"] = (g["H_scores"], f"{home} marque")
        out["EXT_MARQUE"] = (g["A_scores"], f"{away} marque")
    return {k: {"p": round(p, 4), "label": lab} for k, (p, lab) in out.items()}


def ai_markets(per_ai: dict) -> dict:
    """Avis chiffré de chaque IA sur les mêmes marchés (quand elle l'a donné)."""
    res = {}
    for name, a in (per_ai or {}).items():
        p, g = a.get("probs") or {}, a.get("goals") or {}
        m = {}
        if p:
            m.update({"1": p["H"], "N": p["D"], "2": p["A"], "1N": p["H"] + p["D"], "N2": p["D"] + p["A"], "12": p["H"] + p["A"]})
        if "O1.5" in g:
            m["+1.5"] = g["O1.5"]
            m["-1.5"] = 1 - g["O1.5"]
        if "U3.5" in g:
            m["-3.5"] = g["U3.5"]
            m["+3.5"] = 1 - g["U3.5"]
        if "BTTS" in g:
            m["BTTS_O"] = g["BTTS"]
            m["BTTS_N"] = 1 - g["BTTS"]
        res[name] = {k: round(v, 3) for k, v in m.items()}
    return res


def outcome(key: str, fh: int, fa: int) -> bool | None:
    """Le pari est-il gagnant au score final ?"""
    t = fh + fa
    table = {"1": fh > fa, "N": fh == fa, "2": fa > fh, "1N": fh >= fa, "N2": fa >= fh, "12": fh != fa,
             "H": fh > fa, "D": fh == fa, "A": fa > fh, "HD": fh >= fa, "DA": fa >= fh,
             "O25": t > 2.5, "U25": t < 2.5, "BTTS_Y": fh > 0 and fa > 0,
             "BTTS_O": fh > 0 and fa > 0, "BTTS_N": fh == 0 or fa == 0, "DOM_MARQUE": fh > 0, "EXT_MARQUE": fa > 0}
    if key in table:
        return table[key]
    if key[:1] in "+-":
        ln = float(key[1:])
        return t > ln if key[0] == "+" else t < ln
    return None


def _paris_day(iso: str) -> str:
    from zoneinfo import ZoneInfo
    return datetime.fromisoformat(iso).astimezone(ZoneInfo("Europe/Paris")).date().isoformat()


def selection(cards: list[dict], day: str, now: datetime | None = None) -> dict:
    """5 à 6 paris à au moins 80 % estimés pour la journée `day` (heure de Paris), avec l'avis de chaque IA."""
    now = now or datetime.now(timezone.utc)
    cands = []
    for c in cards:
        if c.get("status") == "terminé" or _paris_day(c["utc_date"]) != day or datetime.fromisoformat(c["utc_date"]) <= now:
            continue
        if (c.get("risk") or {}).get("score", 0) >= 50 or (c.get("data_quality") or 0) < 0.5:
            continue
        best = None
        for key, mk in (c.get("markets") or {}).items():
            p = mk["p"]
            if not SEL_MIN <= p <= SEL_MAX:
                continue
            ai = {n: v[key] for n, v in (c.get("ai_markets") or {}).items() if key in v}
            if ai and min(ai.values()) < AI_MIN:
                continue          # une IA n'y croit pas : on écarte
            score = min([p] + list(ai.values()))
            # on préfère le pari le moins « évident » (meilleure cote) parmi ceux qui passent le seuil
            if best is None or p < best["prob"]:
                best = {"match_id": c["id"], "match": f"{c['home']} - {c['away']}", "competition": c["competition"],
                        "utc_date": c["utc_date"], "selection": key, "label": mk["label"], "prob": p, "fair_odds": round(1 / p, 2),
                        "ai": ai, "ai_count": len(ai), "score": score, "confidence": c.get("confidence"),
                        "risk": (c.get("risk") or {}).get("score")}
        if best:
            cands.append(best)
    cands.sort(key=lambda x: (x["ai_count"] == 0, -x["score"]))   # d'abord les paris validés par les IA
    picks = cands[:SEL_COUNT]
    p_all = 1.0
    for x in picks:
        p_all *= x["prob"]
    return {"day": day, "picks": picks, "threshold": SEL_MIN, "available": len(cands),
            "combo": {"prob": round(p_all, 3), "fair_odds": round(1 / p_all, 2) if picks else None} if picks else None,
            "note": (f"Chaque pari est estimé à au moins {round(SEL_MIN * 100)} % de chances. Joués ensemble, ils passent "
                     f"environ {round(p_all * 100)} fois sur 100." if picks else
                     "Aucun pari n'atteint 80 % estimés avec l'accord des IA pour cette journée : mieux vaut s'abstenir.")}


def evaluate_selections(root, matches_by_id: dict) -> dict:
    """Taux de réussite RÉEL des sélections figées (comparé aux 80 % annoncés)."""
    import json as _json
    days, n, ok, annonce = [], 0, 0, 0.0
    for f in sorted((root / "selections").glob("*.json")) if (root / "selections").exists() else []:
        try:
            sel = _json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        rows = []
        for p in sel.get("picks", []):
            m = matches_by_id.get(p["match_id"])
            if not m or m.get("fthg") is None or m.get("status") != "FINISHED":
                continue
            r = outcome(p["selection"], m["fthg"], m["ftag"])
            if r is None:
                continue
            rows.append(r)
            n += 1
            ok += int(r)
            annonce += p["prob"]
        if rows:
            days.append({"day": sel["day"], "n": len(rows), "ok": sum(rows), "all_ok": all(rows)})
    return {"n": n, "ok": ok, "rate": round(100 * ok / n, 1) if n else None,
            "announced": round(100 * annonce / n, 1) if n else None, "days": days[-30:][::-1]}


# ---------------------------------------------------------------- Bilan : chaque pari proposé est vérifié le lendemain
MARGIN = 0.07           # marge moyenne d'un opérateur, pour estimer un gain réaliste
SOURCES = {"dix": "10 tickets du jour", "selection": "Sélection du jour", "sur": "Ticket « sûr »", "moyen": "Ticket « moyen »",
           "risque": "Ticket « risqué »", "value": "Value bets"}


def family(key: str) -> str:
    if key in ("1", "N", "2", "H", "D", "A"):
        return "Résultat (1N2)"
    if key in ("1N", "N2", "12", "HD", "DA"):
        return "Double chance"
    if key in ("O25", "U25") or key[:1] in "+-":
        return "Nombre de buts"
    if key.startswith("BTTS"):
        return "Les deux équipes marquent"
    if key in ("DOM_MARQUE", "EXT_MARQUE"):
        return "Une équipe marque"
    return "Autre"


def proposals_from(cards: list[dict], tickets_out: dict, selections: list[dict], dix: list[dict] | None = None) -> tuple[list[dict], list[dict]]:
    """Tous les paris proposés par l'app à cet instant (paris simples + combinés)."""
    items, combos = [], []
    def it(src, p):
        return {"source": src, "match_id": p["match_id"], "match": p["match"], "competition": p.get("competition"),
                "utc_date": p["utc_date"], "selection": p["selection"], "label": p["label"], "prob": p["prob"],
                "price": p.get("best_price")}
    for sel in selections:
        items += [it("selection", p) for p in sel.get("picks", [])]
        if len(sel.get("picks", [])) >= 2:
            combos.append({"source": "selection", "legs": [[p["match_id"], p["selection"]] for p in sel["picks"]],
                           "prob": (sel.get("combo") or {}).get("prob")})
    for lvl, block in (tickets_out.get("levels") or {}).items():
        items += [it(lvl, p) for p in block.get("picks", [])]
        if block.get("combo"):
            legs = [[p["match_id"], p["selection"]] for p in block["picks"][:3]]
            combos.append({"source": lvl, "legs": legs, "prob": block["combo"]["prob"]})
    for d in dix or []:
        for t in d.get("tickets", []):
            combos.append({"source": "dix", "nom": t["nom"], "legs": [[x["match_id"], x["selection"]] for x in t["legs"]],
                           "prob": t["prob"], "labels": [f"{x['label']} ({x['match']})" for x in t["legs"]],
                           "dates": [x["utc_date"] for x in t["legs"]]})
    for c in cards:
        for v in c.get("value_bets") or []:
            items.append(it("value", dict(v, match_id=c["id"], match=f"{c['home']} - {c['away']}",
                                           competition=c["competition"], utc_date=c["utc_date"])))
    return items, combos


def record_proposals(root, items: list[dict], combos: list[dict], now: datetime) -> int:
    """Ajoute au journal du jour (heure de Paris) chaque proposition vue AVANT le coup d'envoi.
    Une proposition déjà notée n'est jamais modifiée : on garde la première version."""
    import json as _json
    added = 0
    folder = root / "propositions"
    folder.mkdir(parents=True, exist_ok=True)
    by_day: dict[str, tuple[list, list]] = {}
    for x in items:
        if datetime.fromisoformat(x["utc_date"]) > now:
            by_day.setdefault(_paris_day(x["utc_date"]), ([], []))[0].append(x)
    for c in combos:
        dates = c.get("dates") or [x["utc_date"] for x in items if [x["match_id"], x["selection"]] in c["legs"]]
        if dates and min(datetime.fromisoformat(d) for d in dates) > now:
            by_day.setdefault(_paris_day(min(dates)), ([], []))[1].append(c)
    for day, (its, cbs) in by_day.items():
        f = folder / f"{day}.json"
        cur = _json.loads(f.read_text(encoding="utf-8")) if f.exists() else {"day": day, "items": [], "combos": []}
        seen = {(x["source"], x["match_id"], x["selection"]) for x in cur["items"]}
        for x in its:
            k = (x["source"], x["match_id"], x["selection"])
            if k not in seen:
                seen.add(k); cur["items"].append(dict(x, noted_at=now.replace(microsecond=0).isoformat())); added += 1
        cseen = {(c["source"], c.get("nom"), _json.dumps(sorted(c["legs"]))) for c in cur["combos"]}
        names = {(c["source"], c.get("nom")) for c in cur["combos"] if c.get("nom")}
        for c in cbs:
            k = (c["source"], c.get("nom"), _json.dumps(sorted(c["legs"])))
            if c.get("nom") and (c["source"], c["nom"]) in names:
                continue                     # le ticket n°X du jour est figé à sa première version
            if k not in cseen:
                cseen.add(k); cur["combos"].append(dict(c, noted_at=now.replace(microsecond=0).isoformat()))
        f.write_text(_json.dumps(cur, ensure_ascii=False, indent=1), encoding="utf-8")
    return added


def bilan(root, matches_by_id: dict, days_kept: int = 60) -> dict:
    """Réussite réelle de tout ce qui a été proposé : par rubrique, par type de pari, jour par jour."""
    import json as _json
    folder = root / "propositions"
    files = sorted(folder.glob("*.json")) if folder.exists() else []
    def agg():
        return {"n": 0, "ok": 0, "announced": 0.0}
    tot, by_src, by_fam, days = agg(), {}, {}, []
    tix_tot = agg()
    by_formula: dict[str, dict] = {}
    for f in files[-days_kept:]:
        try:
            d = _json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            continue
        rows, pending = [], 0
        for x in d.get("items", []):
            m = matches_by_id.get(x["match_id"])
            if not m or m.get("fthg") is None:
                pending += 1
                continue
            r = outcome(x["selection"], m["fthg"], m["ftag"])
            if r is None:
                continue
            row = dict(x, won=r, score=f"{m['fthg']}-{m['ftag']}", famille=family(x["selection"]),
                       rubrique=SOURCES.get(x["source"], x["source"]))
            rows.append(row)
            for a in (tot, by_src.setdefault(row["rubrique"], agg()), by_fam.setdefault(row["famille"], agg())):
                a["n"] += 1; a["ok"] += int(r); a["announced"] += x["prob"]
        combos = []
        for c in d.get("combos", []):
            res = []
            for mid, sel in c["legs"]:
                m = matches_by_id.get(mid)
                res.append(None if not m or m.get("fthg") is None else outcome(sel, m["fthg"], m["ftag"]))
            if None in res:
                continue
            combos.append({"rubrique": SOURCES.get(c["source"], c["source"]), "nom": c.get("nom"), "legs": len(res),
                           "won": all(res), "prob": c.get("prob"), "detail": c.get("labels"), "legs_won": res})
        tix = [c for c in combos if c["rubrique"] == SOURCES["dix"]]
        for c in tix:
            f = by_formula.setdefault(c["nom"], {"n": 0, "ok": 0, "announced": 0.0, "gain": 0.0, "serie": []})
            f["n"] += 1; f["ok"] += int(c["won"]); f["announced"] += c.get("prob") or 0
            odds = (1 / c["prob"]) * (1 - MARGIN) if c.get("prob") else 0
            f["gain"] += (odds - 1) if c["won"] else -1
            f["serie"].append(c["won"])
        if tix:
            for a in (tix_tot,):
                a["n"] += len(tix); a["ok"] += sum(c["won"] for c in tix); a["announced"] += sum(c.get("prob") or 0 for c in tix)
        if rows or pending or combos:
            days.append({"day": d["day"], "n": len(rows), "ok": sum(r["won"] for r in rows), "pending": pending,
                         "combos": combos, "details": sorted(rows, key=lambda r: (r["utc_date"], r["source"]))})
    def fin(a):
        return {"n": a["n"], "ok": a["ok"], "rate": round(100 * a["ok"] / a["n"], 1) if a["n"] else None,
                "announced": round(100 * a["announced"] / a["n"], 1) if a["n"] else None}
    formules = []
    for name, f in by_formula.items():
        formules.append({"nom": name, "n": f["n"], "ok": f["ok"], "rate": round(100 * f["ok"] / f["n"], 1),
                         "announced": round(100 * f["announced"] / f["n"], 1),
                         "gain_pour_1_euro": round(f["gain"] / f["n"], 2), "derniers": f["serie"][-10:]})
    formules.sort(key=lambda x: (-x["gain_pour_1_euro"], -x["rate"]))
    return {"total": fin(tot), "dix_tickets": fin(tix_tot), "formules": formules,
            "formules_note": (f"Gain simulé : 1 € par ticket, à la cote juste moins {round(MARGIN * 100)} % de marge des opérateurs. "
                              "Un classement devient fiable après une vingtaine de journées."), "par_rubrique": {k: fin(v) for k, v in by_src.items()},
            "par_type": {k: fin(v) for k, v in by_fam.items()}, "jours": days[::-1],
            "note": "Chaque pari proposé par l'app est noté avant le match (jamais modifié), puis comparé au score final."}


# ---------------------------------------------------------------- 10 tickets par jour (formules variées)
GOALS = ("+0.5", "+1.5", "+2.5", "-2.5", "-3.5", "-4.5")


def _cands(c: dict, keys=None, pmin=0.0, pmax=0.94) -> list[dict]:
    out = []
    for k, mk in (c.get("markets") or {}).items():
        if keys and k not in keys:
            continue
        if not pmin <= mk["p"] <= pmax:
            continue
        ai = {n: v[k] for n, v in (c.get("ai_markets") or {}).items() if k in v}
        out.append({"match_id": c["id"], "match": f"{c['home']} - {c['away']}", "competition": c["competition"],
                    "utc_date": c["utc_date"], "selection": k, "label": mk["label"], "prob": round(mk["p"], 3),
                    "fair_odds": round(1 / mk["p"], 2), "ai": ai, "ai_min": min(ai.values()) if ai else None})
    return out


def _ticket(name: str, idea: str, legs: list[dict]) -> dict | None:
    if not legs:
        return None
    p = 1.0
    for x in legs:
        p *= x["prob"]
    return {"nom": name, "idee": idea, "legs": legs, "prob": round(p, 3), "fair_odds": round(1 / p, 2),
            "phrase": f"Passe environ {max(1, round(p * 100))} fois sur 100."}


def ten_tickets(cards: list[dict], day: str, now: datetime | None = None) -> dict:
    """Dix tickets aux formules différentes pour une journée (heure de Paris).
    Dans un même ticket, un match n'apparaît qu'une fois."""
    now = now or datetime.now(timezone.utc)
    day_cards = [c for c in cards if c.get("status") != "terminé" and _paris_day(c["utc_date"]) == day
                 and datetime.fromisoformat(c["utc_date"]) > now and c.get("markets")
                 and (c.get("risk") or {}).get("score", 0) < 70]
    def best_per_match(keys=None, pmin=0.0, pmax=0.94, key=lambda x: -x["prob"]):
        res = []
        for c in day_cards:
            cs = sorted(_cands(c, keys, pmin, pmax), key=key)
            if cs:
                res.append(cs[0])
        return sorted(res, key=key)
    safe = best_per_match(pmin=0.70, pmax=0.94)
    dc = best_per_match(("1N", "N2", "12"), 0.65)
    goals = best_per_match(GOALS, 0.65)
    btts = best_per_match(("BTTS_O",), 0.52, 0.85)
    favs = best_per_match(("1", "2"), 0.50, 0.90)
    agree = sorted([x for x in best_per_match(pmin=0.60) if x["ai_min"] is not None], key=lambda x: -x["ai_min"])
    vb = []
    for c in day_cards:
        for v in c.get("value_bets") or []:
            vb.append({"match_id": c["id"], "match": f"{c['home']} - {c['away']}", "competition": c["competition"],
                       "utc_date": c["utc_date"], "selection": v["selection"], "label": v["label"], "prob": v["prob"],
                       "fair_odds": v["fair_price"], "price": v["best_price"], "book": v["bookmaker"], "ai": {}})
    vb.sort(key=lambda x: -x["prob"])
    def distinct(lst, n, avoid=()):
        out, seen = [], set(avoid)
        for x in lst:
            if x["match_id"] not in seen:
                out.append(x); seen.add(x["match_id"])
            if len(out) == n:
                break
        return out if len(out) == n else []
    plan = [
        ("1. Le plus sûr", "Un seul pari, le plus probable de la journée.", distinct([x for x in safe if x["prob"] <= 0.90] or safe, 1)),
        ("2. Doublé sûr", "Les deux paris les plus probables, sur deux matchs différents.", distinct(safe, 2)),
        ("3. Triplé", "Trois paris très probables combinés.", distinct(safe, 3)),
        ("4. Spécial buts", "Plus ou moins de buts sur deux matchs.", distinct(goals, 2)),
        ("5. Double chance x3", "Gagner ou faire nul : trois matchs.", distinct(dc, 3)),
        ("6. Les deux marquent", "Deux matchs où les deux équipes devraient marquer.", distinct(btts, 2)),
        ("7. Favori du jour", "La victoire la plus probable de la journée.", distinct(favs, 1)),
        ("8. Combiné favoris", "Deux victoires de favoris.", distinct(favs, 2)),
        ("9. Value bet", "La cote qui semble trop généreuse (plus risqué).", distinct(vb, 1)),
        ("10. Accord des IA", "Les paris où toutes les IA sont le plus d'accord.", distinct(agree, 2) or distinct(safe[3:], 2)),
    ]
    tickets = [t for t in (_ticket(n, i, l) for n, i, l in plan) if t]
    return {"day": day, "tickets": tickets, "n_matchs": len(day_cards),
            "note": ("Dix formules différentes, de la plus prudente à la plus risquée. Chaque ticket est noté avant les matchs "
                     "puis vérifié le lendemain dans le Bilan.") if tickets else "Pas assez de matchs ce jour-là pour composer des tickets."}
