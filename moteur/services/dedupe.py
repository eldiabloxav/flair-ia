"""Fusion automatique des matchs en double.

Deux sources peuvent nommer différemment un même club (« CSKA Sofia » / « PFC CSKA Sofia »,
« Red Star Belgrade » / « FK Crvena Zvezda »). Le robot crée alors deux matchs pour la même
rencontre. Indice sûr : dans une même compétition, le même jour, une équipe ne peut pas
jouer deux matchs. Si deux matchs partagent une équipe (même place, domicile ou extérieur)
à moins de 6 heures d'écart, les deux adversaires sont le même club : on les fusionne.
"""
from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path

from .. import db
from .teams import _similarity, merge_teams, normalize

PLACEHOLDER = re.compile(r"\b(tbd|tba|winner|vainqueur|loser|perdant|qualifi)", re.I)


def _dt(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def _score(m: dict, data: Path | None) -> tuple:
    """Quel match garder : celui qui a déjà des pronostics figés, puis le plus de cotes, puis un identifiant API-Football."""
    frozen = bool(data and (data / "predictions" / str(m["id"])).exists())
    n_odds = (db.query_one("SELECT COUNT(*) AS n FROM odds WHERE match_id=?", (m["id"],)) or {"n": 0})["n"]
    return (frozen, n_odds, m["apif_id"] is not None, -m["id"])


def find_pairs(days_back: int = 30) -> list[tuple[dict, dict, str]]:
    rows = db.query("SELECT m.id, m.competition_id, m.utc_date, m.home_id, m.away_id, m.apif_id, h.name AS hn, a.name AS an, "
                    "h.country AS hc, a.country AS ac FROM matches m JOIN teams h ON h.id=m.home_id JOIN teams a ON a.id=m.away_id "
                    f"WHERE m.utc_date >= date('now', '-{int(days_back)} days') ORDER BY m.competition_id, m.utc_date")
    pairs, used = [], set()
    for i, x in enumerate(rows):
        for y in rows[i + 1:i + 40]:
            if y["competition_id"] != x["competition_id"]:
                break
            if x["id"] in used or y["id"] in used or abs((_dt(y["utc_date"]) - _dt(x["utc_date"])).total_seconds()) > 6 * 3600:
                continue
            if x["home_id"] == y["home_id"] and x["away_id"] != y["away_id"]:
                side = "away"
            elif x["away_id"] == y["away_id"] and x["home_id"] != y["home_id"]:
                side = "home"
            elif x["home_id"] != y["home_id"] and x["away_id"] != y["away_id"] and abs((_dt(y["utc_date"]) - _dt(x["utc_date"])).total_seconds()) <= 3600 \
                    and _alike(x["hn"], y["hn"]) and _alike(x["an"], y["an"]):
                side = "both"   # les deux clubs ont un autre nom : on exige des noms proches
            else:
                continue
            if side == "both":
                pairs.append((x, y, "home"))
                pairs.append((x, y, "away"))
                used |= {x["id"], y["id"]}
                continue
            names = (x[side[0] + "n"], y[side[0] + "n"])
            countries = {x[side[0] + "c"] or "", y[side[0] + "c"] or ""} - {""}
            if any(PLACEHOLDER.search(n or "") for n in names) or len(countries) > 1:
                continue
            pairs.append((x, y, side))
            used |= {x["id"], y["id"]}
    return pairs


def _alike(a: str, b: str) -> bool:
    na, nb = normalize(a or ""), normalize(b or "")
    if not na or not nb:
        return False
    short, long_ = sorted((na, nb), key=len)
    return (len(short) >= 4 and short in long_) or _similarity(na, nb) >= 0.75


def auto_merge(data: Path | None = None, rounds: int = 5) -> list[str]:
    done = []
    for _ in range(rounds):
        pairs = find_pairs()
        if not pairs:
            break
        done += _merge(pairs, data)
    return done


def _merge(pairs, data) -> list[str]:
    done = []
    for x, y, side in pairs:
        keep, drop = (x, y) if _score(x, data) >= _score(y, data) else (y, x)
        col = side + "_id"
        try:
            merge_teams(keep[col], drop[col])
            done.append(f"{drop[side[0] + 'n']} → {keep[side[0] + 'n']}")
        except Exception as exc:  # une fusion ratée ne bloque jamais le robot
            done.append(f"échec {drop[side[0] + 'n']} : {exc}")
    return done
