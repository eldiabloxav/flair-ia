"""Base de données SQLite locale : schéma et petites fonctions d'accès.

Tout est stocké dans `data/mesparisfoot.sqlite3`. Le schéma est créé (ou
complété) automatiquement au démarrage : aucune commande à lancer.
"""
from __future__ import annotations

import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterable, Iterator

from .config import settings

SCHEMA = """
PRAGMA foreign_keys = ON;

-- Compétitions suivies (championnats et coupes)
CREATE TABLE IF NOT EXISTS competitions (
    id          TEXT PRIMARY KEY,          -- code interne : PL, PD, SA, BL1, FL1, CL, EL, ECL...
    name        TEXT NOT NULL,
    country     TEXT,
    kind        TEXT NOT NULL,             -- 'league' ou 'cup'
    emoji       TEXT,
    sort_order  INTEGER DEFAULT 99
);

-- Équipes (une ligne par club, quelle que soit la source)
CREATE TABLE IF NOT EXISTS teams (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,             -- nom affiché (court)
    full_name   TEXT,
    country     TEXT,
    crest       TEXT,                      -- URL du logo (si connue)
    venue       TEXT,
    city        TEXT,
    lat         REAL,
    lon         REAL,
    fdorg_id    INTEGER,
    hl_id       INTEGER,
    apif_id     INTEGER,
    UNIQUE(name, country)
);

-- Alias de noms : chaque source écrit les clubs à sa façon
CREATE TABLE IF NOT EXISTS team_aliases (
    alias_norm  TEXT NOT NULL,
    country     TEXT NOT NULL DEFAULT '',
    team_id     INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    source      TEXT,
    PRIMARY KEY (alias_norm, country)
);

-- Matchs (passés et à venir)
CREATE TABLE IF NOT EXISTS matches (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    competition_id  TEXT NOT NULL REFERENCES competitions(id),
    season          TEXT NOT NULL,         -- '2026-27'
    matchday        INTEGER,
    stage           TEXT,                  -- REGULAR_SEASON, LEAGUE_STAGE, PLAYOFFS, LAST_16...
    utc_date        TEXT NOT NULL,         -- ISO 8601 en UTC
    status          TEXT NOT NULL DEFAULT 'SCHEDULED', -- SCHEDULED, LIVE, FINISHED, POSTPONED, CANCELLED
    home_id         INTEGER NOT NULL REFERENCES teams(id),
    away_id         INTEGER NOT NULL REFERENCES teams(id),
    fthg INTEGER, ftag INTEGER, hthg INTEGER, htag INTEGER,
    referee         TEXT,
    venue           TEXT,
    home_xg REAL, away_xg REAL,
    hs INTEGER, aws INTEGER, hst INTEGER, ast INTEGER,
    hf INTEGER, af INTEGER, hc INTEGER, ac INTEGER,
    hy INTEGER, ay INTEGER, hr INTEGER, ar INTEGER,
    fdorg_id        INTEGER UNIQUE,
    hl_id           INTEGER UNIQUE,
    apif_id         INTEGER UNIQUE,
    sources         TEXT DEFAULT '',
    time_tbc        INTEGER NOT NULL DEFAULT 0,  -- 1 = horaire à confirmer
    updated_at      TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_match_identity ON matches(competition_id, substr(utc_date,1,10), home_id, away_id);
CREATE INDEX IF NOT EXISTS ix_matches_date ON matches(utc_date);
CREATE INDEX IF NOT EXISTS ix_matches_home ON matches(home_id, utc_date);
CREATE INDEX IF NOT EXISTS ix_matches_away ON matches(away_id, utc_date);

-- Cotes : chaque instantané est conservé (historique des mouvements)
CREATE TABLE IF NOT EXISTS odds (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id    INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    bookmaker   TEXT NOT NULL,
    market      TEXT NOT NULL,             -- '1X2', 'OU', 'BTTS', 'AH'
    selection   TEXT NOT NULL,             -- H/D/A, O/U, Y/N, H/A (AH)
    line        REAL NOT NULL DEFAULT 0,   -- 2.5 pour O/U, -0.5 pour AH...
    price       REAL NOT NULL,
    kind        TEXT NOT NULL DEFAULT 'live', -- 'open', 'close', 'live'
    fetched_at  TEXT NOT NULL,
    source      TEXT
);
CREATE INDEX IF NOT EXISTS ix_odds_match ON odds(match_id, market, selection);
CREATE UNIQUE INDEX IF NOT EXISTS ux_odds_snapshot ON odds(match_id, bookmaker, market, selection, line, kind, fetched_at);

-- Joueurs et statistiques
CREATE TABLE IF NOT EXISTS players (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL,
    team_id     INTEGER REFERENCES teams(id),
    position    TEXT,
    nationality TEXT,
    birth_date  TEXT,
    fdorg_id    INTEGER UNIQUE,
    hl_id       INTEGER UNIQUE,
    apif_id     INTEGER UNIQUE
);
CREATE INDEX IF NOT EXISTS ix_players_name ON players(name);

CREATE TABLE IF NOT EXISTS player_stats (
    player_id       INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    competition_id  TEXT NOT NULL,
    season          TEXT NOT NULL,
    team_id         INTEGER,
    matches INTEGER, minutes INTEGER, goals INTEGER, assists INTEGER, penalties INTEGER,
    shots INTEGER, shots_on INTEGER, xg REAL, xa REAL, yellow INTEGER, red INTEGER,
    source      TEXT,
    updated_at  TEXT,
    PRIMARY KEY (player_id, competition_id, season)
);

-- Absences : blessures, suspensions, sélections, incertains
CREATE TABLE IF NOT EXISTS absences (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id         INTEGER NOT NULL REFERENCES teams(id),
    player_name     TEXT NOT NULL,
    player_id       INTEGER REFERENCES players(id),
    kind            TEXT NOT NULL,         -- 'Blessure', 'Suspension', 'Sélection', 'Incertain', 'Autre'
    detail          TEXT,                  -- type de blessure, motif
    since           TEXT,
    expected_return TEXT,
    match_id        INTEGER REFERENCES matches(id),
    active          INTEGER NOT NULL DEFAULT 1,
    source          TEXT NOT NULL DEFAULT 'manuel',
    updated_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_absences_team ON absences(team_id, active);

-- Compositions (probables ou officielles)
CREATE TABLE IF NOT EXISTS lineups (
    match_id    INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    team_id     INTEGER NOT NULL REFERENCES teams(id),
    kind        TEXT NOT NULL,             -- 'officielle' ou 'probable'
    formation   TEXT,
    starters    TEXT,                      -- JSON : [{name, number, position}]
    bench       TEXT,                      -- JSON
    source      TEXT,
    updated_at  TEXT,
    PRIMARY KEY (match_id, team_id, kind)
);

-- Classement Elo (ClubElo et Elo calculé localement)
CREATE TABLE IF NOT EXISTS elo (
    team_id     INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    date        TEXT NOT NULL,
    rating      REAL NOT NULL,
    source      TEXT NOT NULL,             -- 'clubelo' ou 'local'
    PRIMARY KEY (team_id, date, source)
);

-- Météo prévue pour un match
CREATE TABLE IF NOT EXISTS weather (
    match_id    INTEGER PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
    temp_c REAL, precip_mm REAL, wind_kmh REAL, code INTEGER, label TEXT,
    fetched_at  TEXT
);


-- Réglages modifiables depuis l'interface
CREATE TABLE IF NOT EXISTS settings (
    key     TEXT PRIMARY KEY,
    value   TEXT
);

-- Cache HTTP et suivi des quotas
CREATE TABLE IF NOT EXISTS http_cache (
    key         TEXT PRIMARY KEY,
    url         TEXT,
    status      INTEGER,
    body        BLOB,
    fetched_at  TEXT,
    expires_at  TEXT
);
CREATE TABLE IF NOT EXISTS api_usage (
    source  TEXT NOT NULL,
    period  TEXT NOT NULL,                 -- jour (AAAA-MM-JJ) ou mois (AAAA-MM)
    count   INTEGER NOT NULL DEFAULT 0,
    remaining INTEGER,
    PRIMARY KEY (source, period)
);
-- Flair IA : appels aux IA (coût, durée) et cache des réponses
CREATE TABLE IF NOT EXISTS ai_calls (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    at          TEXT NOT NULL,
    provider    TEXT NOT NULL,
    model       TEXT,
    role        TEXT,
    match_id    INTEGER,
    input_tokens INTEGER, output_tokens INTEGER,
    cost_eur    REAL NOT NULL DEFAULT 0,
    seconds     REAL,
    ok          INTEGER NOT NULL DEFAULT 1,
    error       TEXT
);
CREATE TABLE IF NOT EXISTS ai_cache (
    key         TEXT PRIMARY KEY,
    body        TEXT NOT NULL,
    created_at  TEXT NOT NULL
);
-- Flair IA : titres d'actualité (métadonnées + lien uniquement, jamais l'article)
CREATE TABLE IF NOT EXISTS news_items (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    source      TEXT NOT NULL,
    title       TEXT NOT NULL,
    link        TEXT NOT NULL UNIQUE,
    published   TEXT,
    fetched_at  TEXT NOT NULL,
    team_ids    TEXT DEFAULT ''
);
-- Classements officiels (API-Football) : un instantané JSON par compétition et saison
CREATE TABLE IF NOT EXISTS league_tables (
    competition_id  TEXT NOT NULL,
    season          TEXT NOT NULL,
    data            TEXT NOT NULL,
    source          TEXT,
    updated_at      TEXT NOT NULL,
    PRIMARY KEY (competition_id, season)
);
-- Transferts officiels (API-Football)
CREATE TABLE IF NOT EXISTS transfers (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    player_apif     INTEGER,
    player_name     TEXT NOT NULL,
    date            TEXT NOT NULL,
    type            TEXT,
    in_apif INTEGER, in_name TEXT, in_logo TEXT,
    out_apif INTEGER, out_name TEXT, out_logo TEXT,
    updated_at      TEXT NOT NULL,
    UNIQUE(player_name, date, in_name, out_name)
);
CREATE INDEX IF NOT EXISTS ix_transfers_date ON transfers(date);
CREATE TABLE IF NOT EXISTS transfer_sync (
    team_apif       INTEGER PRIMARY KEY,
    team_name       TEXT,
    competition_id  TEXT,
    fetched_at      TEXT
);
CREATE TABLE IF NOT EXISTS sync_log (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    started_at  TEXT NOT NULL,
    finished_at TEXT,
    source      TEXT NOT NULL,
    status      TEXT NOT NULL,             -- ok, erreur, ignoré
    message     TEXT
);
"""

