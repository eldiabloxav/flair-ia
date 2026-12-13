"""Écriture des matchs et des cotes : fusion des données venant de plusieurs sources."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from .. import db

# Colonnes qu'une source peut renseigner sur un match
MATCH_FIELDS = [
    "matchday", "stage", "status", "fthg", "ftag", "hthg", "htag", "referee", "venue",
    "home_xg", "away_xg", "hs", "aws", "hst", "ast", "hf", "af", "hc", "ac", "hy", "ay", "hr", "ar",
    "fdorg_id", "hl_id", "apif_id",
]

# Priorité de statut : une source « terminé » l'emporte sur « programmé »
_STATUS_RANK = {"CANCELLED": 0, "SCHEDULED": 1, "TIMED": 1, "POSTPONED": 2, "SUSPENDED": 2, "LIVE": 3,
                "IN_PLAY": 3, "PAUSED": 3, "FINISHED": 4, "AWARDED": 4}


def season_of(dt: datetime) -> str:
    """Saison européenne : août 2026 -> « 2026-27 »."""
    start = dt.year if dt.month >= 7 else dt.year - 1
    return f"{start}-{str(start + 1)[-2:]}"


def current_season() -> str:
    return season_of(datetime.now(timezone.utc))


def find_match(competition_id: str | None, home_id: int, away_id: int, utc_date: str, *,
               fdorg_id: int | None = None, hl_id: int | None = None, apif_id: int | None = None,
               tolerance_days: int = 3) -> dict | None:
    for col, val in (("fdorg_id", fdorg_id), ("hl_id", hl_id), ("apif_id", apif_id)):
        if val:
            row = db.query_one(f"SELECT * FROM matches WHERE {col}=?", (val,))
            if row:
                return row
    dt = datetime.fromisoformat(utc_date.replace("Z", "+00:00"))
    lo = (dt - timedelta(days=tolerance_days)).isoformat()
    hi = (dt + timedelta(days=tolerance_days)).isoformat()
    sql = "SELECT * FROM matches WHERE home_id=? AND away_id=? AND utc_date BETWEEN ? AND ?"
    params: list = [home_id, away_id, lo, hi]
    if competition_id:
        sql += " AND competition_id=?"
        params.append(competition_id)
    return db.query_one(sql + " ORDER BY abs(julianday(utc_date)-julianday(?)) LIMIT 1", (*params, dt.isoformat()))


def upsert_match(competition_id: str, home_id: int, away_id: int, utc_date: str, source: str,
                 *, keep_date: bool = False, **fields) -> int:
    """Crée ou complète un match. Renvoie son id.

    `keep_date=True` : la source connaît mal l'heure (ex. CSV) ; on garde celle
    déjà enregistrée par une source plus précise.
    """
    dt = datetime.fromisoformat(utc_date.replace("Z", "+00:00")).astimezone(timezone.utc)
    iso = dt.replace(microsecond=0).isoformat()
    existing = find_match(competition_id, home_id, away_id, iso, fdorg_id=fields.get("fdorg_id"),
                          hl_id=fields.get("hl_id"), apif_id=fields.get("apif_id"))
    clean = {k: v for k, v in fields.items() if k in MATCH_FIELDS and v is not None and v != ""}
    now = db.utcnow()
    if existing:
        updates = dict(clean)
        if "status" in updates:
            old_rank = _STATUS_RANK.get(existing["status"], 1)
            new_rank = _STATUS_RANK.get(updates["status"], 1)
            # Un report peut remplacer « programmé », et « terminé » ne recule jamais
            if new_rank < old_rank and not (existing["status"] in ("LIVE", "IN_PLAY") and new_rank == 2):
                updates.pop("status")
        if not keep_date:
            updates["time_tbc"] = 0  # cette source connaît l'heure exacte
            if iso != existing["utc_date"]:
                updates["utc_date"] = iso
                updates["season"] = season_of(dt)
        srcs = set(filter(None, (existing.get("sources") or "").split(",")))
        srcs.add(source)
        updates["sources"] = ",".join(sorted(srcs))
        updates["updated_at"] = now
        sets = ", ".join(f"{k}=?" for k in updates)
        try:
            db.execute(f"UPDATE matches SET {sets} WHERE id=?", (*updates.values(), existing["id"]))
        except Exception:
            # Collision d'identité (même affiche, même jour) : on retente sans la date
            updates.pop("utc_date", None)
            updates.pop("season", None)
            sets = ", ".join(f"{k}=?" for k in updates)
            db.execute(f"UPDATE matches SET {sets} WHERE id=?", (*updates.values(), existing["id"]))
        return existing["id"]

    cols = ["competition_id", "season", "utc_date", "home_id", "away_id", "sources", "updated_at", *clean.keys()]
    vals = [competition_id, season_of(dt), iso, home_id, away_id, source, now, *clean.values()]
    if "status" not in clean:
        cols.append("status")
        vals.append("FINISHED" if clean.get("fthg") is not None else "SCHEDULED")
    placeholders = ",".join("?" * len(cols))
    return db.execute(f"INSERT INTO matches({','.join(cols)}) VALUES ({placeholders})", vals)


def add_odds(rows: list[tuple]) -> int:
    """rows : (match_id, bookmaker, market, selection, line, price, kind, fetched_at, source)."""
    good = [r for r in rows if r[5] and r[5] > 1.0]
    if not good:
        return 0
    with db.get_conn() as conn:
        conn.executemany(
            "INSERT OR REPLACE INTO odds(match_id, bookmaker, market, selection, line, price, kind, fetched_at, source) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            good,
        )
    return len(good)
