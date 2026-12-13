"""Module E — « intuition humaine » mesurée.

Sources utilisées :
- Titres de flux RSS de médias (configurés dans FLAIR_RSS_FEEDS) : on garde
  UNIQUEMENT titre, source, date et lien — jamais l'article (droit d'auteur).
- Mouvements de cotes : l'avis collectif du marché qui bouge.
Les réseaux sociaux, forums et tipsters ne sont PAS branchés : leur accès est
souvent payant ou interdit par leurs CGU (à vérifier source par source).

Sortie : score d'intuition -100/+100 par équipe + niveau de consensus.
La pondération de chaque source se fera par fiabilité MESURÉE (page
Performance, test A/B « calcul seul » vs « calcul + intuition ») ; tant
qu'il n'y a pas assez de matchs, toutes les sources pèsent pareil et
l'intuition n'entre PAS dans le pronostic (poids 0, affichée à part).
"""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

from .. import db
from ..config import settings
from ..services.teams import normalize
from ..sources.http import fetch

NEG = ("bless", "forfait", "absent", "suspendu", "incertain", "crise", "défaite", "defaite", "sanction", "touché",
       "touche", "indisponible", "out", "injur", "doubt", "suspended", "sacked", "limogé", "limoge")
POS = ("retour", "de retour", "en forme", "série", "serie", "invaincu", "victoire", "returns", "back", "fit", "boost",
       "confiant", "récupère", "recupere")


def sync_feeds(force: bool = False) -> int:
    """Lit les flux RSS configurés et stocke titre + lien (métadonnées seulement)."""
    n = 0
    for url in settings.rss_feeds:
        try:
            text = fetch("rss", url, as_json=False, ttl_minutes=90, force=force)
            root = ET.fromstring(text.encode("utf-8", errors="ignore"))
        except Exception:
            continue
        source = re.sub(r"^https?://(www\.)?", "", url).split("/")[0]
        for item in root.iter("item"):
            title = (item.findtext("title") or "").strip()
            link = (item.findtext("link") or "").strip()
            if not title or not link:
                continue
            pub = item.findtext("pubDate")
            try:
                pub_iso = parsedate_to_datetime(pub).astimezone(timezone.utc).isoformat() if pub else None
            except (TypeError, ValueError):
                pub_iso = None
            try:
                db.execute("INSERT OR IGNORE INTO news_items(source,title,link,published,fetched_at) VALUES (?,?,?,?,?)",
                           (source, title[:300], link[:500], pub_iso, db.utcnow()))
                n += 1
            except Exception:
                pass
    cutoff = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    db.execute("DELETE FROM news_items WHERE fetched_at < ?", (cutoff,))
    return n


def headlines_for(team_names: list[str], since_days: int = 4) -> list[dict]:
    since = (datetime.now(timezone.utc) - timedelta(days=since_days)).isoformat()
    rows = db.query("SELECT source, title, link, published FROM news_items WHERE fetched_at >= ? ORDER BY id DESC LIMIT 400",
                    (since,))
    keys = [normalize(n) for n in team_names if n]
    out = []
    for r in rows:
        t = normalize(r["title"])
        if any(k and k in t for k in keys):
            out.append(r)
    return out[:20]


def _lexical(title: str) -> int:
    t = title.lower()
    return sum(1 for w in POS if w in t) - sum(1 for w in NEG if w in t)


def intuition(match: dict, market: dict, ai_extract: dict | None, headlines: list[dict]) -> dict:
    """Score -100/+100 par équipe et consensus entre signaux."""
    signals = []
    home_n, away_n = normalize(match["home"]), normalize(match["away"])
    # 1) Titres de presse (lexique simple, ou extraction IA si disponible)
    if ai_extract:
        signals.append({"source": f"actualité (lue par {ai_extract['by']})", "home": ai_extract["sentiment"]["home"],
                        "away": ai_extract["sentiment"]["away"]})
    elif headlines:
        sh = sa = 0
        for h in headlines:
            t = normalize(h["title"])
            s = _lexical(h["title"])
            if home_n in t:
                sh += s
            if away_n in t:
                sa += s
        signals.append({"source": "actualité (lexique simple)", "home": max(-100, min(100, sh * 25)),
                        "away": max(-100, min(100, sa * 25))})
    # 2) Mouvement du marché depuis l'ouverture
    o, c = (market or {}).get("opening"), (market or {}).get("current")
    if o and c:
        dh = 100 * (c["probs"]["H"] - o["probs"]["H"])
        da = 100 * (c["probs"]["A"] - o["probs"]["A"])
        signals.append({"source": "mouvement des cotes", "home": max(-100, min(100, round(dh * 10))),
                        "away": max(-100, min(100, round(da * 10)))})
    if not signals:
        return {"available": False, "reason": "aucun signal (pas de flux RSS configuré ni de mouvement de cotes)",
                "headlines": []}
    home = round(sum(s["home"] for s in signals) / len(signals))
    away = round(sum(s["away"] for s in signals) / len(signals))
    dirs = [1 if s["home"] - s["away"] > 10 else (-1 if s["away"] - s["home"] > 10 else 0) for s in signals]
    consensus = "fort" if len(set(dirs)) == 1 and len(dirs) > 1 else ("faible" if len(set(dirs)) > 2 or 0 in dirs else "moyen")
    return {"available": True, "score": {"home": home, "away": away}, "consensus": consensus, "signals": signals,
            "weight_in_prediction": 0.0,
            "weight_note": "Poids 0 tant que le test A/B n'a pas prouvé un gain sur un échantillon suffisant.",
            "ai_arguments": (ai_extract or {}).get("arguments", []),
            "headlines": [{"title": h["title"], "source": h["source"], "link": h["link"], "published": h["published"]}
                          for h in headlines[:8]]}
