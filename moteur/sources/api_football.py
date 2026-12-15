"""API-Football (api-sports.io) — source OPTIONNELLE, utile seulement avec l'offre Pro.

Attention : l'offre gratuite ne donne accès qu'aux saisons 2022 à 2024. Pour
la saison en cours (blessés, suspendus, buteurs/passeurs avec tirs, minutes
et cartons), il faut l'offre Pro (19 $/mois, 7 500 requêtes/jour).
"""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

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
    """Absents ACTUELS par équipe.

    L'API renvoie une ligne par joueur ET par match de la saison : un joueur blessé 15 matchs apparaît 15 fois,
    et des joueurs guéris depuis longtemps restent dans la liste. On ne garde donc, pour chaque équipe, que la
    liste du match le plus récent (ou à venir) qu'elle mentionne, sans doublon, et seulement si elle date
    de moins de 3 semaines."""
    items = _get("/injuries", {"league": LEAGUE_IDS[comp], "season": season_year}, ttl=180, force=force)
    now = db.utcnow()
    cutoff = (datetime.now(timezone.utc) - timedelta(days=21)).isoformat()[:10]
    by_team: dict[int, dict] = {}
    for it in items:
        p, t, fx = it.get("player") or {}, it.get("team") or {}, it.get("fixture") or {}
        tid = _team(t, comp)
        if not tid or not p.get("name"):
            continue
        day = (fx.get("date") or "")[:10]
        cur = by_team.setdefault(tid, {"day": "", "players": {}})
        if day > cur["day"]:
            cur["day"], cur["players"] = day, {}
        if day == cur["day"]:
            cur["players"][p["name"]] = p
    n = 0
    for tid, cur in by_team.items():
        # On remplace les absences automatiques de l'équipe (pas les saisies manuelles)
        db.execute("UPDATE absences SET active=0 WHERE team_id=? AND source=?", (tid, SOURCE))
        if cur["day"] < cutoff:
            continue
        for name, p in cur["players"].items():
            reason = p.get("reason") or ""
            kind = "Suspension" if any(w in reason.lower() for w in ("suspen", "card", "red", "yellow")) else KIND.get(p.get("type"), "Blessure")
            db.execute(
                "INSERT INTO absences(team_id, player_name, kind, detail, since, active, source, updated_at) VALUES (?,?,?,?,?,1,?,?)",
                (tid, name, kind, reason, cur["day"], SOURCE, now))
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


# ------------------------------------------------------------------ calendrier, cotes, compositions
BETS = {1: "1X2", 5: "OU", 8: "BTTS"}           # Match Winner, Goals Over/Under, Both Teams Score
SEL_1X2 = {"Home": "H", "Draw": "D", "Away": "A"}


def sync_fixtures(comp: str, season_year: int, days: int = 3, force: bool = False) -> int:
    """Associe les matchs à venir à leur identifiant API-Football (nécessaire pour les cotes et les compos)."""
    today = datetime.now(timezone.utc).date()
    items = _get("/fixtures", {"league": LEAGUE_IDS[comp], "season": season_year, "from": today.isoformat(),
                               "to": (today + timedelta(days=days)).isoformat(), "timezone": "UTC"}, ttl=180, force=force)
    n = 0
    for it in items:
        fx, teams = it.get("fixture") or {}, it.get("teams") or {}
        hid, aid = _team(teams.get("home") or {}, comp), _team(teams.get("away") or {}, comp)
        if not (hid and aid and fx.get("id") and fx.get("date")):
            continue
        m = store.find_match(comp, hid, aid, fx["date"], apif_id=fx["id"])
        if m:
            db.execute("UPDATE matches SET apif_id=? WHERE id=? AND (apif_id IS NULL OR apif_id=?)", (fx["id"], m["id"], fx["id"]))
        else:
            store.upsert_match(comp, hid, aid, fx["date"], SOURCE, apif_id=fx["id"], status="SCHEDULED")
        n += 1
    return n


