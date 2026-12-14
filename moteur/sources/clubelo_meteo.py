"""ClubElo (classement Elo de tous les clubs européens) et Open-Meteo (météo).

Deux sources gratuites, sans clé ni inscription.
"""
from __future__ import annotations

import csv
import io
from datetime import datetime, timezone

from .. import db
from ..services.teams import resolve_team
from .http import fetch

ELO_COUNTRY = {"ENG": "England", "ESP": "Spain", "ITA": "Italy", "GER": "Germany", "FRA": "France"}

# Ville de chaque club (pour la météo) — complétée automatiquement si absente
TEAM_CITY = {
    "Arsenal": "London", "Chelsea": "London", "Tottenham": "London", "West Ham": "London", "Fulham": "London",
    "Crystal Palace": "London", "Brentford": "London", "Man United": "Manchester", "Man City": "Manchester",
    "Liverpool": "Liverpool", "Everton": "Liverpool", "Newcastle": "Newcastle upon Tyne", "Aston Villa": "Birmingham",
    "Wolves": "Wolverhampton", "Brighton": "Brighton", "Bournemouth": "Bournemouth", "Nott'm Forest": "Nottingham",
    "Leeds": "Leeds", "Sunderland": "Sunderland", "Burnley": "Burnley", "Hull": "Kingston upon Hull",
    "Coventry": "Coventry", "Leicester": "Leicester", "Southampton": "Southampton", "Ipswich": "Ipswich",
    "Luton": "Luton", "Sheffield United": "Sheffield",
    "Real Madrid": "Madrid", "Ath Madrid": "Madrid", "Getafe": "Getafe", "Vallecano": "Madrid", "Leganes": "Leganes",
    "Barcelona": "Barcelona", "Espanol": "Cornella de Llobregat", "Girona": "Girona", "Valencia": "Valencia",
    "Levante": "Valencia", "Villarreal": "Villarreal", "Sevilla": "Sevilla", "Betis": "Sevilla", "Cadiz": "Cadiz",
    "Ath Bilbao": "Bilbao", "Sociedad": "San Sebastian", "Alaves": "Vitoria-Gasteiz", "Osasuna": "Pamplona",
    "Celta": "Vigo", "Mallorca": "Palma", "Las Palmas": "Las Palmas de Gran Canaria", "Valladolid": "Valladolid",
    "Elche": "Elche", "Oviedo": "Oviedo", "Almeria": "Almeria", "Granada": "Granada", "La Coruna": "A Coruna",
    "Malaga": "Malaga", "Santander": "Santander",
    "Inter": "Milan", "Milan": "Milan", "Juventus": "Turin", "Torino": "Turin", "Roma": "Rome", "Lazio": "Rome",
    "Napoli": "Naples", "Atalanta": "Bergamo", "Bologna": "Bologna", "Fiorentina": "Florence", "Udinese": "Udine",
    "Genoa": "Genoa", "Cagliari": "Cagliari", "Lecce": "Lecce", "Parma": "Parma", "Como": "Como",
    "Sassuolo": "Reggio Emilia", "Cremonese": "Cremona", "Pisa": "Pisa", "Verona": "Verona", "Venezia": "Venice",
    "Monza": "Monza", "Empoli": "Empoli", "Salernitana": "Salerno", "Frosinone": "Frosinone",
    "Bayern Munich": "Munich", "Dortmund": "Dortmund", "Leverkusen": "Leverkusen", "Ein Frankfurt": "Frankfurt am Main",
    "M'gladbach": "Moenchengladbach", "FC Koln": "Cologne", "Mainz": "Mainz", "Union Berlin": "Berlin",
    "Heidenheim": "Heidenheim an der Brenz", "St Pauli": "Hamburg", "Hamburg": "Hamburg", "Hoffenheim": "Sinsheim",
    "Augsburg": "Augsburg", "Freiburg": "Freiburg im Breisgau", "Stuttgart": "Stuttgart", "Wolfsburg": "Wolfsburg",
    "Werder Bremen": "Bremen", "RB Leipzig": "Leipzig", "Bochum": "Bochum", "Holstein Kiel": "Kiel",
    "Darmstadt": "Darmstadt", "Schalke 04": "Gelsenkirchen", "Paderborn": "Paderborn", "Elversberg": "Spiesen-Elversberg",
    "Paris SG": "Paris", "Paris FC": "Paris", "Marseille": "Marseille", "Lyon": "Lyon", "Lille": "Lille",
    "Rennes": "Rennes", "Nice": "Nice", "Monaco": "Monaco", "Lens": "Lens", "Brest": "Brest",
    "Strasbourg": "Strasbourg", "Toulouse": "Toulouse", "Nantes": "Nantes", "Le Havre": "Le Havre",
    "Auxerre": "Auxerre", "Angers": "Angers", "Lorient": "Lorient", "Metz": "Metz", "St Etienne": "Saint-Etienne",
    "Reims": "Reims", "Montpellier": "Montpellier", "Clermont": "Clermont-Ferrand", "Troyes": "Troyes", "Le Mans": "Le Mans",
}

