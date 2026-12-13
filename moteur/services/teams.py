"""Rapprochement des noms d'équipes entre sources.

Chaque source écrit les clubs différemment (« Man United », « Manchester
United FC », « Man Utd »...). On normalise les noms, on consulte une table
d'alias connue, puis on tente une similarité de chaînes limitée au même pays.
Chaque correspondance trouvée est mémorisée dans `team_aliases`.
"""
from __future__ import annotations

import re
import threading
from datetime import datetime
import unicodedata
from difflib import SequenceMatcher

from .. import db

# Mots sans valeur distinctive (formes juridiques, années de fondation...)
_STOP = {
    "fc", "cf", "afc", "ac", "as", "ss", "ssc", "sc", "sv", "vfl", "vfb", "tsg", "rc", "rcd", "ca", "cd",
    "ud", "sd", "ogc", "osc", "us", "fk", "sk", "bk", "club", "de", "del", "la", "le", "calcio", "1",
    "04", "05", "1846", "1848", "1899", "1900", "1901", "1907", "1909", "1910", "29", "98", "96", "e", "v",
    "and", "balompie", "futbol", "football", "sad", "cfc", "acf", "bc", "hsc", "aj", "sco",
    "stade", "racing", "olympique", "ol", "om",
}

# Variantes connues -> nom canonique (celui de football-data.co.uk)
_ALIASES_RAW = {
    # Angleterre
    "Manchester United": "Man United", "Man Utd": "Man United", "Manchester Utd": "Man United",
    "Manchester City": "Man City", "Nottingham Forest": "Nott'm Forest", "Nottingham": "Nott'm Forest",
    "Forest": "Nott'm Forest", "Wolverhampton Wanderers": "Wolves", "Wolverhampton": "Wolves",
    "Tottenham Hotspur": "Tottenham", "Spurs": "Tottenham", "Newcastle United": "Newcastle",
    "West Ham United": "West Ham", "Brighton & Hove Albion": "Brighton", "Brighton Hove": "Brighton",
    "Leeds United": "Leeds", "Leicester City": "Leicester", "Ipswich Town": "Ipswich", "Luton Town": "Luton",
    "AFC Bournemouth": "Bournemouth", "Sheffield Utd": "Sheffield United", "Sheffield Weds": "Sheffield Weds",
    "Hull City": "Hull", "Coventry City": "Coventry", "Sunderland AFC": "Sunderland",
    "Southampton FC": "Southampton", "Burnley FC": "Burnley", "Norwich City": "Norwich",
    "Middlesbrough FC": "Middlesbrough", "West Bromwich Albion": "West Brom", "Stoke City": "Stoke",
    # Espagne
    "Athletic Club": "Ath Bilbao", "Athletic Bilbao": "Ath Bilbao", "Bilbao": "Ath Bilbao",
    "Atletico Madrid": "Ath Madrid", "Atlético Madrid": "Ath Madrid", "Club Atletico de Madrid": "Ath Madrid",
    "Atletico": "Ath Madrid", "Real Sociedad": "Sociedad", "Real Sociedad de Futbol": "Sociedad",
    "Real Betis": "Betis", "Celta Vigo": "Celta", "RC Celta de Vigo": "Celta", "Celta de Vigo": "Celta",
    "Espanyol": "Espanol", "RCD Espanyol de Barcelona": "Espanol", "Rayo Vallecano": "Vallecano",
    "Rayo Vallecano de Madrid": "Vallecano", "Deportivo Alaves": "Alaves", "Deportivo Alavés": "Alaves",
    "Sevilla FC": "Sevilla", "Valencia CF": "Valencia", "Villarreal CF": "Villarreal", "Getafe CF": "Getafe",
    "Girona FC": "Girona", "CA Osasuna": "Osasuna", "RCD Mallorca": "Mallorca", "UD Las Palmas": "Las Palmas",
    "CD Leganes": "Leganes", "Real Valladolid": "Valladolid", "Real Valladolid CF": "Valladolid",
    "Levante UD": "Levante", "Elche CF": "Elche", "Real Oviedo": "Oviedo", "Deportivo La Coruna": "La Coruna",
    "RC Deportivo": "La Coruna", "Deportivo": "La Coruna", "Racing Santander": "Santander",
    "Racing de Santander": "Santander", "Real Racing Club de Santander": "Santander", "Real Racing Club": "Santander", "Malaga CF": "Malaga", "UD Almeria": "Almeria", "Cadiz CF": "Cadiz",
    "Granada CF": "Granada", "FC Barcelona": "Barcelona", "Barca": "Barcelona",
    # Italie
    "Internazionale": "Inter", "FC Internazionale Milano": "Inter", "Inter Milan": "Inter", "Inter Milano": "Inter",
    "AC Milan": "Milan", "AS Roma": "Roma", "SS Lazio": "Lazio", "SSC Napoli": "Napoli", "Hellas Verona": "Verona",
    "Hellas Verona FC": "Verona", "Juventus FC": "Juventus", "Atalanta BC": "Atalanta", "Bologna FC 1909": "Bologna",
    "ACF Fiorentina": "Fiorentina", "Torino FC": "Torino", "Udinese Calcio": "Udinese", "Genoa CFC": "Genoa",
    "Cagliari Calcio": "Cagliari", "US Lecce": "Lecce", "Parma Calcio 1913": "Parma", "Como 1907": "Como",
    "US Sassuolo Calcio": "Sassuolo", "US Cremonese": "Cremonese", "AC Pisa 1909": "Pisa", "Pisa SC": "Pisa",
    "Venezia FC": "Venezia", "AC Monza": "Monza", "Empoli FC": "Empoli", "US Salernitana 1919": "Salernitana",
    "Frosinone Calcio": "Frosinone",
    # Allemagne
    "FC Bayern Munchen": "Bayern Munich", "FC Bayern München": "Bayern Munich", "Bayern": "Bayern Munich",
    "Bayern Munchen": "Bayern Munich", "Borussia Dortmund": "Dortmund", "Bayer 04 Leverkusen": "Leverkusen",
    "Bayer Leverkusen": "Leverkusen", "Eintracht Frankfurt": "Ein Frankfurt", "Frankfurt": "Ein Frankfurt",
    "Borussia Monchengladbach": "M'gladbach", "Borussia Mönchengladbach": "M'gladbach", "Gladbach": "M'gladbach",
    "Monchengladbach": "M'gladbach", "1. FC Koln": "FC Koln", "1. FC Köln": "FC Koln", "Koeln": "FC Koln",
    "Koln": "FC Koln", "Cologne": "FC Koln", "1. FSV Mainz 05": "Mainz", "Mainz 05": "Mainz",
    "1. FC Union Berlin": "Union Berlin", "1. FC Heidenheim 1846": "Heidenheim", "FC St. Pauli 1910": "St Pauli",
    "FC St. Pauli": "St Pauli", "St. Pauli": "St Pauli", "TSG 1899 Hoffenheim": "Hoffenheim", "TSG Hoffenheim": "Hoffenheim",
    "FC Augsburg": "Augsburg", "SC Freiburg": "Freiburg", "VfB Stuttgart": "Stuttgart", "VfL Wolfsburg": "Wolfsburg",
    "SV Werder Bremen": "Werder Bremen", "Werder": "Werder Bremen", "RasenBallsport Leipzig": "RB Leipzig",
    "Leipzig": "RB Leipzig", "VfL Bochum 1848": "Bochum", "VfL Bochum": "Bochum", "Hamburger SV": "Hamburg",
    "Holstein Kiel": "Holstein Kiel", "SV Darmstadt 98": "Darmstadt", "FC Schalke 04": "Schalke 04",
    "Schalke": "Schalke 04", "SC Paderborn 07": "Paderborn", "SV 07 Elversberg": "Elversberg",
    # France
    "Paris Saint-Germain": "Paris SG", "Paris Saint Germain": "Paris SG", "PSG": "Paris SG",
    "Paris Saint-Germain FC": "Paris SG", "Olympique de Marseille": "Marseille", "Olympique Lyonnais": "Lyon",
    "Lille OSC": "Lille", "LOSC Lille": "Lille", "Stade Rennais FC 1901": "Rennes", "Stade Rennais": "Rennes",
    "OGC Nice": "Nice", "AS Monaco": "Monaco", "AS Monaco FC": "Monaco", "Racing Club de Lens": "Lens", "RC Lens": "Lens",
    "Stade Brestois 29": "Brest", "Stade Brestois": "Brest", "RC Strasbourg Alsace": "Strasbourg",
    "Strasbourg Alsace": "Strasbourg", "Toulouse FC": "Toulouse", "FC Nantes": "Nantes", "Stade de Reims": "Reims",
    "Montpellier HSC": "Montpellier", "Le Havre AC": "Le Havre", "AJ Auxerre": "Auxerre", "Angers SCO": "Angers",
    "FC Lorient": "Lorient", "FC Metz": "Metz", "AS Saint-Etienne": "St Etienne", "AS Saint-Étienne": "St Etienne",
    "Saint-Etienne": "St Etienne", "Saint Etienne": "St Etienne", "Clermont Foot 63": "Clermont", "ESTAC Troyes": "Troyes", "ES Troyes AC": "Troyes",
    "Le Mans FC": "Le Mans", "Paris FC": "Paris FC",
    # Noms courts de football-data.org / ClubElo
    "Atleti": "Ath Madrid", "Athletic": "Ath Bilbao", "Bremen": "Werder Bremen", "HSV": "Hamburg",
    "Man Utd.": "Man United", "Saint-Étienne": "St Etienne",
    "Brestois": "Brest", "Rennais": "Rennes", "Lyonnais": "Lyon", "Wolves FC": "Wolves", "Sheff Utd": "Sheffield United",
}

