"""football-data.org (API v4) : calendrier complet, statuts, journées, Ligue des champions.

Offre gratuite : 10 requêtes/minute, 12 compétitions dont les 5 grands
championnats et la Ligue des champions. Scores en léger différé. Pas
d'Europa League ni de Conference League, pas de compositions.
"""
from __future__ import annotations

from datetime import datetime

from .. import db
from ..config import settings
from ..services import store
from ..services.teams import COUNTRY_BY_COMP, resolve_team
from .http import SourceError, fetch

SOURCE = "football-data.org"
BASE = "https://api.football-data.org/v4"
COMPETITIONS = ["PL", "PD", "SA", "BL1", "FL1", "CL"]

_STATUS = {"TIMED": "SCHEDULED", "SCHEDULED": "SCHEDULED", "IN_PLAY": "LIVE", "PAUSED": "LIVE", "LIVE": "LIVE",
           "FINISHED": "FINISHED", "AWARDED": "FINISHED", "POSTPONED": "POSTPONED", "SUSPENDED": "POSTPONED",
           "CANCELLED": "CANCELLED"}


def enabled() -> bool:
    return bool(settings.football_data_org_key)


def _get(path: str, params: dict | None = None, ttl: float = 30, force: bool = False):
    return fetch(SOURCE, f"{BASE}{path}", params=params, ttl_minutes=ttl, force=force,
                 headers={"X-Auth-Token": settings.football_data_org_key},
                 remaining_header="X-Requests-Available-Minute", budget=5000)


def _team_id(team: dict, country: str) -> int | None:
    if not team or not team.get("name"):
        return None
    if team.get("id"):
        row = db.query_one("SELECT id FROM teams WHERE fdorg_id=?", (team["id"],))
        if row:
            return row["id"]
    tid = None
    for cand in (team.get("shortName"), team.get("name")):
        if cand:
            tid = resolve_team(cand, country, source=SOURCE, create=False)
            if tid:
                break
    if tid is None:
        tid = resolve_team(team.get("shortName") or team["name"], country, source=SOURCE,
                           full_name=team.get("name"), crest=team.get("crest"))
    else:
        resolve_team(team["name"], country, source=SOURCE, create=False)  # mémorise l'alias long
    db.execute("UPDATE teams SET fdorg_id=COALESCE(fdorg_id, ?), crest=COALESCE(crest, ?), full_name=COALESCE(full_name, ?) "
               "WHERE id=?", (team.get("id"), team.get("crest"), team.get("name"), tid))
    return tid


def sync_teams(comp: str, season_year: int, force: bool = False) -> dict[int, str]:
    """Charge les équipes (stade, pays). Renvoie {fdorg_id: pays}."""
    data = _get(f"/competitions/{comp}/teams", {"season": season_year}, ttl=60 * 24 * 7, force=force)
    countries: dict[int, str] = {}
    for team in data.get("teams", []):
        country = COUNTRY_BY_COMP.get(comp) or (team.get("area") or {}).get("name") or ""
        countries[team.get("id")] = country
        tid = _team_id(team, country)
        if tid:
            db.execute("UPDATE teams SET venue=COALESCE(?, venue), country=CASE WHEN country='' THEN ? ELSE country END "
                       "WHERE id=?", (team.get("venue"), country, tid))
            address = team.get("address") or ""
            if address and not db.query_one("SELECT city FROM teams WHERE id=? AND city IS NOT NULL", (tid,)):
                db.execute("UPDATE teams SET city=? WHERE id=?", (address, tid))
    return countries