COMPETITIONS = [
    # id, nom, pays, type, emoji, ordre
    ("PL", "Premier League", "England", "league", "🏴", 1),
    ("PD", "LaLiga", "Spain", "league", "🇪🇸", 2),
    ("SA", "Serie A", "Italy", "league", "🇮🇹", 3),
    ("BL1", "Bundesliga", "Germany", "league", "🇩🇪", 4),
    ("FL1", "Ligue 1", "France", "league", "🇫🇷", 5),
    ("CL", "Ligue des champions", "Europe", "cup", "⭐", 6),
    ("EL", "Europa League", "Europe", "cup", "🟠", 7),
    ("ECL", "Conference League", "Europe", "cup", "🟢", 8),
]

DEFAULT_SETTINGS = {
    # Flair IA : modèle PUR (le marché n'entre jamais dans le calcul, il sert seulement de comparaison).
    # 40/60 = meilleur réglage du backtest L1 + PL 2025-26 et 2026-27 (935 matchs, log-loss 1,016).
    "model_weight_dc": "0.4",
    "model_weight_elo": "0.6",
    "model_weight_market": "0",
    "value_threshold": "0.05",     # utilisé seulement par l'ancien backtest
    "dc_half_life_days": "180",    # demi-vie de la pondération temporelle
    "dc_use_xg": "0.4",            # part de xG dans les buts attendus
}

