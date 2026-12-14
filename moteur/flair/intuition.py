"""Module E — « intuition humaine » mesurée.

Sources utilisées :
- Gemini (si configuré) lit l'actualité EN DIRECT sur le web : blessures,
  compositions annoncées, déclarations d'avant-match, avis de journalistes,
  consultants et pronostiqueurs. Les sources (titre + lien) sont conservées.
- Titres de flux RSS de médias (FLAIR_RSS_FEEDS) : titre, source, date et lien
  seulement — jamais l'article (droit d'auteur).
- Mouvements de cotes : l'avis collectif du marché qui bouge.

Sortie : score d'intuition -100/+100 par équipe + niveau de consensus.
L'intuition est consultée AVANT l'avis des IA (elle leur est transmise) et
déplace le pronostic final de ±INTUITION_MAX_POINTS au plus (5 par défaut).
Son effet réel est mesuré sur la page Performance (test A/B « calcul seul »
contre « calcul + intuition ») : s'il n'apporte rien, on le dira.
"""
from __future__ import annotations

import html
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
            title = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html.unescape(html.unescape(item.findtext("title") or "")))).strip()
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


def team_keys(team_id: int | None, name: str) -> list[str]:
    """Noms sous lesquels la presse peut citer un club : nom affiché + alias connus (« Barça », « Man City »…)."""
    keys = {normalize(name)}
    if team_id:
        for r in db.query("SELECT alias_norm FROM team_aliases WHERE team_id=?", (team_id,)):
            keys.add(r["alias_norm"])
    return sorted(k for k in keys if k and len(k) >= 4)


def headlines_for(team_names: list[str], since_days: int = 4, team_ids: list[int] | None = None,
                  per_source: int = 3, limit: int = 30) -> list[dict]:
    """Titres des médias de tous les pays qui citent l'une des équipes (mot entier), variés par source."""
    since = (datetime.now(timezone.utc) - timedelta(days=since_days)).isoformat()
    rows = db.query("SELECT source, title, link, published FROM news_items WHERE fetched_at >= ? ORDER BY id DESC LIMIT 30000",
                    (since,))
    ids = team_ids or [None] * len(team_names)
    keys = [k for n, i in zip(team_names, ids) for k in team_keys(i, n)]
    out, per = [], {}
    for r in rows:
        t = f" {normalize(r['title'])} "
        if any(f" {k} " in t for k in keys) and per.get(r["source"], 0) < per_source:
            per[r["source"]] = per.get(r["source"], 0) + 1
            out.append(r)
        if len(out) >= limit:
            break
    return out


def _lexical(title: str) -> int:
    t = title.lower()
    return sum(1 for w in POS if w in t) - sum(1 for w in NEG if w in t)


def intuition(match: dict, market: dict, ai_extract: dict | None, headlines: list[dict]) -> dict:
    """Score -100/+100 par équipe et consensus entre signaux."""
    signals = []
    home_n, away_n = normalize(match["home"]), normalize(match["away"])
    # 1) Titres de presse (lexique simple, ou extraction IA si disponible)
    if ai_extract:
        label = "actualité lue en direct sur le web" if ai_extract.get("live_search") else "actualité"
        signals.append({"source": f"{label} (par {ai_extract['by']})", "home": ai_extract["sentiment"]["home"],
                        "away": ai_extract["sentiment"]["away"]})
        ex = ai_extract.get("experts") or []
        if ex:
            n = len(ex)
            h = sum(1 for e in ex if e["pick"] == "home") / n
            a = sum(1 for e in ex if e["pick"] == "away") / n
            signals.append({"source": f"avis d'experts humains ({n})", "home": round(100 * (h - a)),
                            "away": round(100 * (a - h))})
    elif headlines:
        sh = sa = 0
        for h in headlines:
            t = f" {normalize(h['title'])} "
            s = _lexical(h["title"])
            if f" {home_n} " in t:
                sh += s
            if f" {away_n} " in t:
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
            "weight_in_prediction": settings.intuition_max_points,
            "weight_note": (f"L'intuition humaine peut déplacer le pronostic de ±{settings.intuition_max_points:g} points au "
                            "maximum. Son effet réel est mesuré sur la page Performance (calcul seul contre calcul + intuition)."),
            "ai_arguments": (ai_extract or {}).get("arguments", []),
            "key_facts": (ai_extract or {}).get("key_facts", []),
            "experts": (ai_extract or {}).get("experts", []),
            "live_search": bool((ai_extract or {}).get("live_search")),
            "headlines": ([{"title": s["title"], "source": "web", "link": s["link"], "published": None}
                           for s in (ai_extract or {}).get("sources", [])[:8]] or
                          [{"title": h["title"], "source": h["source"], "link": h["link"], "published": h["published"]}
                           for h in headlines[:8]])}


def apply(probs: dict, intu: dict, max_points: float) -> tuple[dict, float]:
    """Applique l'intuition humaine au pronostic (±max_points au plus). Renvoie (probas, points déplacés)."""
    if not probs or not intu.get("available") or not intu.get("score"):
        return probs, 0.0
    diff = (intu["score"]["home"] - intu["score"]["away"]) / 200.0      # -1 … +1
    conf = {"fort": 1.0, "moyen": 0.7, "faible": 0.4}.get(intu.get("consensus"), 0.5)
    shift = max(-1.0, min(1.0, diff)) * conf * max_points / 100.0
    q = {"H": max(probs["H"] + shift, 0.01), "D": probs["D"], "A": max(probs["A"] - shift, 0.01)}
    tot = sum(q.values())
    return {k: v / tot for k, v in q.items()}, round(100 * shift, 1)
