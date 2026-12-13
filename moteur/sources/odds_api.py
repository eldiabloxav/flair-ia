"""The Odds API : cotes de nombreux bookmakers européens, coupes d'Europe comprises.

Offre gratuite : 500 crédits par mois. Coût d'un appel = nombre de marchés ×
nombre de régions (ici 2 marchés × 1 région = 2 crédits par compétition).
L'application n'interroge que les compétitions qui ont un match dans les
3 prochains jours, au plus une fois toutes les 12 heures.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from .. import db
from ..config import settings
from ..services import store
from ..services.teams import COUNTRY_BY_COMP, resolve_team
from .http import fetch

SOURCE = "the-odds-api"
BASE = "https://api.the-odds-api.com/v4"
SPORT_KEYS = {
    "PL": "soccer_epl", "PD": "soccer_spain_la_liga", "SA": "soccer_italy_serie_a",
    "BL1": "soccer_germany_bundesliga", "FL1": "soccer_france_ligue_one",
    "CL": "soccer_uefa_champs_league", "EL": "soccer_uefa_europa_league",
    "ECL": "soccer_uefa_europa_conference_league",
}


def enabled() -> bool:
    return bool(settings.odds_api_key)


def _has_upcoming(comp: str, days: int = 3) -> bool:
    now = datetime.now(timezone.utc)
    row = db.query_one(
        "SELECT 1 FROM matches WHERE competition_id=? AND status='SCHEDULED' AND utc_date BETWEEN ? AND ? LIMIT 1",
        (comp, now.isoformat(), (now + timedelta(days=days)).isoformat()))
    return row is not None


def sync_comp(comp: str, force: bool = False) -> int:
    regions = settings.odds_api_regions
    data = fetch(
        SOURCE, f"{BASE}/sports/{SPORT_KEYS[comp]}/odds",
        params={"apiKey": settings.odds_api_key, "regions": regions, "markets": "h2h,totals",
                "oddsFormat": "decimal", "dateFormat": "iso"},
        ttl_minutes=720, force=force, budget=settings.odds_api_monthly_budget, budget_period="month",
        remaining_header="x-requests-remaining")
    country = COUNTRY_BY_COMP.get(comp)
    now = db.utcnow()
    n = 0
    for ev in data if isinstance(data, list) else []:
        hid = resolve_team(ev.get("home_team", ""), country, source=SOURCE)
        aid = resolve_team(ev.get("away_team", ""), country, source=SOURCE)
        if not hid or not aid:
            continue
        mid = store.upsert_match(comp, hid, aid, ev["commence_time"], SOURCE, keep_date=True)
        rows = []
        for bk in ev.get("bookmakers", []):
            title = bk.get("title") or bk.get("key")
            for market in bk.get("markets", []):
                for out in market.get("outcomes", []):
                    price = out.get("price")
                    if market.get("key") == "h2h":
                        name = out.get("name")
                        sel = "D" if name == "Draw" else ("H" if name == ev.get("home_team") else "A")
                        rows.append((mid, title, "1X2", sel, 0.0, price, "live", now, SOURCE))
                    elif market.get("key") == "totals":
                        sel = "O" if out.get("name") == "Over" else "U"
                        rows.append((mid, title, "OU", sel, float(out.get("point") or 2.5), price, "live", now, SOURCE))
        n += store.add_odds(rows)
    return n


def sync_all(progress=None, force: bool = False) -> dict:
    if not enabled():
        return {"ignoré": "pas de clé ODDS_API_KEY"}
    total = 0
    comps = [c for c in SPORT_KEYS if force or _has_upcoming(c)]
    for i, comp in enumerate(comps, 1):
        if progress:
            progress(f"The Odds API : {comp}", i / (len(comps) + 1))
        try:
            total += sync_comp(comp, force=force)
        except Exception as exc:
            db.log_sync(SOURCE, "erreur", f"{comp} : {exc}")
    return {"cotes": total, "compétitions": len(comps)}
