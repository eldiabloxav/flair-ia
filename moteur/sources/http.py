"""Client HTTP commun : cache local, limites de débit et compteur de quotas.

Chaque source passe par `fetch()`. Une réponse en cache encore valide est
renvoyée sans appel réseau ; en mode hors ligne, la dernière copie connue est
utilisée même si elle a expiré.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from .. import db
from ..config import settings

USER_AGENT = "FlairIA/1.0 (pronostics football informatifs, non commercial)"


class QuotaExceeded(Exception):
    """Le budget local d'une source est épuisé pour la période."""


class SourceError(Exception):
    """Erreur renvoyée par une source (clé invalide, accès refusé...)."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


# Délai minimal entre deux appels d'une même source (respect des limites/minute)
_MIN_INTERVAL = {
    "football-data.org": 6.5,   # 10 requêtes / minute
    "highlightly": 1.0,
    "the-odds-api": 1.0,
    "api-football": 6.5,        # 10 requêtes / minute (offre gratuite)
    "football-data.co.uk": 1.0,
    "clubelo": 1.0,
    "open-meteo": 0.3,
    "rss": 2.0,
    "anthropic": 0.5,
    "openai": 0.5,
    "mistral": 0.5,
}
_last_call: dict[str, float] = {}
_rate_lock = threading.Lock()


def _period(kind: str) -> str:
    now = datetime.now(timezone.utc)
    return now.strftime("%Y-%m") if kind == "month" else now.strftime("%Y-%m-%d")


def usage(source: str, kind: str = "day") -> dict:
    row = db.query_one("SELECT count, remaining FROM api_usage WHERE source=? AND period=?", (source, _period(kind)))
    return row or {"count": 0, "remaining": None}


def _count_call(source: str, kind: str, remaining: int | None) -> None:
    db.execute(
        "INSERT INTO api_usage(source, period, count, remaining) VALUES (?,?,1,?) "
        "ON CONFLICT(source, period) DO UPDATE SET count=count+1, remaining=COALESCE(excluded.remaining, remaining)",
        (source, _period(kind), remaining),
    )


def _wait_turn(source: str) -> None:
    interval = _MIN_INTERVAL.get(source, 0.5)
    with _rate_lock:
        last = _last_call.get(source, 0.0)
        delay = interval - (time.monotonic() - last)
        if delay > 0:
            time.sleep(delay)
        _last_call[source] = time.monotonic()


def _cache_key(url: str, params: dict | None, headers_id: str) -> str:
    raw = url + "?" + json.dumps(params or {}, sort_keys=True) + "#" + headers_id
    return hashlib.sha256(raw.encode()).hexdigest()


def _has_api_errors(data: Any) -> bool:
    """Vrai si une API renvoie une liste ou un dictionnaire « errors » non vide (ex. API-Football)."""
    return isinstance(data, dict) and bool(data.get("errors"))


def fetch(
    source: str,
    url: str,
    *,
    params: dict | None = None,
    headers: dict | None = None,
    ttl_minutes: float = 60,
    budget: int | None = None,
    budget_period: str = "day",
    as_json: bool = True,
    remaining_header: str | None = None,
    force: bool = False,
    timeout: float | None = None,
) -> Any:
    """Récupère une ressource (JSON ou texte) en respectant cache et quotas."""
    key = _cache_key(url, params, source)
    cached = db.query_one("SELECT body, expires_at, status FROM http_cache WHERE key=?", (key,))
    now = datetime.now(timezone.utc)

    def _decode(body: bytes) -> Any:
        text = body.decode("utf-8-sig", errors="replace")
        return json.loads(text) if as_json else text

    if cached and not force and cached["expires_at"] and datetime.fromisoformat(cached["expires_at"]) > now:
        hit = _decode(cached["body"])
        if not _has_api_errors(hit):  # une réponse d'erreur gardée par une ancienne version : on redemande
            return hit
    if settings.offline:
        if cached:
            return _decode(cached["body"])
        raise SourceError("Mode hors ligne : aucune copie locale de cette ressource.")

    if budget is not None and usage(source, budget_period)["count"] >= budget:
        if cached:
            return _decode(cached["body"])
        raise QuotaExceeded(f"Budget {source} atteint pour la période ({budget} requêtes).")

    _wait_turn(source)
    req_headers = {"User-Agent": USER_AGENT, **(headers or {})}
    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            with httpx.Client(timeout=timeout or settings.http_timeout, follow_redirects=True) as client:
                resp = client.get(url, params=params, headers=req_headers)
            break
        except httpx.HTTPError as exc:  # réseau coupé, délai dépassé...
            last_exc = exc
            time.sleep(2 * (attempt + 1))
    else:
        if cached:
            return _decode(cached["body"])
        raise SourceError(f"Impossible de joindre {source} : {last_exc}")

    remaining = None
    if remaining_header and resp.headers.get(remaining_header, "").strip().lstrip("-").isdigit():
        remaining = int(resp.headers[remaining_header])
    if budget is not None:
        _count_call(source, budget_period, remaining)

    if resp.status_code == 429:
        if cached:
            return _decode(cached["body"])
        raise QuotaExceeded(f"{source} : trop de requêtes (429). Réessayez plus tard.")
    if resp.status_code >= 400:
        detail = resp.text[:300]
        raise SourceError(f"{source} a répondu {resp.status_code} : {detail}", resp.status_code)

    body = resp.content
    decoded = _decode(body)
    if _has_api_errors(decoded):
        # Réponse d'erreur (offre, saison, clé…) : jamais gardée en mémoire, pour réessayer au prochain passage
        return decoded
    expires = now + timedelta(minutes=ttl_minutes)
    db.execute(
        "INSERT INTO http_cache(key,url,status,body,fetched_at,expires_at) VALUES (?,?,?,?,?,?) "
        "ON CONFLICT(key) DO UPDATE SET status=excluded.status, body=excluded.body, "
        "fetched_at=excluded.fetched_at, expires_at=excluded.expires_at",
        (key, url, resp.status_code, body, now.isoformat(), expires.isoformat()),
    )
    return decoded


def purge_cache(older_than_days: int = 30) -> int:
    limit = (datetime.now(timezone.utc) - timedelta(days=older_than_days)).isoformat()
    with db.get_conn() as conn:
        cur = conn.execute("DELETE FROM http_cache WHERE fetched_at < ?", (limit,))
        return cur.rowcount
"""Client HTTP commun : cache local, limites de débit et compteur de quotas.

