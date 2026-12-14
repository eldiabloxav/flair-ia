"""Configuration de l'application.

Toutes les valeurs viennent du fichier `.env` (à la racine du projet) ou de
variables d'environnement. Aucune clé n'est écrite dans le code.
"""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("FLAIR_DATA_DIR") or (ROOT_DIR / "data"))


def _load_env_file(path: Path) -> None:
    """Lit un fichier .env très simple (CLE=valeur) sans dépendance externe."""
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key, value = key.strip(), value.strip().strip('"').strip("'")
        # Les vraies variables d'environnement gardent la priorité.
        os.environ.setdefault(key, value)


_load_env_file(ROOT_DIR / ".env")


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def _float(name: str, default: float) -> float:
    try:
        return float(str(os.environ.get(name, default)).replace(",", "."))
    except ValueError:
        return default


def _bool(name: str, default: bool) -> bool:
    val = os.environ.get(name)
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "oui", "yes", "on"}


# Flux RSS publics de presse sportive (titres + liens seulement, usage prévu par ces flux)
DEFAULT_RSS = ",".join([
    "https://dwh.lequipe.fr/api/edito/rss?path=/Football/",
    "https://rmcsport.bfmtv.com/rss/football/",
    "https://www.footmercato.net/flux-rss",
    "https://feeds.bbci.co.uk/sport/football/rss.xml",
    "https://www.skysports.com/rss/12040",
    # Espagne
    "https://e00-marca.uecdn.es/rss/futbol/primera-division.xml",
    "https://feeds.as.com/mrss-s/pages/as/site/as.com/section/futbol/subsection/primera/",
    "https://www.mundodeportivo.com/rss/futbol",
    # Italie
    "https://www.gazzetta.it/rss/calcio.xml",
    "https://www.corrieredellosport.it/rss/calcio",
    "https://www.tuttosport.com/rss/calcio",
    "https://www.football-italia.net/feed",
    # Allemagne
    "https://newsfeed.kicker.de/news/fussball",
    "https://www.transfermarkt.de/rss/news",
    # Portugal
    "https://www.record.pt/rss",
    "https://maisfutebol.iol.pt/rss",
    # Compléments France / Espagne / Italie
    "https://www.livefoot.fr/feed",
    "https://www.marca.com/rss/futbol/champions-league.xml",
    "https://www.tuttomercatoweb.com/rss",
    # Pays-Bas et Belgique
    "https://www.ad.nl/sport/rss.xml",
    "https://www.vi.nl/rss",
    "https://www.hln.be/sport/rss.xml",
    "https://www.walfoot.be/rss",
    # Écosse, Turquie, Grèce
    "https://www.dailyrecord.co.uk/sport/football/?service=rss",
    "https://www.sabah.com.tr/rss/spor.xml",
    "https://www.gazzetta.gr/rss",
    # Amériques
    "https://ge.globo.com/rss/ge/futebol/",
    "https://www.ole.com.ar/rss/ultimas-noticias/",
    "https://www.cbssports.com/rss/headlines/soccer/",
    "https://www.nytimes.com/athletic/rss/football/",
    # Afrique
    "https://www.africatopsports.com/feed/",
    "https://www.kingfut.com/feed/",
    # International
    "https://www.espn.com/espn/rss/soccer/news",
    "https://www.espn.com.au/espn/rss/football/news",
    "https://www.fourfourtwo.com/feeds/all",
    "https://www.90min.com/posts.rss",
    "https://www.football365.com/feed",
])


