"""Collecte des données (module B) : appelle chaque source l'une après l'autre.

Une source en panne ne bloque jamais les autres : son erreur est notée dans
le journal `sync_log` et l'app affichera la donnée comme « indisponible ».
"""
from __future__ import annotations

import traceback

from .. import db
from ..config import settings
from ..sources import api_football, clubelo_meteo, footballdata_couk, footballdata_org, highlightly, odds_api, openfootball
from ..sources.http import purge_cache
from . import models
from .store import current_season


def seasons_to_load() -> list[str]:
    start = int(current_season()[:4])
    return [f"{y}-{str(y + 1)[-2:]}" for y in range(start, start - settings.history_seasons, -1)]


def run(force: bool = False, log=print) -> list[dict]:
    """Lance toutes les collectes. Renvoie le compte rendu par source."""
    plan = [
        ("football-data.co.uk", lambda: footballdata_couk.sync_all(seasons_to_load(), None, force)),
        ("openfootball", lambda: openfootball.sync_all(None, force)),
        ("football-data.org", lambda: footballdata_org.sync_all(None, force)),
        ("Highlightly", lambda: highlightly.sync_all(None, force)),
        ("ClubElo", lambda: {"équipes": clubelo_meteo.sync_clubelo(force)}),
        ("The Odds API", lambda: odds_api.sync_all(None, False)),
        ("API-Football", lambda: api_football.sync_all(None, force)),
    ]
    report = []
    for name, fn in plan:
        started = db.utcnow()
        try:
            res = fn()
            status = "ignoré" if isinstance(res, dict) and "ignoré" in res else (
                "erreur" if isinstance(res, dict) and "erreur" in res else "ok")
            msg = ", ".join(f"{k} : {v}" for k, v in (res or {}).items())
        except Exception as exc:  # une source en panne ne bloque pas les autres
            status, msg = "erreur", f"{exc}"
            if log:
                log(traceback.format_exc()[-600:])
        db.log_sync(name, status, msg, started)
        report.append({"source": name, "status": status, "message": msg[:300], "at": db.utcnow()})
        if log:
            log(f"[{status}] {name} — {msg[:160]}")
    models.compute_local_elo()
    models.clear_cache()
    purge_cache(45)
    db.set_setting("last_update", db.utcnow())
    return report