def sync_odds(comp: str, season_year: int, days: int = 3, force: bool = False) -> int:
    """Cotes d'avant-match (1/N/2, plus/moins de buts, les deux marquent) de nombreux bookmakers."""
    today = datetime.now(timezone.utc).date()
    now = db.utcnow()
    rows = []
    for d in range(days):
        page, pages = 1, 1
        while page <= pages and page <= 5:
            data = fetch(SOURCE, f"{BASE}/odds", params={"league": LEAGUE_IDS[comp], "season": season_year,
                                                         "date": (today + timedelta(days=d)).isoformat(), "page": page},
                         ttl_minutes=60, force=force, headers={"x-apisports-key": settings.api_football_key},
                         budget=settings.api_football_daily_budget, remaining_header="x-ratelimit-requests-remaining")
            pages = ((data or {}).get("paging") or {}).get("total") or 1
            for it in (data or {}).get("response", []):
                fid = (it.get("fixture") or {}).get("id")
                m = db.query_one("SELECT id FROM matches WHERE apif_id=?", (fid,)) if fid else None
                if not m:
                    continue
                for bk in it.get("bookmakers") or []:
                    book = bk.get("name") or "?"
                    for bet in bk.get("bets") or []:
                        market = BETS.get(bet.get("id"))
                        for v in bet.get("values") or [] if market else []:
                            try:
                                price = float(v.get("odd"))
                            except (TypeError, ValueError):
                                continue
                            val = str(v.get("value", ""))
                            if market == "1X2" and val in SEL_1X2:
                                rows.append((m["id"], book, "1X2", SEL_1X2[val], 0, price, "live", now, SOURCE))
                            elif market == "OU" and val.split(" ")[0] in ("Over", "Under"):
                                try:
                                    line = float(val.split(" ")[1])
                                except (IndexError, ValueError):
                                    continue
                                rows.append((m["id"], book, "OU", "O" if val.startswith("Over") else "U", line, price, "live", now, SOURCE))
                            elif market == "BTTS" and val in ("Yes", "No"):
                                rows.append((m["id"], book, "BTTS", "Y" if val == "Yes" else "N", 0, price, "live", now, SOURCE))
            page += 1
    return store.add_odds(rows)


def sync_lineups(force: bool = False) -> int:
    """Compositions officielles des matchs qui commencent dans moins de 90 minutes."""
    now = datetime.now(timezone.utc)
    matches = db.query("SELECT id, apif_id, home_id, away_id FROM matches WHERE apif_id IS NOT NULL AND utc_date BETWEEN ? AND ?",
                       ((now - timedelta(minutes=15)).isoformat(), (now + timedelta(minutes=90)).isoformat()))
    n = 0
    for m in matches:
        items = _get("/fixtures/lineups", {"fixture": m["apif_id"]}, ttl=10, force=force)
        for it in items:
            tid = db.query_one("SELECT id FROM teams WHERE apif_id=?", ((it.get("team") or {}).get("id"),))
            team_id = tid["id"] if tid else None
            if team_id not in (m["home_id"], m["away_id"]):
                continue
            pl = lambda xs: [{"name": (x.get("player") or {}).get("name"), "number": (x.get("player") or {}).get("number"),  # noqa: E731
                              "position": (x.get("player") or {}).get("pos")} for x in xs or []]
            starters = pl(it.get("startXI"))
            if not starters:
                continue
            db.execute(
                "INSERT INTO lineups(match_id, team_id, kind, formation, starters, bench, source, updated_at) VALUES (?,?,?,?,?,?,?,?) "
                "ON CONFLICT(match_id, team_id, kind) DO UPDATE SET formation=excluded.formation, starters=excluded.starters, "
                "bench=excluded.bench, source=excluded.source, updated_at=excluded.updated_at",
                (m["id"], team_id, "officielle", it.get("formation"), json.dumps(starters, ensure_ascii=False),
                 json.dumps(pl(it.get("substitutes")), ensure_ascii=False), SOURCE, db.utcnow()))
            n += 1
    return n


# ------------------------------------------------------------------ classements et transferts
LEAGUE_COMPS = ("PL", "PD", "SA", "BL1", "FL1")


def sync_standings(comp: str, season_year: int, season: str, force: bool = False) -> int:
    """Classement officiel (toutes les 6 h) : rang, points, forme, domicile/extérieur, qualification."""
    items = _get("/standings", {"league": LEAGUE_IDS[comp], "season": season_year}, ttl=360, force=force)
    groups = ((items[0] if items else {}).get("league") or {}).get("standings") or []
    tables = []
    for grp in groups:
        rows = []
        for r in grp:
            t = r.get("team") or {}
            side = lambda k: {"j": (r.get(k) or {}).get("played"), "g": (r.get(k) or {}).get("win"), "n": (r.get(k) or {}).get("draw"),  # noqa: E731
                              "p": (r.get(k) or {}).get("lose"), "bp": ((r.get(k) or {}).get("goals") or {}).get("for"),
                              "bc": ((r.get(k) or {}).get("goals") or {}).get("against")}
            rows.append({"rang": r.get("rank"), "equipe": t.get("name"), "logo": t.get("logo"), "apif": t.get("id"),
                         "pts": r.get("points"), "diff": r.get("goalsDiff"), "forme": r.get("form") or "",
                         "info": r.get("description") or "", "groupe": r.get("group") or "",
                         **side("all"), "dom": side("home"), "ext": side("away")})
            if comp in LEAGUE_COMPS and t.get("id"):
                db.execute("INSERT INTO transfer_sync(team_apif, team_name, competition_id) VALUES (?,?,?) "
                           "ON CONFLICT(team_apif) DO UPDATE SET team_name=excluded.team_name, competition_id=excluded.competition_id",
                           (t["id"], t.get("name"), comp))
        if rows:
            tables.append({"nom": rows[0]["groupe"], "lignes": rows})
    if not tables:
        return 0
    db.execute("INSERT INTO league_tables(competition_id, season, data, source, updated_at) VALUES (?,?,?,?,?) "
               "ON CONFLICT(competition_id, season) DO UPDATE SET data=excluded.data, source=excluded.source, updated_at=excluded.updated_at",
               (comp, season, json.dumps(tables, ensure_ascii=False), SOURCE, db.utcnow()))
    return sum(len(t["lignes"]) for t in tables)