_lock = threading.RLock()


def utcnow() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def _dict_factory(cursor: sqlite3.Cursor, row: tuple) -> dict:
    return {col[0]: row[i] for i, col in enumerate(cursor.description)}


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(settings.db_path, timeout=30, check_same_thread=False)
    conn.row_factory = _dict_factory
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    """Connexion avec commit automatique (ou rollback en cas d'erreur)."""
    conn = connect()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with _lock, get_conn() as conn:
        conn.executescript(SCHEMA)
        # Migrations légères pour les bases créées par une version précédente
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(matches)").fetchall()}
        if "time_tbc" not in cols:
            conn.execute("ALTER TABLE matches ADD COLUMN time_tbc INTEGER NOT NULL DEFAULT 0")
        conn.executemany(
            "INSERT INTO competitions(id,name,country,kind,emoji,sort_order) VALUES (?,?,?,?,?,?) "
            "ON CONFLICT(id) DO UPDATE SET name=excluded.name, country=excluded.country, "
            "kind=excluded.kind, emoji=excluded.emoji, sort_order=excluded.sort_order",
            COMPETITIONS,
        )
        for k, v in DEFAULT_SETTINGS.items():
            conn.execute("INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)", (k, v))


def query(sql: str, params: Iterable[Any] = ()) -> list[dict]:
    with get_conn() as conn:
        return conn.execute(sql, tuple(params)).fetchall()


def query_one(sql: str, params: Iterable[Any] = ()) -> dict | None:
    with get_conn() as conn:
        return conn.execute(sql, tuple(params)).fetchone()


def execute(sql: str, params: Iterable[Any] = ()) -> int:
    with _lock, get_conn() as conn:
        cur = conn.execute(sql, tuple(params))
        return cur.lastrowid


def get_setting(key: str, default: str | None = None) -> str | None:
    row = query_one("SELECT value FROM settings WHERE key=?", (key,))
    if row is None:
        return default if default is not None else DEFAULT_SETTINGS.get(key)
    return row["value"]


def get_setting_float(key: str) -> float:
    try:
        return float(str(get_setting(key)).replace(",", "."))
    except (TypeError, ValueError):
        return float(DEFAULT_SETTINGS.get(key, 0))


def all_settings() -> dict[str, str]:
    data = dict(DEFAULT_SETTINGS)
    for row in query("SELECT key, value FROM settings"):
        data[row["key"]] = row["value"]
    return data


def set_setting(key: str, value: Any) -> None:
    execute(
        "INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, str(value)),
    )


def log_sync(source: str, status: str, message: str, started_at: str | None = None) -> None:
    execute(
        "INSERT INTO sync_log(started_at, finished_at, source, status, message) VALUES (?,?,?,?,?)",
        (started_at or utcnow(), utcnow(), source, status, message[:2000]),
    )
