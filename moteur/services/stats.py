"""Calculs à partir des matchs stockés : classements, forme, stats d'équipe, H2H, contexte."""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta, timezone

from .. import db
from .store import current_season
from .teams import is_derby

CUP_COMPS = ("CL", "EL", "ECL")
# Places européennes / relégation (approximatif, varie selon les saisons)
ZONES = {
    "PL": {"europe": 4, "relegation": 3}, "PD": {"europe": 4, "relegation": 3}, "SA": {"europe": 4, "relegation": 3},
    "BL1": {"europe": 4, "relegation": 2}, "FL1": {"europe": 3, "relegation": 2},
}


def _team_names() -> dict[int, dict]:
    return {t["id"]: t for t in db.query("SELECT id, name, crest, country FROM teams")}


def finished_matches(competition_id: str | None = None, season: str | None = None, team_id: int | None = None,
                     before: str | None = None, limit: int | None = None) -> list[dict]:
    sql = "SELECT * FROM matches WHERE status='FINISHED' AND fthg IS NOT NULL"
    params: list = []
    if competition_id:
        sql += " AND competition_id=?"
        params.append(competition_id)
    if season:
        sql += " AND season=?"
        params.append(season)
    if team_id:
        sql += " AND (home_id=? OR away_id=?)"
        params += [team_id, team_id]
    if before:
        sql += " AND utc_date < ?"
        params.append(before)
    sql += " ORDER BY utc_date DESC"
    if limit:
        sql += f" LIMIT {int(limit)}"
    return db.query(sql, params)


def _result_for(m: dict, team_id: int) -> str:
    gf, ga = (m["fthg"], m["ftag"]) if m["home_id"] == team_id else (m["ftag"], m["fthg"])
    return "V" if gf > ga else ("N" if gf == ga else "D")


def standings(competition_id: str, season: str | None = None, venue: str = "all", last_n: int | None = None) -> list[dict]:
    """Classement calculé localement. venue : all / home / away. last_n : forme sur N matchs."""
    season = season or current_season()
    matches = finished_matches(competition_id, season)
    names = _team_names()
    table: dict[int, dict] = {}
    per_team: dict[int, list] = defaultdict(list)
    for m in matches:  # du plus récent au plus ancien
        per_team[m["home_id"]].append(("home", m))
        per_team[m["away_id"]].append(("away", m))
    # Équipes sans match encore joué (début de saison)
    for row in db.query("SELECT DISTINCT home_id AS t FROM matches WHERE competition_id=? AND season=? "
                        "UNION SELECT DISTINCT away_id FROM matches WHERE competition_id=? AND season=?",
                        (competition_id, season, competition_id, season)):
        per_team.setdefault(row["t"], [])
    for tid, games in per_team.items():
        if venue != "all":
            games = [g for g in games if g[0] == venue]
        if last_n:
            games = games[:last_n]
        r = {"team_id": tid, "team": names.get(tid, {}).get("name", "?"), "crest": names.get(tid, {}).get("crest"),
             "played": 0, "won": 0, "drawn": 0, "lost": 0, "gf": 0, "ga": 0, "xgf": 0.0, "xga": 0.0, "xg_n": 0,
             "points": 0, "form": []}
        for side, m in games:
            gf, ga = (m["fthg"], m["ftag"]) if side == "home" else (m["ftag"], m["fthg"])
            xf, xa = (m["home_xg"], m["away_xg"]) if side == "home" else (m["away_xg"], m["home_xg"])
            r["played"] += 1
            r["gf"] += gf
            r["ga"] += ga
            if xf is not None and xa is not None:
                r["xgf"] += xf
                r["xga"] += xa
                r["xg_n"] += 1
            if gf > ga:
                r["won"] += 1
                r["points"] += 3
            elif gf == ga:
                r["drawn"] += 1
                r["points"] += 1
            else:
                r["lost"] += 1
            if len(r["form"]) < 5:
                r["form"].append("V" if gf > ga else ("N" if gf == ga else "D"))
        r["gd"] = r["gf"] - r["ga"]
        r["xgf"] = round(r["xgf"], 2) if r["xg_n"] else None
        r["xga"] = round(r["xga"], 2) if r["xg_n"] else None
        r["ppg"] = round(r["points"] / r["played"], 2) if r["played"] else 0
        table[tid] = r
    rows = sorted(table.values(), key=lambda r: (-r["points"], -r["gd"], -r["gf"], r["team"]))
    for i, r in enumerate(rows, 1):
        r["rank"] = i
        r.pop("xg_n", None)
    return rows


