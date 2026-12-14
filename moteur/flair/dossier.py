"""Module K — dossier complet d'UN match, dans un seul JSON versionné.

Chaque bloc indique sa source, sa date de collecte, sa licence et son niveau
de fiabilité. Un champ absent vaut « indisponible » : il n'est jamais deviné,
et il est listé dans `missing_fields` (ce qui baisse la confiance).
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

from .. import db
from ..config import settings
from ..services import stats
from ..sources import clubelo_meteo
from . import ai, intuition, market, predict, report, risk

SCHEMA_VERSION = "dossier-1.0"
LICENSES = {
    "football-data.co.uk": {"license": "usage libre déclaré par le site (à reconfirmer)", "quota": "fichiers CSV, MAJ 1-2×/semaine", "reliability": "élevée"},
    "openfootball": {"license": "domaine public (CC0, à reconfirmer)", "quota": "aucun (GitHub)", "reliability": "moyenne (horaires tardifs)"},
    "football-data.org": {"license": "offre gratuite, usage non commercial (CGU à relire)", "quota": "10 requêtes/min", "reliability": "élevée"},
    "Highlightly": {"license": "offre gratuite (CGU à relire)", "quota": "100 requêtes/jour", "reliability": "élevée"},
    "The Odds API": {"license": "offre gratuite (CGU à relire, affichage des cotes à confirmer)", "quota": "500 crédits/mois", "reliability": "élevée"},
    "ClubElo": {"license": "libre d'accès (conditions à relire)", "quota": "aucun annoncé", "reliability": "élevée (souvent injoignable)"},
    "Open-Meteo": {"license": "CC BY 4.0, non commercial gratuit (à reconfirmer)", "quota": "~10 000 appels/jour annoncés", "reliability": "élevée"},
    "Flair IA (calcul)": {"license": "calcul interne", "quota": "—", "reliability": "voir page Performance"},
}
NA = "indisponible"


def _match_row(match_id: int) -> dict | None:
    return db.query_one(
        "SELECT m.*, th.name AS home, ta.name AS away, th.crest AS home_crest, ta.crest AS away_crest, "
        "c.name AS competition, th.venue AS home_venue, th.city AS home_city "
        "FROM matches m JOIN teams th ON th.id=m.home_id JOIN teams ta ON ta.id=m.away_id "
        "JOIN competitions c ON c.id=m.competition_id WHERE m.id=?", (match_id,))


def _block(value, source: str, fetched_at: str | None = None) -> dict:
    meta = LICENSES.get(source, {"license": "à vérifier", "reliability": "inconnue"})
    return {"value": value if value not in (None, [], {}) else NA, "source": source, "fetched_at": fetched_at,
            "license": meta["license"], "reliability": meta["reliability"]}


def build(match_id: int, *, with_ai: bool = False) -> dict | None:
    m = _match_row(match_id)
    if not m:
        return None
    now = db.utcnow()
    missing: list[str] = []
    form_h = stats.form(m["home_id"], 10, m["utc_date"])
    form_a = stats.form(m["away_id"], 10, m["utc_date"])
    ctx = stats.match_context(m)
    h2h = stats.h2h(m["home_id"], m["away_id"])
    ts = {"home": stats.team_season_stats(m["home_id"], m["season"]),
          "away": stats.team_season_stats(m["away_id"], m["season"]),
          "home_last5": stats.team_season_stats(m["home_id"], m["season"], last_n=5),
          "away_last5": stats.team_season_stats(m["away_id"], m["season"], last_n=5)}
    standings = stats.standings(m["competition_id"], m["season"]) if m["competition_id"] in stats.ZONES else []
    try:
        weather = clubelo_meteo.match_weather(m)
    except Exception:
        weather = db.query_one("SELECT * FROM weather WHERE match_id=?", (match_id,))
    lineups = db.query("SELECT * FROM lineups WHERE match_id=?", (match_id,))
    for lu in lineups:
        lu["starters"] = json.loads(lu["starters"] or "[]")
        lu["bench"] = json.loads(lu["bench"] or "[]")
        lu["side"] = "home" if lu["team_id"] == m["home_id"] else "away"
    absences = db.query("SELECT player_name, kind, detail, expected_return, source, updated_at, team_id FROM absences "
                        "WHERE active=1 AND team_id IN (?,?)", (m["home_id"], m["away_id"]))
    seen_abs, uniq = set(), []
    for a in absences:
        a["team_side"] = "home" if a["team_id"] == m["home_id"] else "away"
        key = (a["team_id"], a["player_name"].strip().lower())
        if key not in seen_abs:
            seen_abs.add(key); uniq.append(a)
    absences = uniq
    mk = market.match_market(match_id)

    # Prédiction pure (ancre)
    pred = predict.predict_pure(m)
    # Qualité des données = part des éléments clés disponibles
    hours_to_ko = (datetime.fromisoformat(m["utc_date"]) - datetime.now(timezone.utc)).total_seconds() / 3600
    checks = {
        "modele_dixon_coles": "dixon_coles" in pred["components"], "elo": "elo" in pred["components"],
        "forme_domicile": len(form_h) >= 5, "forme_exterieur": len(form_a) >= 5,
        "cotes": mk.get("available", False), "xg_saison": ts["home"].get("xg_for") is not None,
        "meteo": bool(weather), "absences": bool(absences),
    }
    if hours_to_ko <= 2:
        checks["compositions_officielles"] = any(lu["kind"] == "officielle" for lu in lineups)
    for k, ok in checks.items():
        if not ok:
            missing.append(k)
    data_quality = sum(checks.values()) / len(checks)

    rk = risk.surprise_risk(m, pred, ctx, form_h, form_a, absences, weather, mk, data_quality)
    advocate = risk.devils_advocate(m, pred, rk, h2h)

    # 1) D'abord l'intuition HUMAINE (actualité, experts, marché) : elle est consultée AVANT les avis des IA
    heads = intuition.headlines_for([m["home"], m["away"]], team_ids=[m["home_id"], m["away_id"]])
    ai_extract = ai.extract_intuition(match_id, m["home"], m["away"], heads, m["utc_date"], m["competition"]) if with_ai else None
    intu = intuition.intuition(m, mk, ai_extract, heads)

    ai_res: dict = {"enabled": bool(ai.providers()), "reason": "IA désactivées (aucune clé API configurée)"} \
        if not ai.providers() else {"enabled": True, "reason": "pas encore consultées pour ce palier"}
    final = pred.get("probs")
    if with_ai and pred.get("probs"):
        packet = {
            "match": {"competition": m["competition"], "date_utc": m["utc_date"], "home": m["home"], "away": m["away"]},
            "modele_statistique": {k: round(v, 3) for k, v in pred["probs"].items()},
            "buts_attendus": pred.get("expected_goals"), "elo": pred["components"].get("elo"),
            "forme_domicile": [f"{x['result']} {x['gf']}-{x['ga']} vs {x['opponent']}" for x in form_h[:5]],
            "forme_exterieur": [f"{x['result']} {x['gf']}-{x['ga']} vs {x['opponent']}" for x in form_a[:5]],
            "confrontations": h2h.get("summary"), "contexte": ctx, "absences": absences or NA,
            "compositions": [{"equipe": lu["side"], "type": lu["kind"], "formation": lu["formation"]} for lu in lineups] or NA,
            "meteo": weather or NA, "marche_sans_marge": (mk.get("current") or {}).get("probs") or NA,
            "risque_surprise": {"score": rk["score"], "elements": [i["text"] for i in rk["items"]]},
            "actualite": [h["title"] for h in heads[:10]] or NA,
            "intuition_humaine": {"score": intu.get("score"), "consensus": intu.get("consensus"),
                                  "faits": intu.get("key_facts") or NA, "experts": intu.get("experts") or NA} if intu.get("available") else NA,
        }
        ai_res = ai.run_protocol(match_id, packet, pred["probs"], loops=int(db.get_setting_float("ai_loops") or 1))
        if ai_res.get("ok"):
            final = ai_res["synthesis"]
    # 2) L'intuition humaine pèse sur le pronostic final (borné, affiché, mesuré)
    intu_points = 0.0
    if final:
        final, intu_points = intuition.apply(final, intu, settings.intuition_max_points)
    intu["applied_points_home"] = intu_points

    conf = predict.confidence_level(pred, rk["score"], data_quality)
    if ai_res.get("ok") and ai_res.get("spread_points", 0) >= 10 and conf != "faible":
        conf = "moyen" if conf == "élevé" else "faible"
    unverified = []
    if hours_to_ko <= 2 and not any(lu["kind"] == "officielle" for lu in lineups):
        unverified.append("compositions officielles pas encore publiées")
    if any(a["source"] == "manuel" for a in absences):
        unverified.append("absences saisies à la main")
    if unverified and conf == "élevé":
        conf = "moyen"  # info non vérifiée = confiance plafonnée

    why = predict.why(pred, m, ctx, form_h, form_a)
    # Absents et météo : toujours expliqués, car ils peuvent tout changer
    nabs = {side: sum(1 for a in absences if a["team_side"] == side and a["kind"] in ("Blessure", "Suspension")) for side in ("home", "away")}
    if absences:
        why.append(f"Blessés ou suspendus : {m['home']} {nabs['home']}, {m['away']} {nabs['away']}.")
    lvl, eff = report.weather_effect(weather)
    if weather:
        why.append(f"Météo au coup d'envoi : {weather.get('label')}, {round(weather.get('temp_c') or 0)} °C, "
                   f"pluie {weather.get('precip_mm') or 0} mm, vent {round(weather.get('wind_kmh') or 0)} km/h. {eff}")
    status_fr = {"SCHEDULED": "programmé", "TIMED": "programmé", "LIVE": "en cours", "IN_PLAY": "en cours",
                 "FINISHED": "terminé", "POSTPONED": "reporté", "CANCELLED": "annulé"}.get(m["status"], m["status"].lower())

    official = {
        "identite": {
            "competition": m["competition"], "competition_id": m["competition_id"], "saison": m["season"],
            "journee": m["matchday"] or NA, "date_utc": m["utc_date"], "fuseau_affichage": settings.timezone,
            "horaire_a_confirmer": bool(m["time_tbc"]), "stade": m["venue"] or m["home_venue"] or NA,
            "ville": m["home_city"] or NA, "arbitre": m["referee"] or NA, "assistants": NA, "statut": status_fr,
            "sources": m["sources"],
        },
        "compositions": _block(lineups, "Highlightly"),
        "entraineurs": _block(None, "Highlightly"),
        "absences": _block(absences, "saisie manuelle / API-Football"),
        "historique": {"confrontations": h2h, "forme": {"home": form_h, "away": form_a}, "classement": standings,
                       "series": {"home": stats.streaks(m["home_id"]), "away": stats.streaks(m["away_id"])},
                       "repos_calendrier": {"home": ctx.get("home"), "away": ctx.get("away")}},
        "stats_avancees": _block(ts, "football-data.co.uk"),
        "contexte": {"meteo": _block(weather, "Open-Meteo", (weather or {}).get("fetched_at")),
                     "pelouse": NA, "enjeu": {"home": (ctx.get("home") or {}).get("stakes") or NA,
                                              "away": (ctx.get("away") or {}).get("stakes") or NA},
                     "derby": ctx.get("derby"), "conferences_de_presse": NA},
        "apres_match": ({"score": f"{m['fthg']}-{m['ftag']}", "mi_temps": f"{m['hthg']}-{m['htag']}" if m["hthg"] is not None else NA,
                         "stats": {k: m[k] for k in ("hs", "aws", "hst", "ast", "hc", "ac", "hy", "ay", "hr", "ar", "home_xg", "away_xg")},
                         "evenements": NA} if m["status"] == "FINISHED" and m["fthg"] is not None else NA),
    }
    for k in ("compositions", "entraineurs", "absences"):
        if official[k]["value"] == NA:
            missing.append(k)
    if mk.get("available"):
        missing += [f"cotes: {x}" for x in mk.get("missing_markets", [])]

    compte_rendu = report.build(m, final, pred, form_h, form_a, absences, h2h, ts, mk, conf, rk, ai_res, lineups, weather)
    sources_used = sorted({s for s in (m["sources"] or "").split(",") if s} | set(mk.get("sources", [])))
    return {
        "schema": SCHEMA_VERSION, "match_id": match_id, "fetched_at": now,
        "sources": [{"name": n, **LICENSES.get(n, {"license": "à vérifier", "quota": "?"})} for n in sources_used] +
                   [{"name": "Flair IA (calcul)", **LICENSES["Flair IA (calcul)"]}],
        "match": {"id": match_id, "competition": m["competition"], "competition_id": m["competition_id"],
                  "home": m["home"], "away": m["away"], "home_crest": m["home_crest"], "away_crest": m["away_crest"],
                  "utc_date": m["utc_date"], "status": status_fr, "score": official["apres_match"]["score"] if isinstance(official["apres_match"], dict) else None},
        "official_data": official,
        "odds": mk,
        "market_consensus": (mk.get("current") or {}).get("probs"),
        "model_probs": pred.get("probs"),
        "model": {k: v for k, v in pred.items() if not k.startswith("_")},
        "ai_probs": {k: v["probs"] for k, v in (ai_res.get("per_ai") or {}).items()},
        "ai": ai_res,
        "final_probs": final,
        "intuition_score": intu,
        "surprise_risk": rk,
        "devils_advocate": advocate,
        "data_quality": round(data_quality, 2),
        "missing_fields": missing,
        "unverified": unverified,
        "confidence": conf,
        "why": why,
        "compte_rendu": compte_rendu,
        "markets_all": report.markets(final, pred, m["home"], m["away"]),
        "ai_markets": report.ai_markets(ai_res.get("per_ai")),
        "notes": "Information, aucun résultat garanti. 18+. Joueurs Info Service : 09 74 75 13 13.",
    }