Chaque source passe par `fetch()`. Une réponse en cache encore valide est
renvoyée sans appel réseau ; en mode hors ligne, la dernière copie connue est
utilisée même si elle a expiré.
"""
from __future__ import annotations

import hashlib
import json
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx

from .. import db
from ..config import settings

USER_AGENT = "FlairIA/1.0 (pronostics football informatifs, non commercial)"


class QuotaExceeded(Exception):
    """Le budget local d'une source est épuisé pour la période."""


class SourceError(Exception):
    """Erreur renvoyée par une source (clé invalide, accès refusé...)."""

    def __init__(self, message: str, status: int | None = None):
        super().__init__(message)
        self.status = status


# Délai minimal entre deux appels d'une même source (respect des limites/minute)
_MIN_INTERVAL = {
    "football-data.org": 6.5,   # 10 requêtes / minute
    "highlightly": 1.0,
    "the-odds-api": 1.0,
    "api-football": 6.5,        # 10 requêtes / minute (offre gratuite)
    "football-data.co.uk": 1.0,
    "clubelo": 1.0,
    "open-meteo": 0.3,
    "rss": 2.0,
    "anthropic": 0.5,
    "openai": 0.5,
    "mistral": 0.5,
}
_last_call: dict[str, float] = {}
_rate_lock = threading.Lock()


def _period(kind: str) -> str:
    now = datetime.now(timezone.utc)
    return now.strftime("%Y-%m") if kind == "month" else now.strftime("%Y-%m-%d")


def usage(source: str, kind: str = "day") -> dict:
    row = db.query_one("SELECT count, remaining FROM api_usage WHERE source=? AND period=?", (source, _period(kind)))
    return row or {"count": 0, "remaining": None}