def team_season_stats(team_id: int, season: str | None = None, competition_id: str | None = None,
                      last_n: int | None = None) -> dict:
    """Moyennes et pourcentages utiles aux paris (buts, xG, tirs, corners, BTTS, Over...)."""
    season = season or current_season()
    matches = finished_matches(competition_id, season, team_id)
    if last_n:
        matches = matches[:last_n]
    out = {"matches": len(matches)}
    if not matches:
        return out
    acc = defaultdict(float)
    cnt = defaultdict(int)
    for m in matches:
        home = m["home_id"] == team_id
        pairs = {
            "goals_for": m["fthg"] if home else m["ftag"], "goals_against": m["ftag"] if home else m["fthg"],
            "xg_for": m["home_xg"] if home else m["away_xg"], "xg_against": m["away_xg"] if home else m["home_xg"],
            "shots_for": m["hs"] if home else m["aws"], "shots_against": m["aws"] if home else m["hs"],
            "sot_for": m["hst"] if home else m["ast"], "sot_against": m["ast"] if home else m["hst"],
            "corners_for": m["hc"] if home else m["ac"], "corners_against": m["ac"] if home else m["hc"],
            "fouls": m["hf"] if home else m["af"], "yellow": m["hy"] if home else m["ay"],
            "red": m["hr"] if home else m["ar"],
            "ht_goals_for": m["hthg"] if home else m["htag"], "ht_goals_against": m["htag"] if home else m["hthg"],
        }
        for k, v in pairs.items():
            if v is not None:
                acc[k] += v
                cnt[k] += 1
        total = m["fthg"] + m["ftag"]
        gf, ga = pairs["goals_for"], pairs["goals_against"]
        flags = {"clean_sheet": ga == 0, "failed_to_score": gf == 0, "btts": gf > 0 and ga > 0,
                 "over15": total > 1.5, "over25": total > 2.5, "over35": total > 3.5,
                 "win": gf > ga, "draw": gf == ga, "loss": gf < ga}
        for k, v in flags.items():
            acc[k] += 1 if v else 0
            cnt[k] += 1
    for k in acc:
        if cnt[k]:
            val = acc[k] / cnt[k]
            out[k] = round(val * 100, 1) if k in ("clean_sheet", "failed_to_score", "btts", "over15", "over25",
                                                     "over35", "win", "draw", "loss") else round(val, 2)
    out["points_per_game"] = round((acc["win"] * 3 + acc["draw"]) / len(matches), 2)
    return out


def streaks(team_id: int) -> dict:
    """Séries en cours toutes compétitions confondues."""
    matches = finished_matches(team_id=team_id, limit=40)
    res = {"victoires": 0, "invaincu": 0, "défaites": 0, "sans_victoire": 0, "clean_sheets": 0, "marque": 0,
           "over25": 0, "btts": 0}
    done = set()
    for m in matches:
        r = _result_for(m, team_id)
        home = m["home_id"] == team_id
        gf, ga = (m["fthg"], m["ftag"]) if home else (m["ftag"], m["fthg"])
        checks = {"victoires": r == "V", "invaincu": r != "D", "défaites": r == "D", "sans_victoire": r != "V",
                  "clean_sheets": ga == 0, "marque": gf > 0, "over25": gf + ga > 2, "btts": gf > 0 and ga > 0}
        for k, ok in checks.items():
            if k in done:
                continue
            if ok:
                res[k] += 1
            else:
                done.add(k)
        if len(done) == len(checks):
            break
    return res


def form(team_id: int, n: int = 10, before: str | None = None) -> list[dict]:
    names = _team_names()
    out = []
    for m in finished_matches(team_id=team_id, before=before, limit=n):
        home = m["home_id"] == team_id
        opp = m["away_id"] if home else m["home_id"]
        out.append({
            "match_id": m["id"], "date": m["utc_date"], "competition": m["competition_id"], "home": home,
            "opponent": names.get(opp, {}).get("name", "?"), "opponent_id": opp,
            "gf": m["fthg"] if home else m["ftag"], "ga": m["ftag"] if home else m["fthg"],
            "xgf": m["home_xg"] if home else m["away_xg"], "xga": m["away_xg"] if home else m["home_xg"],
            "result": _result_for(m, team_id),
        })
    return out


def h2h(home_id: int, away_id: int, n: int = 10) -> dict:
    rows = db.query(
        "SELECT * FROM matches WHERE status='FINISHED' AND fthg IS NOT NULL AND "
        "((home_id=? AND away_id=?) OR (home_id=? AND away_id=?)) ORDER BY utc_date DESC LIMIT ?",
        (home_id, away_id, away_id, home_id, n))
    names = _team_names()
    summary = {"home_wins": 0, "draws": 0, "away_wins": 0, "goals_avg": 0.0, "btts": 0, "over25": 0}
    out = []
    for m in rows:
        winner = m["home_id"] if m["fthg"] > m["ftag"] else (m["away_id"] if m["ftag"] > m["fthg"] else None)
        if winner == home_id:
            summary["home_wins"] += 1
        elif winner == away_id:
            summary["away_wins"] += 1
        else:
            summary["draws"] += 1
        summary["goals_avg"] += m["fthg"] + m["ftag"]
        summary["btts"] += 1 if m["fthg"] and m["ftag"] else 0
        summary["over25"] += 1 if m["fthg"] + m["ftag"] > 2 else 0
        out.append({"match_id": m["id"], "date": m["utc_date"], "competition": m["competition_id"],
                    "home": names.get(m["home_id"], {}).get("name"), "away": names.get(m["away_id"], {}).get("name"),
                    "fthg": m["fthg"], "ftag": m["ftag"], "hthg": m["hthg"], "htag": m["htag"]})
    if rows:
        summary["goals_avg"] = round(summary["goals_avg"] / len(rows), 2)
    summary["n"] = len(rows)
    return {"summary": summary, "matches": out}


