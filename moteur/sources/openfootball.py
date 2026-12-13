"""openfootball (GitHub, domaine public) : calendrier complet de la saison, sans clé.

Donne toutes les affiches des 5 grands championnats avec leur journée. Les
horaires ne sont connus que quelques semaines à l'avance ; sinon le match est
marqué « horaire à confirmer » jusqu'à ce qu'une autre source le précise.
"""
from __future__ import annotations

from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from .. import db
from ..services import store
from ..services.teams import COUNTRY_BY_COMP, resolve_team
from .http import fetch

SOURCE = "openfootball"
BASE = "https://raw.githubusercontent.com/openfootball/football.json/master"
FILES = {"PL": "en.1", "PD": "es.1", "SA": "it.1", "BL1": "de.1", "FL1": "fr.1"}
TZ = {"PL": ZoneInfo("Europe/London"), "PD": ZoneInfo("Europe/Madrid"), "SA": ZoneInfo("Europe/Rome"),
      "BL1": ZoneInfo("Europe/Berlin"), "FL1": ZoneInfo("Europe/Paris")}


def sync_comp(comp: str, season: str, force: bool = False) -> int:
    folder = f"{season[:4]}-{season[-2:]}"
    data = fetch(SOURCE, f"{BASE}/{folder}/{FILES[comp]}.json", ttl_minutes=360, force=force)
    country = COUNTRY_BY_COMP[comp]
    n = 0
    for m in data.get("matches", []):
        t1, t2, day = m.get("team1"), m.get("team2"), m.get("date")
        if not t1 or not t2 or not day:
            continue
        time_s = (m.get("time") or "").strip()[:5]
        tbc = not time_s
        hh, mm = (int(x) for x in (time_s or "15:00").split(":"))
        local = datetime.fromisoformat(day).replace(hour=hh, minute=mm, tzinfo=TZ[comp])
        utc = local.astimezone(timezone.utc).isoformat()
        hid = resolve_team(t1, country, source=SOURCE, full_name=t1)
        aid = resolve_team(t2, country, source=SOURCE, full_name=t2)
        fields: dict = {}
        rnd = m.get("round") or ""
        digits = "".join(ch for ch in rnd if ch.isdigit())
        if digits:
            fields["matchday"] = int(digits)
        score = m.get("score") or {}
        if isinstance(score, list):  # format court : [buts dom., buts ext.]
            score = {"ft": score}
        ft, ht = score.get("ft"), score.get("ht")
        if ft and len(ft) == 2:
            fields.update(fthg=ft[0], ftag=ft[1], status="FINISHED")
            if ht and len(ht) == 2:
                fields.update(hthg=ht[0], htag=ht[1])
        existing = store.find_match(comp, hid, aid, utc, tolerance_days=4)
        # Une heure inconnue ne doit pas écraser une heure précise venant d'une autre source
        keep = tbc or bool(existing and existing.get("sources") and existing["sources"] != SOURCE)
        mid = store.upsert_match(comp, hid, aid, utc, SOURCE, keep_date=keep and existing is not None, **fields)
        if tbc and (existing is None or existing.get("time_tbc")):
            db.execute("UPDATE matches SET time_tbc=1 WHERE id=? AND sources=?", (mid, SOURCE))
        n += 1
    return n


def sync_all(progress=None, force: bool = False) -> dict:
    season = store.current_season()
    total = 0
    for i, comp in enumerate(FILES, 1):
        if progress:
            progress(f"openfootball : calendrier {comp}", i / (len(FILES) + 1))
        try:
            total += sync_comp(comp, season, force)
        except Exception as exc:
            db.log_sync(SOURCE, "erreur", f"{comp} : {exc}")
    return {"matchs": total}