@dataclass
class Settings:
    # Clés API (toutes facultatives : l'application marche sans aucune clé)
    football_data_org_key: str = field(default_factory=lambda: os.environ.get("FOOTBALL_DATA_ORG_KEY", "").strip())
    highlightly_key: str = field(default_factory=lambda: os.environ.get("HIGHLIGHTLY_KEY", "").strip())
    odds_api_key: str = field(default_factory=lambda: os.environ.get("ODDS_API_KEY", "").strip())
    api_football_key: str = field(default_factory=lambda: os.environ.get("API_FOOTBALL_KEY", "").strip())

    # Flair IA
    competitions: tuple = field(default_factory=lambda: tuple(
        c.strip() for c in os.environ.get("FLAIR_COMPETITIONS", "FL1,PL").split(",") if c.strip()))
    site_url: str = field(default_factory=lambda: os.environ.get("FLAIR_SITE_URL", "").rstrip("/"))
    # IA (modules D, E, J) — toutes facultatives
    anthropic_key: str = field(default_factory=lambda: os.environ.get("ANTHROPIC_API_KEY", "").strip())
    anthropic_model: str = field(default_factory=lambda: os.environ.get("ANTHROPIC_MODEL", "claude-haiku-5-5").strip())
    openai_key: str = field(default_factory=lambda: os.environ.get("OPENAI_API_KEY", "").strip())
    openai_model: str = field(default_factory=lambda: os.environ.get("OPENAI_MODEL", "").strip())
    mistral_key: str = field(default_factory=lambda: os.environ.get("MISTRAL_API_KEY", "").strip())
    mistral_model: str = field(default_factory=lambda: os.environ.get("MISTRAL_MODEL", "").strip() or "mistral-small-latest")
    gemini_key: str = field(default_factory=lambda: os.environ.get("GEMINI_API_KEY", "").strip())
    gemini_model: str = field(default_factory=lambda: os.environ.get("GEMINI_MODEL", "").strip())  # vide = choix auto du meilleur « flash »
    gemini_search: bool = field(default_factory=lambda: _bool("GEMINI_SEARCH", True))  # lecture de l'actualité via Google
    gemini_price_in_per_mtok: float = field(default_factory=lambda: _float("GEMINI_PRICE_IN_EUR_PER_MTOK", 0))   # offre gratuite
    gemini_price_out_per_mtok: float = field(default_factory=lambda: _float("GEMINI_PRICE_OUT_EUR_PER_MTOK", 0))
    intuition_max_points: float = field(default_factory=lambda: _float("INTUITION_MAX_POINTS", 5))
    ai_monthly_budget_eur: float = field(default_factory=lambda: _float("AI_MONTHLY_BUDGET_EUR", 15))
    # Plafond par IA (€/mois), aligné sur les crédits prépayés : Claude 5 €, Mistral 10 €, Gemini gratuit
    ai_budget_by_provider: dict = field(default_factory=lambda: {
        "Claude": _float("CLAUDE_BUDGET_EUR", 5), "Mistral": _float("MISTRAL_BUDGET_EUR", 10),
        "Gemini": _float("GEMINI_BUDGET_EUR", 5), "OpenAI": _float("OPENAI_BUDGET_EUR", 5)})
    ai_max_shift_points: float = field(default_factory=lambda: _float("AI_MAX_SHIFT_POINTS", 10))
    ai_price_in_per_mtok: float = field(default_factory=lambda: _float("AI_PRICE_IN_EUR_PER_MTOK", 5))
    ai_price_out_per_mtok: float = field(default_factory=lambda: _float("AI_PRICE_OUT_EUR_PER_MTOK", 25))
    # Actualité (module E) : flux RSS séparés par des virgules (titres + liens seulement)
    rss_feeds: tuple = field(default_factory=lambda: tuple(
        u.strip() for u in (os.environ.get("FLAIR_RSS_FEEDS", "").strip() or DEFAULT_RSS).split(",") if u.strip()))

    # Données
    history_seasons: int = field(default_factory=lambda: _int("HISTORY_SEASONS", 4))
    auto_update_hours: float = field(default_factory=lambda: _float("AUTO_UPDATE_HOURS", 6))
    timezone: str = field(default_factory=lambda: os.environ.get("TIMEZONE", "Europe/Paris"))

    # Quotas (garde-fous locaux, sous les limites officielles)
    highlightly_daily_budget: int = field(default_factory=lambda: _int("HIGHLIGHTLY_DAILY_BUDGET", 90))
    odds_api_monthly_budget: int = field(default_factory=lambda: _int("ODDS_API_MONTHLY_BUDGET", 480))
    api_football_daily_budget: int = field(default_factory=lambda: _int("API_FOOTBALL_DAILY_BUDGET", 95))
    odds_api_regions: str = field(default_factory=lambda: os.environ.get("ODDS_API_REGIONS", "eu"))

    # Réseau
    http_timeout: float = field(default_factory=lambda: _float("HTTP_TIMEOUT", 25))
    offline: bool = field(default_factory=lambda: _bool("OFFLINE", False))

    @property
    def db_path(self) -> Path:
        return DATA_DIR / "flair.sqlite3"


settings = Settings()
DATA_DIR.mkdir(parents=True, exist_ok=True)