def _rest_days(team_id: int, kickoff: str) -> tuple[float | None, dict | None]:
    prev = db.query_one(
        "SELECT * FROM matches WHERE (home_id=? OR away_id=?) AND utc_date < ? AND status IN ('FINISHED','LIVE') "
        "ORDER BY utc_date DESC LIMIT 1", (team_id, team_id, kickoff))
    if not prev:
        return None, None
    delta = datetime.fromisoformat(kickoff) - datetime.fromisoformat(prev["utc_date"])
    return round(delta.total_seconds() / 86400, 1), prev


def _next_match(team_id: int, kickoff: str) -> dict | None:
    return db.query_one(
        "SELECT * FROM matches WHERE (home_id=? OR away_id=?) AND utc_date > ? ORDER BY utc_date LIMIT 1",
        (team_id, team_id, kickoff))


def stakes(competition_id: str, team_id: int, season: str) -> str | None:
    """Résumé de l'enjeu au classement (titre, Europe, maintien)."""
    if competition_id not in ZONES:
        return None
    table = standings(competition_id, season)
    if not table:
        return None
    n = len(table)
    total_games = (n - 1) * 2
    row = next((r for r in table if r["team_id"] == team_id), None)
    if not row:
        return None
    remaining = max(total_games - row["played"], 0)
    max_gain = remaining * 3
    leader = table[0]["points"]
    z = ZONES[competition_id]
    europe_pts = table[z["europe"] - 1]["points"] if n >= z["europe"] else 0
    safe_rank = n - z["relegation"]
    safe_pts = table[safe_rank - 1]["points"] if n >= safe_rank else 0
    parts = []
    if leader - row["points"] <= 6 and row["rank"] <= 4:
        parts.append("course au titre" if row["rank"] > 1 else "leader")
    if row["rank"] > z["europe"] and europe_pts - row["points"] <= 6 and row["rank"] <= z["europe"] + 6:
        parts.append(f"à {europe_pts - row['points']} pt(s) de l'Europe")
    if row["rank"] > safe_rank:
        parts.append(f"zone rouge (à {safe_pts - row['points']} pt(s) du maintien)")
    elif row["points"] - (table[safe_rank]["points"] if n > safe_rank else 0) <= 4 and row["rank"] > n // 2:
        parts.append("lutte pour le maintien")
    if remaining and not parts and leader - row["points"] > max_gain:
        parts.append("ventre mou")
    return (f"{row['rank']}er" if row["rank"] == 1 else f"{row['rank']}e") + " — " + (", ".join(parts) if parts else "milieu de tableau") + f" ({remaining} matchs restants)"


def match_context(match: dict) -> dict:
    names = _team_names()
    home, away = names.get(match["home_id"], {}), names.get(match["away_id"], {})
    ctx: dict = {"derby": is_derby(home.get("name", ""), away.get("name", ""))}
    for side, tid in (("home", match["home_id"]), ("away", match["away_id"])):
        rest, prev = _rest_days(tid, match["utc_date"])
        nxt = _next_match(tid, match["utc_date"])
        warnings = []
        if rest is not None and rest < 3.5:
            warnings.append(f"seulement {rest} jours de repos")
        if prev and prev["competition_id"] in CUP_COMPS and rest is not None and rest <= 4.5:
            warnings.append(f"a joué en coupe d'Europe il y a {rest} j")
        if nxt and nxt["competition_id"] in CUP_COMPS and match["competition_id"] not in CUP_COMPS:
            gap = (datetime.fromisoformat(nxt["utc_date"]) - datetime.fromisoformat(match["utc_date"])).days
            if gap <= 4:
                warnings.append(f"match européen dans {gap} j (risque de turnover)")
        ctx[side] = {
            "rest_days": rest,
            "previous": {"date": prev["utc_date"], "competition": prev["competition_id"]} if prev else None,
            "next": {"date": nxt["utc_date"], "competition": nxt["competition_id"]} if nxt else None,
            "stakes": stakes(match["competition_id"], tid, match["season"]),
            "warnings": warnings,
        }
    return ctx


def upcoming(days: int = 7, competition_id: str | None = None, start: str | None = None) -> list[dict]:
    now = datetime.now(timezone.utc)
    lo = start or (now - timedelta(hours=3)).isoformat()
    hi = (datetime.fromisoformat(lo) + timedelta(days=days)).isoformat()
    sql = ("SELECT m.*, th.name AS home, ta.name AS away, th.crest AS home_crest, ta.crest AS away_crest "
           "FROM matches m JOIN teams th ON th.id=m.home_id JOIN teams ta ON ta.id=m.away_id "
           "WHERE m.utc_date BETWEEN ? AND ?")
    params: list = [lo, hi]
    if competition_id:
        sql += " AND m.competition_id=?"
        params.append(competition_id)
    return db.query(sql + " ORDER BY m.utc_date", params)