_lock = threading.RLock()
_ALIASES: dict[str, str] | None = None


def strip_accents(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text) if not unicodedata.combining(c))


def normalize(name: str) -> str:
    """« FC Bayern München » -> « bayern munchen »."""
    text = strip_accents(name or "").lower().replace("&", " and ").replace("'", "")
    text = re.sub(r"[^a-z0-9 ]+", " ", text)
    tokens = [t for t in text.split() if t not in _STOP]
    return " ".join(tokens) or text.strip()


def _aliases() -> dict[str, str]:
    global _ALIASES
    if _ALIASES is None:
        _ALIASES = {normalize(k): v for k, v in _ALIASES_RAW.items()}
    return _ALIASES


def _similarity(a: str, b: str) -> float:
    if not a or not b:
        return 0.0
    ratio = SequenceMatcher(None, a, b).ratio()
    ta, tb = set(a.split()), set(b.split())
    jacc = len(ta & tb) / max(len(ta | tb), 1)
    return max(ratio, jacc)


def _find_alias(norm: str, country: str) -> int | None:
    row = db.query_one("SELECT team_id FROM team_aliases WHERE alias_norm=? AND country=?", (norm, country))
    if row:
        return row["team_id"]
    row = db.query_one("SELECT team_id FROM team_aliases WHERE alias_norm=?", (norm,))
    return row["team_id"] if row else None