def sync_transfers(max_teams: int = 25, force: bool = False) -> int:
    """Transferts des clubs des 5 grands championnats : chaque club est relu une fois par jour,
    par petits lots pour ménager le quota. Seuls les transferts des 12 derniers mois sont gardés."""
    cutoff_sync = (datetime.now(timezone.utc) - timedelta(hours=22)).isoformat()
    teams = db.query("SELECT team_apif, team_name FROM transfer_sync WHERE fetched_at IS NULL OR fetched_at < ? "
                     "ORDER BY COALESCE(fetched_at, '') LIMIT ?", (cutoff_sync, max_teams))
    keep_from = (datetime.now(timezone.utc) - timedelta(days=365)).date().isoformat()
    now, n = db.utcnow(), 0
    for t in teams:
        items = _get("/transfers", {"team": t["team_apif"]}, ttl=1320, force=force)
        for it in items:
            p = it.get("player") or {}
            for tr in it.get("transfers") or []:
                day = (tr.get("date") or "")[:10]
                tin, tout = ((tr.get("teams") or {}).get("in") or {}), ((tr.get("teams") or {}).get("out") or {})
                if not p.get("name") or day < keep_from or day > now[:10]:
                    continue
                db.execute(
                    "INSERT INTO transfers(player_apif, player_name, date, type, in_apif, in_name, in_logo, out_apif, out_name, out_logo, updated_at) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(player_name, date, in_name, out_name) DO UPDATE SET type=excluded.type, "
                    "in_logo=excluded.in_logo, out_logo=excluded.out_logo, updated_at=excluded.updated_at",
                    (p.get("id"), p["name"], day, tr.get("type"), tin.get("id"), tin.get("name"), tin.get("logo"),
                     tout.get("id"), tout.get("name"), tout.get("logo"), now))
                n += 1
        db.execute("UPDATE transfer_sync SET fetched_at=? WHERE team_apif=?", (now, t["team_apif"]))
    db.execute("DELETE FROM transfers WHERE date < ?", (keep_from,))
    return n


def sync_all(progress=None, force: bool = False) -> dict:
    if not enabled():
        return {"ignoré": "pas de clé API_FOOTBALL_KEY"}
    season = store.current_season()
    year = int(season[:4])
    total = {"absences": 0, "joueurs": 0, "matchs liés": 0, "cotes": 0, "compos": 0, "classements": 0, "transferts": 0}
    for i, comp in enumerate(LEAGUE_IDS, 1):
        if progress:
            progress(f"API-Football : {comp}", i / (len(LEAGUE_IDS) + 1))
        try:
            total["classements"] += sync_standings(comp, year, season, force)
        except PlanRestricted as exc:
            db.log_sync(SOURCE, "erreur", str(exc))
            return {"erreur": str(exc)}
        except Exception as exc:
            db.log_sync(SOURCE, "erreur", f"classement {comp} : {exc}")
        try:
            total["absences"] += sync_injuries(comp, year, force)
            for ep in ("topscorers", "topassists", "topyellowcards"):
                total["joueurs"] += sync_top(comp, year, season, ep, force)
            total["matchs liés"] += sync_fixtures(comp, year, force=force)
            total["cotes"] += sync_odds(comp, year, force=force)
        except PlanRestricted as exc:
            db.log_sync(SOURCE, "erreur", str(exc))
            return {"erreur": str(exc)}
        except Exception as exc:
            db.log_sync(SOURCE, "erreur", f"{comp} : {exc}")
    try:
        total["transferts"] = sync_transfers(force=force)
    except Exception as exc:
        db.log_sync(SOURCE, "erreur", f"transferts : {exc}")
    try:
        total["compos"] = sync_lineups(force)
    except Exception as exc:
        db.log_sync(SOURCE, "erreur", f"compositions : {exc}")
    return total