def sync_matches(comp: str, season_year: int, countries: dict[int, str], force: bool = False) -> int:
    data = _get(f"/competitions/{comp}/matches", {"season": season_year}, ttl=30, force=force)
    n = 0
    for m in data.get("matches", []):
        home, away = m.get("homeTeam") or {}, m.get("awayTeam") or {}
        if not home.get("name") or not away.get("name"):
            continue  # tirage pas encore effectué
        hc = COUNTRY_BY_COMP.get(comp) or countries.get(home.get("id"), "")
        ac = COUNTRY_BY_COMP.get(comp) or countries.get(away.get("id"), "")
        hid, aid = _team_id(home, hc), _team_id(away, ac)
        if not hid or not aid:
            continue
        score = m.get("score") or {}
        ft, ht = score.get("fullTime") or {}, score.get("halfTime") or {}
        status = _STATUS.get(m.get("status", ""), "SCHEDULED")
        ref = next((r.get("name") for r in m.get("referees") or [] if r.get("type") in (None, "REFEREE")), None)
        fields = dict(status=status, matchday=m.get("matchday"), stage=m.get("stage"), fdorg_id=m.get("id"),
                      referee=ref, venue=m.get("venue"))
        if status in ("FINISHED", "LIVE"):
            fields.update(fthg=ft.get("home"), ftag=ft.get("away"), hthg=ht.get("home"), htag=ht.get("away"))
        store.upsert_match(comp, hid, aid, m["utcDate"], SOURCE, **fields)
        n += 1
    return n


def sync_scorers(comp: str, season_year: int, season: str, countries: dict[int, str], force: bool = False) -> int:
    try:
        data = _get(f"/competitions/{comp}/scorers", {"season": season_year, "limit": 100}, ttl=360, force=force)
    except SourceError as exc:
        if exc.status == 403:  # non inclus dans l'offre
            return 0
        raise
    n = 0
    now = db.utcnow()
    for s in data.get("scorers", []):
        p, team = s.get("player") or {}, s.get("team") or {}
        country = COUNTRY_BY_COMP.get(comp) or countries.get(team.get("id"), "")
        tid = _team_id(team, country)
        row = db.query_one("SELECT id FROM players WHERE fdorg_id=?", (p.get("id"),))
        if row:
            pid = row["id"]
            db.execute("UPDATE players SET team_id=?, position=COALESCE(?, position) WHERE id=?",
                       (tid, p.get("section") or p.get("position"), pid))
        else:
            pid = db.execute(
                "INSERT INTO players(name, team_id, position, nationality, birth_date, fdorg_id) VALUES (?,?,?,?,?,?)",
                (p.get("name"), tid, p.get("section") or p.get("position"), p.get("nationality"),
                 p.get("dateOfBirth"), p.get("id")))
        db.execute(
            "INSERT INTO player_stats(player_id, competition_id, season, team_id, matches, goals, assists, penalties, source, updated_at) "
            "VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(player_id, competition_id, season) DO UPDATE SET "
            "team_id=excluded.team_id, matches=excluded.matches, goals=excluded.goals, assists=excluded.assists, "
            "penalties=excluded.penalties, source=excluded.source, updated_at=excluded.updated_at",
            (pid, comp, season, tid, s.get("playedMatches"), s.get("goals") or 0, s.get("assists") or 0,
             s.get("penalties") or 0, SOURCE, now))
        n += 1
    return n


def sync_all(progress=None, force: bool = False) -> dict:
    if not enabled():
        return {"ignoré": "pas de clé FOOTBALL_DATA_ORG_KEY"}
    season = store.current_season()
    year = int(season[:4])
    total = {"matchs": 0, "buteurs": 0}
    for i, comp in enumerate(COMPETITIONS, 1):
        if progress:
            progress(f"football-data.org : {comp}", i / (len(COMPETITIONS) + 1))
        try:
            countries = sync_teams(comp, year, force=force)
            total["matchs"] += sync_matches(comp, year, countries, force=force)
            total["buteurs"] += sync_scorers(comp, year, season, countries, force=force)
        except Exception as exc:
            db.log_sync(SOURCE, "erreur", f"{comp} : {exc}")
    return total


def season_year_of(date_iso: str) -> int:
    return int(store.season_of(datetime.fromisoformat(date_iso))[:4])