def _remember(norm: str, country: str, team_id: int, source: str) -> None:
    db.execute(
        "INSERT OR IGNORE INTO team_aliases(alias_norm, country, team_id, source) VALUES (?,?,?,?)",
        (norm, country or "", team_id, source),
    )


def resolve_team(name: str, country: str | None = None, *, source: str = "", create: bool = True,
                 full_name: str | None = None, crest: str | None = None) -> int | None:
    """Renvoie l'id de l'équipe correspondant à `name` (et la crée si besoin)."""
    if not name:
        return None
    country = country or ""
    norm = normalize(name)
    with _lock:
        team_id = _find_alias(norm, country)
        if team_id is None:
            canonical = _aliases().get(norm)
            if canonical:
                team_id = _find_alias(normalize(canonical), country)
                if team_id is None and create:
                    team_id = _create(canonical, country, full_name, crest)
                    _remember(normalize(canonical), country, team_id, "canonique")
        if team_id is None:
            # Similarité, limitée au même pays si on le connaît
            if country:
                rows = db.query("SELECT id, name, full_name FROM teams WHERE country=?", (country,))
            else:
                rows = db.query("SELECT id, name, full_name FROM teams")
            best, best_score = None, 0.0
            for row in rows:
                for cand in (row["name"], row["full_name"]):
                    if cand:
                        score = _similarity(norm, normalize(cand))
                        if score > best_score:
                            best, best_score = row["id"], score
            if best is not None and best_score >= 0.88:
                team_id = best
        if team_id is None:
            if not create:
                return None
            team_id = _create(name, country, full_name, crest)
        _remember(norm, country, team_id, source)
        if full_name or crest:
            db.execute(
                "UPDATE teams SET full_name=COALESCE(full_name, ?), crest=COALESCE(crest, ?) WHERE id=?",
                (full_name, crest, team_id),
            )
        return team_id


