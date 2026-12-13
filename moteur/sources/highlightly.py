"""Highlightly : saison en cours, Europa League / Conference League, compositions.

Offre gratuite : 100 requêtes par jour, sans carte bancaire. Les cotes sont
réservées aux offres payantes. L'application garde une marge (90/jour par
défaut) et met tout en cache.

Le format exact des réponses peut évoluer : la lecture est volontairement
tolérante (champs absents = ignorés).
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone

from .. import db
from ..config import settings
from ..services import store
from ..services.teams import resolve_team
from .http import SourceError, fetch

SOURCE = "highlightly"
BASE = "https://sports.highlightly.net/football"

# Compétitions récupérées via Highlightly (celles absentes de football-data.org gratuit)
LEAGUES = {
    "EL": ["UEFA Europa League", "Europa League"],
    "ECL": ["UEFA Europa Conference League", "UEFA Conference League", "Conference League"],
}
LEAGUE_NAMES = {
    "PL": "Premier League", "PD": "La Liga", "SA": "Serie A", "BL1": "Bundesliga", "FL1": "Ligue 1",
    "CL": "UEFA Champions League", "EL": "UEFA Europa League", "ECL": "UEFA Europa Conference League",
}


def enabled() -> bool:
    return bool(settings.highlightly_key)


def _get(path: str, params: dict | None = None, ttl: float = 60, force: bool = False):
    return fetch(SOURCE, f"{BASE}{path}", params=params, ttl_minutes=ttl, force=force,
                 headers={"x-rapidapi-key": settings.highlightly_key},
                 budget=settings.highlightly_daily_budget, budget_period="day",
                 remaining_header="x-ratelimit-requests-remaining")


def _items(data) -> list:
    if isinstance(data, list):
        return data
    if isinstance(data, dict):
        for key in ("data", "matches", "response", "results"):
            if isinstance(data.get(key), list):
                return data[key]
    return []


def _status(desc: str) -> str:
    d = (desc or "").lower()
    if not d or "not started" in d or "scheduled" in d or "tbd" in d:
        return "SCHEDULED"
    if "finished" in d or "ended" in d or "after" in d or d in ("ft", "aet", "pen"):
        return "FINISHED"
    if "postponed" in d or "suspended" in d or "delayed" in d:
        return "POSTPONED"
    if "cancel" in d or "abandon" in d:
        return "CANCELLED"
    return "LIVE"


def _score(state: dict) -> tuple[int | None, int | None]:
    cur = ((state or {}).get("score") or {}).get("current")
    if isinstance(cur, str):
        m = re.match(r"\s*(\d+)\s*-\s*(\d+)", cur)
        if m:
            return int(m.group(1)), int(m.group(2))
    return None, None


def league_id(comp: str, force: bool = False) -> int | None:
    key = f"hl_league_{comp}"
    cached = db.get_setting(key, "")
    if cached and not force:
        return int(cached)
    for name in LEAGUES.get(comp, [LEAGUE_NAMES.get(comp, comp)]):
        data = _get("/leagues", {"leagueName": name}, ttl=60 * 24 * 30)
        for item in _items(data):
            if (item.get("name") or "").lower() == name.lower() or len(_items(data)) == 1:
                db.set_setting(key, item.get("id"))
                return item.get("id")
    return None


def _team(t: dict) -> int | None:
    if not t or not t.get("name"):
        return None
    if t.get("id"):
        row = db.query_one("SELECT id FROM teams WHERE hl_id=?", (t["id"],))
        if row:
            return row["id"]
    tid = resolve_team(t["name"], None, source=SOURCE, crest=t.get("logo"))
    db.execute("UPDATE teams SET hl_id=COALESCE(hl_id, ?), crest=COALESCE(crest, ?) WHERE id=?",
               (t.get("id"), t.get("logo"), tid))
    return tid


def _store_match(comp: str, m: dict) -> int | None:
    hid, aid = _team(m.get("homeTeam") or {}), _team(m.get("awayTeam") or {})
    date = m.get("date") or m.get("startTime")
    if not hid or not aid or not date:
        return None
    state = m.get("state") or {}
    status = _status(state.get("description", ""))
    fthg, ftag = _score(state)
    fields = dict(status=status, hl_id=m.get("id"), stage=m.get("round"))
    if status in ("FINISHED", "LIVE"):
        fields.update(fthg=fthg, ftag=ftag)
    return store.upsert_match(comp, hid, aid, date, SOURCE, **fields)


def sync_cup(comp: str, force: bool = False) -> int:
    """Récupère les matchs d'une coupe (saison en cours)."""
    season = int(store.current_season()[:4])
    lid = league_id(comp)
    n = 0
    if lid:
        try:
            offset = 0
            while offset < 1000:
                data = _get("/matches", {"leagueId": lid, "season": season, "limit": 100, "offset": offset},
                            ttl=180, force=force)
                items = _items(data)
                for m in items:
                    if _store_match(comp, m):
                        n += 1
                if len(items) < 100:
                    break
                offset += 100
            return n
        except SourceError:
            pass  # on bascule sur la recherche par date
    today = datetime.now(timezone.utc).date()
    for delta in range(-3, 8):
        day = (today + timedelta(days=delta)).isoformat()
        for name in LEAGUES[comp][:1]:
            data = _get("/matches", {"date": day, "leagueName": name, "limit": 100}, ttl=180, force=force)
            for m in _items(data):
                if _store_match(comp, m):
                    n += 1
    return n