def _count_call(source: str, kind: str, remaining: int | None) -> None:
    db.execute(
        "INSERT INTO api_usage(source, period, count, remaining) VALUES (?,?,1,?) "
        "ON CONFLICT(source, period) DO UPDATE SET count=count+1, remaining=COALESCE(excluded.remaining, remaining)",
        (source, _period(kind), remaining),
    )


def _wait_turn(source: str) -> None:
    interval = _MIN_INTERVAL.get(source, 0.5)
    with _rate_lock:
        last = _last_call.get(source, 0.0)
        delay = interval - (time.monotonic() - last)
        if delay > 0:
            time.sleep(delay)
        _last_call[source] = time.monotonic()


def _cache_key(url: str, params: dict | None, headers_id: str) -> str:
    raw = url + "?" + json.dumps(params or {}, sort_keys=True) + "#" + headers_id
    return hashlib.sha256(raw.encode()).hexdigest()


def fetch(
    source: str,
    url: str,
    *,
    params: dict | None = None,
    headers: dict | None = None,
    ttl_minutes: float = 60,
    budget: int | None = None,
    budget_period: str = "day",
    as_json: bool = True,
    remaining_header: str | None = None,
    force: bool = False,
    timeout: float | None = None,
) -> Any:
    """Récupère une ressource (JSON ou texte) en respectant cache et quotas."""
    key = _cache_key(url, params, source)
    cached = db.query_one("SELECT body, expires_at, status FROM http_cache WHERE key=?", (key,))
    now = datetime.now(timezone.utc)

    def _decode(body: bytes) -> Any:
        text = body.decode("utf-8-sig", errors="replace")
        return json.loads(text) if as_json else text

    if cached and not force and cached["expires_at"] and datetime.fromisoformat(cached["expires_at"]) > now:
        return _decode(cached["body"])
    if settings.offline:
        if cached:
            return _decode(cached["body"])
        raise SourceError("Mode hors ligne : aucune copie locale de cette ressource.")

    if budget is not None and usage(source, budget_period)["count"] >= budget:
        if cached:
            return _decode(cached["body"])
        raise QuotaExceeded(f"Budget {source} atteint pour la période ({budget} requêtes).")

    _wait_turn(source)
    req_headers = {"User-Agent": USER_AGENT, **(headers or {})}
    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            with httpx.Client(timeout=timeout or settings.http_timeout, follow_redirects=True) as client:
                resp = client.get(url, params=params, headers=req_headers)
            break
        except httpx.HTTPError as exc:  # réseau coupé, délai dépassé...
            last_exc = exc
            time.sleep(2 * (attempt + 1))
    else:
        if cached:
            return _decode(cached["body"])
        raise SourceError(f"Impossible de joindre {source} : {last_exc}")

    remaining = None
    if remaining_header and resp.headers.get(remaining_header, "").strip().lstrip("-").isdigit():
        remaining = int(resp.headers[remaining_header])
    if budget is not None:
        _count_call(source, budget_period, remaining)

    if resp.status_code == 429:
        if cached:
            return _decode(cached["body"])
        raise QuotaExceeded(f"{source} : trop de requêtes (429). Réessayez plus tard.")
    if resp.status_code >= 400:
        detail = resp.text[:300]
        raise SourceError(f"{source} a répondu {resp.status_code} : {detail}", resp.status_code)

    body = resp.content
    expires = now + timedelta(minutes=ttl_minutes)
    db.execute(
        "INSERT INTO http_cache(key,url,status,body,fetched_at,expires_at) VALUES (?,?,?,?,?,?) "
        "ON CONFLICT(key) DO UPDATE SET status=excluded.status, body=excluded.body, "
        "fetched_at=excluded.fetched_at, expires_at=excluded.expires_at",
        (key, url, resp.status_code, body, now.isoformat(), expires.isoformat()),
    )
    return _decode(body)


def purge_cache(older_than_days: int = 30) -> int:
    limit = (datetime.now(timezone.utc) - timedelta(days=older_than_days)).isoformat()
    with db.get_conn() as conn:
        cur = conn.execute("DELETE FROM http_cache WHERE fetched_at < ?", (limit,))
        return cur.rowcount
