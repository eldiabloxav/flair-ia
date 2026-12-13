"""football-data.co.uk : fichiers CSV gratuits, sans clé.

Pour les 5 grands championnats : résultats, mi-temps, arbitre (Angleterre),
xG équipe (depuis 2026-27), tirs, corners, fautes, cartons, et les cotes de
plusieurs bookmakers (ouverture et clôture). Le fichier `fixtures.csv` donne
les matchs des prochains jours avec leurs cotes.
"""
from __future__ import annotations

import csv
import io
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from .. import db
from ..services import store
from ..services.teams import COUNTRY_BY_COMP, resolve_team
from .http import fetch

SOURCE = "football-data.co.uk"
BASE = "https://www.football-data.co.uk"
DIV_BY_COMP = {"PL": "E0", "PD": "SP1", "SA": "I1", "BL1": "D1", "FL1": "F1"}
COMP_BY_DIV = {v: k for k, v in DIV_BY_COMP.items()}
LONDON = ZoneInfo("Europe/London")  # les heures du site sont à l'heure britannique

BOOKMAKERS = {
    "B365": "Bet365", "PS": "Pinnacle", "P": "Pinnacle", "BW": "Bwin", "IW": "Interwetten", "WH": "William Hill",
    "VC": "VC Bet", "BFD": "Betfred", "BV": "BetVictor", "PP": "Paddy Power", "SKB": "Sky Bet",
    "BFE": "Betfair Exchange", "LB": "Ladbrokes", "Max": "Meilleure cote", "Avg": "Moyenne marché",
}
# Pour l'historique on garde un jeu réduit (taille de la base raisonnable)
HISTORY_BOOKS = {"B365", "PS", "P", "Max", "Avg", "BFE"}


def season_code(season: str) -> str:
    """« 2026-27 » -> « 2627 »."""
    start = int(season[:4])
    return f"{str(start)[-2:]}{str(start + 1)[-2:]}"


def _f(row: dict, key: str) -> float | None:
    val = (row.get(key) or "").strip()
    try:
        return float(val) if val else None
    except ValueError:
        return None


def _i(row: dict, key: str) -> int | None:
    val = _f(row, key)
    return int(val) if val is not None else None


def _parse_dt(row: dict) -> datetime | None:
    date_s = (row.get("Date") or "").strip()
    if not date_s:
        return None
    for fmt in ("%d/%m/%Y", "%d/%m/%y"):
        try:
            d = datetime.strptime(date_s, fmt)
            break
        except ValueError:
            continue
    else:
        return None
    time_s = (row.get("Time") or "").strip() or "15:00"
    try:
        hh, mm = (int(x) for x in time_s.split(":")[:2])
    except ValueError:
        hh, mm = 15, 0
    return d.replace(hour=hh, minute=mm, tzinfo=LONDON).astimezone(timezone.utc)


def _odds_rows(row: dict, match_id: int, kind_suffix: str, kind: str, stamp: str, books: set[str] | None) -> list[tuple]:
    out: list[tuple] = []
    for code, label in BOOKMAKERS.items():
        if books is not None and code not in books:
            continue
        # 1X2 : B365H / B365CH
        for sel in ("H", "D", "A"):
            price = _f(row, f"{code}{kind_suffix}{sel}")
            if price:
                out.append((match_id, label, "1X2", sel, 0.0, price, kind, stamp, SOURCE))
        # Over/Under 2.5 : B365>2.5 / B365C>2.5 ; Pinnacle est noté « P »
        for sel, sym in (("O", ">"), ("U", "<")):
            price = _f(row, f"{code}{kind_suffix}{sym}2.5")
            if price:
                out.append((match_id, label, "OU", sel, 2.5, price, kind, stamp, SOURCE))
        # Handicap asiatique : ligne AHh / AHCh (côté domicile)
        line = _f(row, "AHCh" if kind_suffix == "C" else "AHh")
        if line is not None:
            for sel in ("H", "A"):
                price = _f(row, f"{code}{kind_suffix}AH{sel}")
                if price:
                    out.append((match_id, label, "AH", sel, line, price, kind, stamp, SOURCE))
    return out