def _create(name: str, country: str, full_name: str | None, crest: str | None) -> int:
    existing = db.query_one("SELECT id FROM teams WHERE name=? AND country=?", (name, country))
    if existing:
        return existing["id"]
    return db.execute(
        "INSERT INTO teams(name, full_name, country, crest) VALUES (?,?,?,?)",
        (name, full_name, country, crest),
    )


COUNTRY_BY_COMP = {"PL": "England", "PD": "Spain", "SA": "Italy", "BL1": "Germany", "FL1": "France"}

# Derbys et grandes rivalités (pour le contexte du match)
DERBIES = [
    ("Arsenal", "Tottenham"), ("Liverpool", "Everton"), ("Man United", "Man City"), ("Man United", "Liverpool"),
    ("Chelsea", "Tottenham"), ("Chelsea", "Arsenal"), ("Newcastle", "Sunderland"), ("Aston Villa", "Wolves"),
    ("Real Madrid", "Barcelona"), ("Real Madrid", "Ath Madrid"), ("Sevilla", "Betis"), ("Barcelona", "Espanol"),
    ("Ath Bilbao", "Sociedad"), ("Valencia", "Villarreal"), ("Inter", "Milan"), ("Roma", "Lazio"),
    ("Juventus", "Torino"), ("Juventus", "Inter"), ("Genoa", "Sampdoria"), ("Napoli", "Roma"),
    ("Dortmund", "Schalke 04"), ("Bayern Munich", "Dortmund"), ("Hamburg", "St Pauli"), ("Hamburg", "Werder Bremen"),
    ("FC Koln", "M'gladbach"), ("Paris SG", "Marseille"), ("Lyon", "St Etienne"), ("Nice", "Monaco"),
    ("Lens", "Lille"), ("Nantes", "Rennes"), ("Paris SG", "Paris FC"), ("Lyon", "Marseille"),
]


def is_derby(home: str, away: str) -> bool:
    pair = {home, away}
    return any(pair == {a, b} for a, b in DERBIES)


# ---------------------------------------------------------------------------
# Doublons : fusion de deux fiches d'une même équipe
# ---------------------------------------------------------------------------
_MATCH_DATA_COLS = ["matchday", "stage", "fthg", "ftag", "hthg", "htag", "referee", "venue", "home_xg", "away_xg",
                    "hs", "aws", "hst", "ast", "hf", "af", "hc", "ac", "hy", "ay", "hr", "ar", "fdorg_id", "hl_id", "apif_id"]