WEATHER_CODES = {
    0: "Ciel dégagé", 1: "Plutôt dégagé", 2: "Partiellement nuageux", 3: "Couvert", 45: "Brouillard", 48: "Brouillard givrant",
    51: "Bruine légère", 53: "Bruine", 55: "Bruine forte", 61: "Pluie faible", 63: "Pluie", 65: "Forte pluie",
    66: "Pluie verglaçante", 67: "Pluie verglaçante forte", 71: "Neige faible", 73: "Neige", 75: "Forte neige",
    77: "Grésil", 80: "Averses", 81: "Averses", 82: "Fortes averses", 85: "Averses de neige", 86: "Fortes averses de neige",
    95: "Orage", 96: "Orage avec grêle", 99: "Orage violent",
}


def sync_clubelo(force: bool = False) -> int:
    """Charge le classement Elo du jour pour tous les clubs connus."""
    today = datetime.now(timezone.utc).date().isoformat()
    text = fetch("clubelo", f"http://api.clubelo.com/{today}", as_json=False, ttl_minutes=60 * 12, force=force, timeout=90)
    n = 0
    rows = []
    for row in csv.DictReader(io.StringIO(text)):
        country = ELO_COUNTRY.get(row.get("Country", ""))
        name = row.get("Club", "")
        try:
            rating = float(row.get("Elo", ""))
        except ValueError:
            continue
        # On ne crée pas d'équipe : on enrichit seulement celles déjà connues
        tid = resolve_team(name, country, source="clubelo", create=False)
        if tid is None and not country:
            continue
        if tid:
            rows.append((tid, today, rating, "clubelo"))
            n += 1
    with db.get_conn() as conn:
        conn.executemany("INSERT OR REPLACE INTO elo(team_id, date, rating, source) VALUES (?,?,?,?)", rows)
    return n


def team_coords(team_id: int) -> tuple[float, float] | None:
    team = db.query_one("SELECT name, country, lat, lon FROM teams WHERE id=?", (team_id,))
    if not team:
        return None
    if team["lat"] is not None and team["lon"] is not None:
        return team["lat"], team["lon"]
    city = TEAM_CITY.get(team["name"]) or team["name"]
    data = fetch("open-meteo", "https://geocoding-api.open-meteo.com/v1/search",
                 params={"name": city, "count": 1, "language": "fr", "format": "json"}, ttl_minutes=60 * 24 * 90)
    results = (data or {}).get("results") or []
    if not results:
        return None
    lat, lon = results[0]["latitude"], results[0]["longitude"]
    db.execute("UPDATE teams SET lat=?, lon=?, city=COALESCE(city, ?) WHERE id=?", (lat, lon, city, team_id))
    return lat, lon


def match_weather(match: dict, force: bool = False) -> dict | None:
    """Météo prévue au coup d'envoi (jusqu'à 16 jours à l'avance)."""
    kickoff = datetime.fromisoformat(match["utc_date"])
    days_ahead = (kickoff - datetime.now(timezone.utc)).days
    if days_ahead > 15 or days_ahead < -1:
        return db.query_one("SELECT * FROM weather WHERE match_id=?", (match["id"],))
    coords = team_coords(match["home_id"])
    if not coords:
        return None
    day = kickoff.date().isoformat()
    data = fetch("open-meteo", "https://api.open-meteo.com/v1/forecast", params={
        "latitude": coords[0], "longitude": coords[1], "timezone": "UTC", "start_date": day, "end_date": day,
        "hourly": "temperature_2m,precipitation,wind_speed_10m,weather_code"}, ttl_minutes=180, force=force)
    hourly = (data or {}).get("hourly") or {}
    times = hourly.get("time") or []
    target = kickoff.strftime("%Y-%m-%dT%H:00")
    if target not in times:
        return None
    i = times.index(target)
    code = int((hourly.get("weather_code") or [0])[i] or 0)
    w = {"match_id": match["id"], "temp_c": hourly["temperature_2m"][i], "precip_mm": hourly["precipitation"][i],
         "wind_kmh": hourly["wind_speed_10m"][i], "code": code, "label": WEATHER_CODES.get(code, "—"),
         "fetched_at": db.utcnow()}
    db.execute(
        "INSERT OR REPLACE INTO weather(match_id,temp_c,precip_mm,wind_kmh,code,label,fetched_at) VALUES (?,?,?,?,?,?,?)",
        (w["match_id"], w["temp_c"], w["precip_mm"], w["wind_kmh"], w["code"], w["label"], w["fetched_at"]))
    return w