def import_rows(text: str, *, only_comp: str | None = None, history: bool = False, snapshot: bool = False) -> dict:
    """Importe le contenu d'un CSV. Renvoie un petit bilan."""
    reader = csv.DictReader(io.StringIO(text.lstrip("﻿")))
    n_matches = n_odds = 0
    now = db.utcnow()
    for row in reader:
        div = (row.get("Div") or "").strip()
        comp = COMP_BY_DIV.get(div)
        if comp is None or (only_comp and comp != only_comp):
            continue
        dt = _parse_dt(row)
        home, away = (row.get("HomeTeam") or "").strip(), (row.get("AwayTeam") or "").strip()
        if not dt or not home or not away:
            continue
        country = COUNTRY_BY_COMP[comp]
        hid = resolve_team(home, country, source=SOURCE)
        aid = resolve_team(away, country, source=SOURCE)
        fthg, ftag = _i(row, "FTHG"), _i(row, "FTAG")
        fields = dict(
            fthg=fthg, ftag=ftag, hthg=_i(row, "HTHG"), htag=_i(row, "HTAG"),
            referee=(row.get("Referee") or "").strip() or None,
            home_xg=_f(row, "HxG"), away_xg=_f(row, "AxG"),
            hs=_i(row, "HS"), aws=_i(row, "AS"), hst=_i(row, "HST"), ast=_i(row, "AST"),
            hf=_i(row, "HF"), af=_i(row, "AF"), hc=_i(row, "HC"), ac=_i(row, "AC"),
            hy=_i(row, "HY"), ay=_i(row, "AY"), hr=_i(row, "HR"), ar=_i(row, "AR"),
        )
        if fthg is not None and ftag is not None:
            fields["status"] = "FINISHED"
        mid = store.upsert_match(comp, hid, aid, dt.isoformat(), SOURCE, keep_date=False, **fields)
        n_matches += 1
        books = HISTORY_BOOKS if history else None
        kick = dt.replace(microsecond=0).isoformat()
        rows = []
        if snapshot:
            # Matchs à venir : on garde un instantané daté (mouvements de cotes)
            rows += _odds_rows(row, mid, "", "live", now, books)
        else:
            rows += _odds_rows(row, mid, "", "open", kick, books)
            rows += _odds_rows(row, mid, "C", "close", kick, books)
        n_odds += store.add_odds(rows)
    return {"matchs": n_matches, "cotes": n_odds}


def sync_season(comp: str, season: str, *, current: bool, force: bool = False) -> dict:
    div = DIV_BY_COMP[comp]
    url = f"{BASE}/mmz4281/{season_code(season)}/{div}.csv"
    # Saisons terminées : cache d'un mois ; saison en cours : 6 heures
    text = fetch(SOURCE, url, as_json=False, ttl_minutes=360 if current else 60 * 24 * 30, force=force, timeout=60)
    if "<html" in text[:200].lower():
        return {"matchs": 0, "cotes": 0}
    return import_rows(text, only_comp=comp, history=not current)


def sync_fixtures(force: bool = False) -> dict:
    text = fetch(SOURCE, f"{BASE}/fixtures.csv", as_json=False, ttl_minutes=120, force=force, timeout=60)
    return import_rows(text, snapshot=True)


def sync_all(seasons: list[str], progress=None, force: bool = False) -> dict:
    total = {"matchs": 0, "cotes": 0}
    current = store.current_season()
    steps = [(c, s) for s in seasons for c in DIV_BY_COMP]
    for i, (comp, season) in enumerate(steps, 1):
        if progress:
            progress(f"football-data.co.uk : {comp} {season}", i / (len(steps) + 1))
        try:
            res = sync_season(comp, season, current=(season == current), force=force)
            for k in total:
                total[k] += res[k]
        except Exception as exc:  # une saison manquante ne bloque pas les autres
            db.log_sync(SOURCE, "erreur", f"{comp} {season} : {exc}")
    try:
        res = sync_fixtures(force=force)
        for k in total:
            total[k] += res[k]
    except Exception as exc:
        db.log_sync(SOURCE, "erreur", f"fixtures.csv : {exc}")
    return total