def merge_teams(keep_id: int, drop_id: int) -> dict:
    """Fusionne `drop_id` dans `keep_id` (matchs, cotes, alias, joueurs, paris...)."""
    if keep_id == drop_id:
        raise ValueError("Choisissez deux équipes différentes.")
    keep = db.query_one("SELECT * FROM teams WHERE id=?", (keep_id,))
    drop = db.query_one("SELECT * FROM teams WHERE id=?", (drop_id,))
    if not keep or not drop:
        raise ValueError("Équipe introuvable.")
    moved = merged = 0
    with _lock, db.get_conn() as conn:
        rows = conn.execute("SELECT * FROM matches WHERE home_id=? OR away_id=?", (drop_id, drop_id)).fetchall()
        for m in rows:
            home = keep_id if m["home_id"] == drop_id else m["home_id"]
            away = keep_id if m["away_id"] == drop_id else m["away_id"]
            twin = conn.execute(
                "SELECT * FROM matches WHERE id<>? AND competition_id=? AND home_id=? AND away_id=? "
                "AND abs(julianday(utc_date)-julianday(?)) <= 4", (m["id"], m["competition_id"], home, away, m["utc_date"])).fetchone()
            if twin:
                # Le match existe déjà sous la bonne équipe : on complète puis on supprime le doublon
                fill = {c: m[c] for c in _MATCH_DATA_COLS if twin[c] is None and m[c] is not None}
                ids = {k: fill.pop(k) for k in ("fdorg_id", "hl_id", "apif_id") if k in fill}
                if m["status"] == "FINISHED" and twin["status"] != "FINISHED":
                    fill["status"] = "FINISHED"
                for tbl in ("odds", "lineups", "absences"):
                    conn.execute(f"UPDATE OR IGNORE {tbl} SET match_id=? WHERE match_id=?", (twin["id"], m["id"]))
                conn.execute("DELETE FROM odds WHERE match_id=?", (m["id"],))
                conn.execute("DELETE FROM lineups WHERE match_id=?", (m["id"],))
                conn.execute("DELETE FROM weather WHERE match_id=?", (m["id"],))
                conn.execute("DELETE FROM matches WHERE id=?", (m["id"],))
                if ids:
                    fill.update(ids)
                if fill:
                    sets = ", ".join(f"{k}=?" for k in fill)
                    conn.execute(f"UPDATE matches SET {sets} WHERE id=?", (*fill.values(), twin["id"]))
                merged += 1
            else:
                conn.execute("UPDATE matches SET home_id=?, away_id=? WHERE id=?", (home, away, m["id"]))
                moved += 1
        for tbl, col in (("absences", "team_id"), ("lineups", "team_id"), ("players", "team_id"), ("player_stats", "team_id")):
            conn.execute(f"UPDATE OR IGNORE {tbl} SET {col}=? WHERE {col}=?", (keep_id, drop_id))
        conn.execute("UPDATE OR IGNORE elo SET team_id=? WHERE team_id=?", (keep_id, drop_id))
        conn.execute("DELETE FROM elo WHERE team_id=?", (drop_id,))
        conn.execute("UPDATE OR IGNORE team_aliases SET team_id=? WHERE team_id=?", (keep_id, drop_id))
        conn.execute("DELETE FROM team_aliases WHERE team_id=?", (drop_id,))
        for col in ("fdorg_id", "hl_id", "apif_id", "crest", "full_name", "venue", "city", "lat", "lon"):
            if keep[col] is None and drop[col] is not None:
                conn.execute(f"UPDATE teams SET {col}=? WHERE id=?", (drop[col], keep_id))
        conn.execute("DELETE FROM teams WHERE id=?", (drop_id,))
        conn.execute("INSERT OR REPLACE INTO team_aliases(alias_norm, country, team_id, source) VALUES (?,?,?,?)",
                     (normalize(drop["name"]), drop["country"] or "", keep_id, "fusion"))
    return {"matchs_déplacés": moved, "doublons_fusionnés": merged}


def possible_duplicates() -> list[dict]:
    """Paires d'équipes probablement identiques.

    Indice fiable : deux « équipes » différentes qui affrontent le même
    adversaire, dans la même compétition, à 2 jours d'intervalle. Un vrai club
    ne joue pas deux fois le même week-end contre le même adversaire.
    """
    rows = db.query("SELECT competition_id, home_id, away_id, utc_date FROM matches "
                    "WHERE utc_date >= date('now', '-420 days')")
    seen: dict[tuple, list] = {}
    for m in rows:
        day = m["utc_date"][:10]
        for team, opp in ((m["home_id"], m["away_id"]), (m["away_id"], m["home_id"])):
            seen.setdefault((m["competition_id"], opp), []).append((day, team))
    overlap: dict[tuple, int] = {}
    for items in seen.values():
        items.sort()
        for i, (d1, t1) in enumerate(items):
            for d2, t2 in items[i + 1:i + 4]:
                if t1 != t2 and abs((datetime.fromisoformat(d2) - datetime.fromisoformat(d1)).days) <= 2:
                    key = tuple(sorted((t1, t2)))
                    overlap[key] = overlap.get(key, 0) + 1
    names = {t["id"]: t for t in db.query("SELECT id, name, full_name, country FROM teams")}
    out = []
    for (a, b), n in overlap.items():
        if n >= 2 and a in names and b in names:
            out.append({"a": names[a], "b": names[b], "evidence": n,
                        "score": round(_similarity(normalize(names[a]["name"]), normalize(names[b]["name"])), 2)})
    return sorted(out, key=lambda p: (-p["evidence"], -p["score"]))
