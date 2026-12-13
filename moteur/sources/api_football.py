"""API-Football (api-sports.io) — source OPTIONNELLE, utile seulement avec l'offre Pro.

Attention : l'offre gratuite ne donne accès qu'aux saisons 2022 à 2024. Pour
la saison en cours (blessés, suspendus, buteurs/passeurs avec tirs, minutes
et cartons), il faut l'offre Pro (19 $/mois, 7 500 requêtes/jour).
"""
from __future__ import annotations

from .. import db
from ..config import settings
from ..services import store
from ..services.teams import COUNTRY_BY_COMP, resolve_team
from .http import SourceError, fetch

SOURCE = "api-football"
BASE = "https://v3.football.api-sports.io"
LEAGUE_IDS = {"PL": 39, "PD": 140, "SA": 135, "BL1": 78, "FL1": 61, "CL": 2, "EL": 3, "ECL": 848}
KIND = {"Missing Fixture": "Blessure", "Questionable": "Incertain"}


class PlanRestricted(SourceError):
    pass


def enabled() -> bool:
    return bool(settings.api_football_key)


def _get(path: str, params: dict, ttl: float = 180, force: bool = False) -> list:
    data = fetch(SOURCE, f"{BASE}{path}", params=params, ttl_minutes=ttl, force=force,
                 headers={"x-apisports-key": settings.api_football_key},
                 budget=settings.api_football_daily_budget, remaining_header="x-ratelimit-requests-remaining")
    errors = data.get("errors") if isinstance(data, dict) else None
    if errors:
        text = str(errors)
        if "plan" in text.lower() or "season" in text.lower():
            raise PlanRestricted("API-Football : votre offre ne couvre pas la saison en cours "
                                 "(l'offre gratuite s'arrête à 2024). Offre Pro nécessaire.")
        raise SourceError(f"API-Football : {text}")
    return data.get("response", []) if isinstance(data, dict) else []


def _team(t: dict, comp: str) -> int | None:
    if not t.get("name"):
        return None
    row = db.query_one("SELECT id FROM teams WHERE apif_id=?", (t.get("id"),)) if t.get("id") else None
    if row:
        return row["id"]
    tid = resolve_team(t["name"], COUNTRY_BY_COMP.get(comp), source=SOURCE, crest=t.get("logo"))
    db.execute("UPDATE teams SET apif_id=COALESCE(apif_id, ?) WHERE id=?", (t.get("id"), tid))
    return tid


def sync_injuries(comp: str, season_year: int, force: bool = False) -> int:
    items = _get("/injuries", {"league": LEAGUE_IDS[comp], "season": season_year}, ttl=180, force=force)
    now = db.utcnow()
    teams_seen = set()
    n = 0
    for it in items:
        p, t, fx = it.get("player") or {}, it.get("team") or {}, it.get("fixture") or {}
        tid = _team(t, comp)
        if not tid or not p.get("name"):
            continue
        if tid not in teams_seen:
            # On remplace les absences automatiques de l'équipe (pas les saisies manuelles)
            db.execute("UPDATE absences SET active=0 WHERE team_id=? AND source=?", (tid, SOURCE))
            teams_seen.add(tid)
        reason = p.get("reason") or ""
        kind = "Suspension" if any(w in reason.lower() for w in ("suspen", "card", "red", "yellow")) else KIND.get(p.get("type"), "Blessure")
        db.execute(
            "INSERT INTO absences(team_id, player_name, kind, detail, since, active, source, updated_at) VALUES (?,?,?,?,?,1,?,?)",
            (tid, p["name"], kind, reason, (fx.get("date") or "")[:10], SOURCE, now))
        n += 1
    return n


def sync_top(comp: str, season_year: int, season: str, endpoint: str, force: bool = False) -> int:
    items = _get(f"/players/{endpoint}", {"league": LEAGUE_IDS[comp], "season": season_year}, ttl=360, force=force)
    now = db.utcnow()
    n = 0
    for it in items:
        p = it.get("player") or {}
        st = (it.get("statistics") or [{}])[0]
        tid = _team(st.get("team") or {}, comp)
        row = db.query_one("SELECT id FROM players WHERE apif_id=?", (p.get("id"),))
        pid = row["id"] if row else db.execute(
            "INSERT INTO players(name, team_id, nationality, apif_id) VALUES (?,?,?,?)",
            (p.get("name"), tid, p.get("nationality"), p.get("id")))
        g, games, shots, cards, pen = (st.get(k) or {} for k in ("goals", "games", "shots", "cards", "penalty"))
        db.execute(
            "INSERT INTO player_stats(player_id, competition_id, season, team_id, matches, minutes, goals, assists, penalties, "
            "shots, shots_on, yellow, red, source, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(player_id, competition_id, season) DO UPDATE SET team_id=excluded.team_id, matches=excluded.matches, "
            "minutes=excluded.minutes, goals=excluded.goals, assists=excluded.assists, penalties=excluded.penalties, "
            "shots=excluded.shots, shots_on=excluded.shots_on, yellow=excluded.yellow, red=excluded.red, "
            "source=excluded.source, updated_at=excluded.updated_at",
            (pid, comp, season, tid, games.get("appearences"), games.get("minutes"), g.get("total") or 0,
             g.get("assists") or 0, pen.get("scored") or 0, shots.get("total"), shots.get("on"),
             cards.get("yellow"), cards.get("red"), SOURCE, now))
        n += 1
    return n


def sync_all(progress=None, force: bool = False) -> dict:
    if not enabled():
        return {"ignoré": "pas de clé API_FOOTBALL_KEY"}
    season = store.current_season()
    year = int(season[:4])
    total = {"absences": 0, "joueurs": 0}
    for i, comp in enumerate(LEAGUE_IDS, 1):
        if progress:
            progress(f"API-Football : {comp}", i / (len(LEAGUE_IDS) + 1))
        try:
            total["absences"] += sync_injuries(comp, year, force)
            for ep in ("topscorers", "topassists", "topyellowcards"):
                total["joueurs"] += sync_top(comp, year, season, ep, force)
        except PlanRestricted as exc:
            db.log_sync(SOURCE, "erreur", str(exc))
            return {"erreur": str(exc)}
        except Exception as exc:
            db.log_sync(SOURCE, "erreur", f"{comp} : {exc}")
    return total