def find_hl_match(match: dict) -> int | None:
    """Retrouve l'id Highlightly d'un match connu (pour ses compositions)."""
    if match.get("hl_id"):
        return match["hl_id"]
    day = match["utc_date"][:10]
    name = LEAGUE_NAMES.get(match["competition_id"])
    data = _get("/matches", {"date": day, "leagueName": name, "limit": 100}, ttl=240)
    for m in _items(data):
        if _team(m.get("homeTeam") or {}) == match["home_id"]:
            db.execute("UPDATE matches SET hl_id=? WHERE id=?", (m.get("id"), match["id"]))
            return m.get("id")
    return None


def _flatten_players(block) -> list[dict]:
    out: list[dict] = []
    if isinstance(block, dict):
        block = block.get("players") or list(block.values())
    for item in block or []:
        if isinstance(item, list):
            out.extend(_flatten_players(item))
        elif isinstance(item, dict) and item.get("name"):
            out.append({"name": item.get("name"), "number": item.get("number"), "position": item.get("position")})
    return out


def sync_lineups(match: dict, force: bool = False) -> int:
    hl_id = find_hl_match(match)
    if not hl_id:
        return 0
    data = _get(f"/lineups/{hl_id}", ttl=20, force=force)
    if isinstance(data, list) and data:
        data = data[0]
    n = 0
    for side, team_id in (("homeTeam", match["home_id"]), ("awayTeam", match["away_id"])):
        block = (data or {}).get(side) or {}
        starters = _flatten_players(block.get("initialLineup") or block.get("startXI") or block.get("lineup"))
        bench = _flatten_players(block.get("substitutes") or block.get("bench"))
        if not starters:
            continue
        db.execute(
            "INSERT INTO lineups(match_id, team_id, kind, formation, starters, bench, source, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(match_id, team_id, kind) DO UPDATE SET formation=excluded.formation, "
            "starters=excluded.starters, bench=excluded.bench, source=excluded.source, updated_at=excluded.updated_at",
            (match["id"], team_id, "officielle", block.get("formation"), json.dumps(starters, ensure_ascii=False),
             json.dumps(bench, ensure_ascii=False), SOURCE, db.utcnow()))
        n += 1
    return n


def sync_all(progress=None, force: bool = False) -> dict:
    if not enabled():
        return {"ignoré": "pas de clé HIGHLIGHTLY_KEY"}
    total = {"matchs": 0}
    for i, comp in enumerate(LEAGUES, 1):
        if progress:
            progress(f"Highlightly : {comp}", i / (len(LEAGUES) + 1))
        try:
            total["matchs"] += sync_cup(comp, force=force)
        except Exception as exc:
            db.log_sync(SOURCE, "erreur", f"{comp} : {exc}")
    return total
