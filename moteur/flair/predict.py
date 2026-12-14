"""Module A — prédiction statistique « pure » (l'ancre de Flair IA).

Le marché (les cotes) n'entre JAMAIS dans ce calcul : il sert seulement de
point de comparaison. Sinon on se comparerait au marché avec le marché.

Modèle = 40 % Dixon-Coles + 60 % Elo (réglage choisi par backtest, voir
docs/BACKTEST.md). Sorties : P(1/N/2), score probable, buts attendus,
confiance (faible / moyen / élevé), « Pourquoi ? » en 3 puces.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone

from .. import db
from ..services import models

MODEL_VERSION = "flair-stat-1.0 (DC 40 % + Elo 60 %)"
SEL = ("H", "D", "A")


def _weights() -> tuple[float, float]:
    wd = db.get_setting_float("model_weight_dc")
    we = db.get_setting_float("model_weight_elo")
    total = (wd + we) or 1.0
    return wd / total, we / total


def _local_elo(team_id: int) -> float | None:
    """Elo calculé par l'app sur tout l'historique (même méthode qu'au backtest)."""
    with models._lock:
        now = models._cache.get("elo_now")
    if now is None:
        now = models.compute_local_elo(store=False)["ratings"]
    return now.get(team_id)


def predict_pure(match: dict, ref_date: str | None = None) -> dict:
    """Prédiction du modèle statistique pur pour un match."""
    ref = ref_date or min(match["utc_date"], datetime.now(timezone.utc).replace(microsecond=0).isoformat())
    out: dict = {"model_version": MODEL_VERSION, "components": {}, "missing": []}
    wd, we = _weights()

    dc = None
    model = models.dc_model(match["competition_id"], ref) if match["competition_id"] in models.LEAGUES else None
    if model:
        lam = models.dc_lambdas(model, match["home_id"], match["away_id"])
        if lam:
            th, ta = model["teams"][match["home_id"]], model["teams"][match["away_id"]]
            mk = models.markets_from_matrix(models.score_matrix(lam[0], lam[1], model["rho"]))
            dc = {"lambda_home": lam[0], "lambda_away": lam[1], "markets": mk,
                  "low_data": min(th["recent_games"], ta["recent_games"]) < 8,
                  "attack_home": math.exp(th["att"]), "defence_home": math.exp(th["def"]),
                  "attack_away": math.exp(ta["att"]), "defence_away": math.exp(ta["def"])}
            out["components"]["dixon_coles"] = {"probs": mk["1X2"], "xg": mk["xg"], "low_data": dc["low_data"]}
    if dc is None:
        out["missing"].append("dixon_coles (historique insuffisant ou coupe)")

    rh, ra = _local_elo(match["home_id"]), _local_elo(match["away_id"])
    elo = None
    if rh is not None and ra is not None:
        total = (dc["lambda_home"] + dc["lambda_away"]) if dc else 2.7
        elo = models.elo_prediction(rh, ra, total)
        out["components"]["elo"] = {"probs": elo["markets"]["1X2"], "rating_home": round(rh), "rating_away": round(ra),
                                    "diff_with_home_advantage": elo["diff"]}
    else:
        out["missing"].append("elo")

    parts = [(wd, dc["markets"]) if dc else None, (we, elo["markets"]) if elo else None]
    parts = [p for p in parts if p]
    if not parts:
        out["probs"] = None
        out["confidence"] = "faible"
        out["why"] = ["Pas assez de données pour calculer ce match."]
        return out
    tw = sum(w for w, _ in parts)

    def mix(get):
        return sum(w * get(m) for w, m in parts) / tw

    probs = {s: mix(lambda m, s=s: m["1X2"][s]) for s in SEL}
    out["probs"] = probs
    out["over25"] = mix(lambda m: m["OU"]["2.5"]["O"])
    out["goals"] = {f"O{ln}": mix(lambda m, ln=ln: m["OU"][ln]["O"]) for ln in ("0.5", "1.5", "2.5", "3.5", "4.5")}
    out["goals"].update({"H_scores": mix(lambda m: 1 - m["clean_sheet"]["A"]), "A_scores": mix(lambda m: 1 - m["clean_sheet"]["H"])})
    out["btts"] = mix(lambda m: m["BTTS"]["Y"])
    base = dc or elo
    out["expected_goals"] = {"H": base["lambda_home"] if dc else elo["lambda_home"],
                             "A": base["lambda_away"] if dc else elo["lambda_away"]}
    out["exact_scores"] = (dc["markets"] if dc else elo["markets"])["exact"][:5]
    out["likely_score"] = out["exact_scores"][0]["score"] if out["exact_scores"] else None
    # Désaccord interne entre les deux modèles (en points de %)
    if dc and elo:
        out["internal_disagreement"] = round(100 * max(abs(dc["markets"]["1X2"][s] - elo["markets"]["1X2"][s]) for s in SEL), 1)
    out["_dc"] = dc
    out["_elo"] = elo
    return out


def favourite(probs: dict) -> str:
    return max(SEL, key=lambda s: probs[s])


def confidence_level(pred: dict, surprise_risk: int, data_quality: float) -> str:
    """Confiance = netteté du favori, baissée par le risque de surprise et les trous de données.

    Le risque de surprise ne peut que BAISSER la confiance, jamais l'augmenter.
    """
    p = pred.get("probs")
    if not p:
        return "faible"
    top = max(p.values())
    level = 2 if top >= 0.60 else (1 if top >= 0.45 else 0)
    if surprise_risk > 60:
        level -= 2
    elif surprise_risk >= 30:
        level -= 1
    if data_quality < 0.6:
        level -= 1
    if pred.get("internal_disagreement", 0) > 15:
        level -= 1
    return ("faible", "moyen", "élevé")[max(0, min(level, 2))]


def why(pred: dict, match: dict, ctx: dict, form_home: list, form_away: list) -> list[str]:
    """Trois puces simples, chacune appuyée sur une donnée."""
    out: list[str] = []
    elo = pred.get("_elo")
    if elo:
        d = elo["diff"]
        if abs(d) < 40:
            out.append("Niveaux très proches (Elo presque égal, avantage du terrain compris).")
        else:
            better = match["home"] if d > 0 else match["away"]
            out.append(f"{better} est nettement mieux classé à l'Elo (+{abs(round(d))} points, terrain compris).")
    def pts(form):
        f = form[:5]
        return sum(3 if m["result"] == "V" else (1 if m["result"] == "N" else 0) for m in f), len(f)
    ph, nh = pts(form_home)
    pa, na = pts(form_away)
    if nh and na:
        out.append(f"Forme sur 5 matchs : {match['home']} {ph} pts, {match['away']} {pa} pts.")
    xg = pred.get("expected_goals")
    if xg:
        out.append(f"Buts attendus par le modèle : {xg['H']:.1f} – {xg['A']:.1f}.")
    warns = [f"{match['home']} : {w}" for w in (ctx.get("home") or {}).get("warnings", [])] + \
            [f"{match['away']} : {w}" for w in (ctx.get("away") or {}).get("warnings", [])]
    if warns and len(out) >= 3:
        out[2] = "Attention : " + warns[0] + "."
    elif warns:
        out.append("Attention : " + warns[0] + ".")
    return out[:3]
