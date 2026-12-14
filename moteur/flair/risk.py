"""Module F — anti-surprise.

Deux causes d'échec : (1) la malchance normale (un favori à 85 % perd environ
1 match sur 7), (2) un contexte que le modèle ne voit pas. Ce module traite
la cause (2) avec une check-list et un Score de Risque de Surprise (0-100) :
  < 30  normal · 30-60 à surveiller · > 60 match piégeux.
Le score BAISSE la confiance, jamais l'inverse. Les points attribués sont un
premier réglage « à dire d'expert » : leur utilité réelle est mesurée sur la
page Performance (AUC du score, fausses alertes) et ils seront ajustés.
"""
from __future__ import annotations

CHECKLIST = ["enjeu", "rotation", "absences", "moral", "derby", "fatigue", "conditions", "style", "qualité des données",
             "désaccord modèle / marché", "mouvement de cotes"]


def level(score: int) -> str:
    return "match piégeux" if score > 60 else ("à surveiller" if score >= 30 else "normal")


def surprise_risk(match: dict, pred: dict, ctx: dict, form_home: list, form_away: list, absences: list,
                  weather: dict | None, market: dict, data_quality: float) -> dict:
    probs = pred.get("probs") or {"H": 1 / 3, "D": 1 / 3, "A": 1 / 3}
    fav = max(probs, key=probs.get)
    fav_side = "home" if fav == "H" else ("away" if fav == "A" else None)
    fav_name = match["home"] if fav == "H" else (match["away"] if fav == "A" else None)
    items: list[dict] = []

    def add(key: str, pts: int, text: str):
        items.append({"item": key, "points": pts, "text": text})

    sides = (("home", match["home"], form_home), ("away", match["away"], form_away))
    # Fatigue / rotation (calendrier)
    for side, name, _ in sides:
        c = ctx.get(side) or {}
        for w in c.get("warnings", []):
            key = "rotation" if "turnover" in w or "européen" in w else "fatigue"
            add(key, 12 if side == fav_side else 4, f"{name} : {w}")
    # Enjeu : favori sans enjeu, outsider qui joue sa survie
    for side, name, _ in sides:
        st = (ctx.get(side) or {}).get("stakes") or ""
        if side == fav_side and ("ventre mou" in st or "milieu de tableau" in st):
            add("enjeu", 6, f"{name} (favori) a peu d'enjeu au classement")
        if side != fav_side and ("zone rouge" in st or "maintien" in st):
            add("enjeu", 8, f"{name} joue le maintien (motivation forte)")
    # Derby
    if ctx.get("derby"):
        add("derby", 10, "Derby : les écarts de niveau comptent moins")
    # Moral : série de défaites du favori, série positive de l'outsider
    for side, name, form in sides:
        res = [m["result"] for m in form[:4]]
        if side == fav_side and res[:3].count("D") >= 2:
            add("moral", 10, f"{name} (favori) a perdu {res[:3].count('D')} de ses 3 derniers matchs")
        if side != fav_side and fav_side and res[:4] and res[:4].count("D") == 0 and len(res) >= 4:
            add("moral", 6, f"{name} est invaincu sur ses 4 derniers matchs")
    # Absences (saisies ou importées)
    for side, name, _ in sides:
        n = sum(1 for a in absences if a.get("team_side") == side and a.get("kind") in ("Blessure", "Suspension"))
        if n >= 3:
            add("absences", min(12, 3 * n) if side == fav_side else 4, f"{name} : {n} blessés ou suspendus")
    # Conditions
    if weather:
        from .report import weather_effect
        lvl, txt = weather_effect(weather)
        if lvl:
            add("conditions", {1: 4, 2: 8, 3: 12}[lvl], f"Météo ({weather.get('label') or '?'}) : {txt[0].lower() + txt[1:]}")
    # Style : match fermé = plus de nuls et de surprises
    xg = pred.get("expected_goals")
    if xg and xg["H"] + xg["A"] < 2.2:
        add("style", 8, f"Match attendu fermé ({xg['H'] + xg['A']:.1f} buts attendus) : un seul but peut tout changer")
    # Qualité des données
    if data_quality < 0.6:
        add("qualité des données", 15, "Données incomplètes : incertitude plus élevée")
    elif data_quality < 0.8:
        add("qualité des données", 6, "Quelques données manquantes")
    if pred.get("internal_disagreement", 0) > 15:
        add("qualité des données", 8, f"Les deux modèles internes divergent ({pred['internal_disagreement']} pts)")
    # Désaccord avec le marché
    cur = (market or {}).get("current")
    if cur and pred.get("probs"):
        gap = 100 * max(abs(cur["probs"][s] - probs[s]) for s in "HDA")
        if gap >= 12:
            add("désaccord modèle / marché", 15, f"Le marché voit le match autrement (écart de {gap:.0f} pts)")
        elif gap >= 7:
            add("désaccord modèle / marché", 7, f"Écart notable avec le marché ({gap:.0f} pts)")
        mkt_fav = max(cur["probs"], key=cur["probs"].get)
        if mkt_fav != fav:
            add("désaccord modèle / marché", 10, "Le favori du marché n'est pas celui du modèle")
    for an in (market or {}).get("anomalies", []):
        add("mouvement de cotes", 8, f"Cote « {an['selection']} » : {an['points']:+.1f} pts depuis l'ouverture")
    # Un favori peu net est par nature plus exposé
    if max(probs.values()) < 0.45:
        add("style", 5, "Pas de favori net : résultat très ouvert")

    score = min(100, sum(i["points"] for i in items))
    checked = {k: any(i["item"] == k for i in items) for k in CHECKLIST}
    return {"score": score, "level": level(score), "items": items, "checklist": checked,
            "favourite": fav_name or "match nul", "favourite_prob": round(max(probs.values()), 4)}


def devils_advocate(match: dict, pred: dict, risk: dict, h2h: dict) -> list[str]:
    """Les meilleurs arguments CONTRE le favori du modèle (sans IA)."""
    probs = pred.get("probs")
    if not probs:
        return []
    fav = max(probs, key=probs.get)
    p = probs[fav]
    args = [f"Même à {p:.0%}, le favori perd ou fait nul environ {round((1 - p) * 10)} fois sur 10."]
    for it in sorted(risk["items"], key=lambda i: -i["points"])[:3]:
        args.append(it["text"] + ".")
    s = (h2h or {}).get("summary") or {}
    if s.get("n", 0) >= 4:
        underdog_wins = s["away_wins"] if fav == "H" else s["home_wins"]
        if underdog_wins >= s["n"] / 3:
            args.append(f"Confrontations directes : l'outsider a gagné {underdog_wins} des {s['n']} derniers duels.")
        if s.get("draws", 0) >= s["n"] / 3:
            args.append(f"{s['draws']} nuls sur les {s['n']} dernières confrontations.")
    return args[:5]
