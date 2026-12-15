"""Pages « Championnats » et « Mercato » de l'app.

Produit :
  data/ligues.json            liste des compétitions suivies (résumé de chacune)
  data/ligue/<code>.json      page complète d'une compétition : classement, matchs, buteurs,
                              tendances, réussite de Flair, transferts et presse
  data/transferts.json        transferts officiels récents + titres « mercato » de la presse
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .. import db
from ..config import settings
from ..services.store import current_season
from ..services.teams import normalize
from . import intuition

MERCATO_WORDS = ("transfert", "mercato", "prêt", "pret ", "signe", "s'engage", "arrivée", "arrivee", "départ", "depart",
                 "officiel", "recrue", "recrute", "transfer", "signs", "signing", "loan", "joins", "deal", "fichaje", "ficha",
                 "cedido", "calciomercato", "acquisto", "ingaggio", "wechsel", "verpflichtet", "transferência", "contrato")
OUT = lambda h, a: "H" if h > a else "D" if h == a else "A"  # noqa: E731


def _write(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=str), encoding="utf-8")
    tmp.replace(path)


def local_table(comp: str, season: str) -> list[dict]:
    """Classement recalculé à partir des résultats connus (secours si le classement officiel manque)."""
    rows = db.query("SELECT m.home_id, m.away_id, m.fthg, m.ftag, h.name AS hn, a.name AS an, h.crest AS hc, a.crest AS ac "
                    "FROM matches m JOIN teams h ON h.id=m.home_id JOIN teams a ON a.id=m.away_id "
                    "WHERE m.competition_id=? AND m.season=? AND m.status='FINISHED' AND m.fthg IS NOT NULL ORDER BY m.utc_date",
                    (comp, season))
    tab: dict[int, dict] = {}

    def line(tid, name, crest):
        return tab.setdefault(tid, {"equipe": name, "logo": crest, "j": 0, "g": 0, "n": 0, "p": 0, "bp": 0, "bc": 0, "pts": 0,
                                    "forme": "", "dom": {"j": 0, "g": 0, "n": 0, "p": 0, "bp": 0, "bc": 0},
                                    "ext": {"j": 0, "g": 0, "n": 0, "p": 0, "bp": 0, "bc": 0}})
    for r in rows:
        for tid, name, crest, gf, ga, side in ((r["home_id"], r["hn"], r["hc"], r["fthg"], r["ftag"], "dom"),
                                               (r["away_id"], r["an"], r["ac"], r["ftag"], r["fthg"], "ext")):
            L = line(tid, name, crest)
            res = "g" if gf > ga else "n" if gf == ga else "p"
            for t in (L, L[side]):
                t["j"] += 1; t[res] += 1; t["bp"] += gf; t["bc"] += ga  # noqa: E702
            L["pts"] += 3 if res == "g" else 1 if res == "n" else 0
            L["forme"] = (L["forme"] + {"g": "W", "n": "D", "p": "L"}[res])[-5:]
    out = sorted(tab.values(), key=lambda x: (-x["pts"], -(x["bp"] - x["bc"]), -x["bp"], x["equipe"]))
    for i, x in enumerate(out, 1):
        x["rang"], x["diff"], x["info"] = i, x["bp"] - x["bc"], ""
    return [{"nom": "", "lignes": out}] if out else []


def table(comp: str, season: str) -> dict:
    row = db.query_one("SELECT data, updated_at FROM league_tables WHERE competition_id=? AND season=?", (comp, season))
    if row:
        try:
            return {"source": "officiel", "updated_at": row["updated_at"], "groupes": json.loads(row["data"])}
        except ValueError:
            pass
    groups = local_table(comp, season)
    return {"source": "calculé", "updated_at": db.utcnow(), "groupes": groups} if groups else {"source": None, "groupes": []}


def trends(comp: str, season: str) -> dict | None:
    rows = db.query("SELECT fthg, ftag FROM matches WHERE competition_id=? AND season=? AND status='FINISHED' AND fthg IS NOT NULL",
                    (comp, season))
    n = len(rows)
    if not n:
        return None
    pc = lambda k: round(sum(1 for r in rows if k(r)) / n, 3)  # noqa: E731
    return {"matchs": n, "buts_par_match": round(sum(r["fthg"] + r["ftag"] for r in rows) / n, 2),
            "plus_2_5": pc(lambda r: r["fthg"] + r["ftag"] > 2.5), "plus_1_5": pc(lambda r: r["fthg"] + r["ftag"] > 1.5),
            "deux_marquent": pc(lambda r: r["fthg"] > 0 and r["ftag"] > 0), "zero_zero": pc(lambda r: r["fthg"] + r["ftag"] == 0),
            "dom": pc(lambda r: r["fthg"] > r["ftag"]), "nul": pc(lambda r: r["fthg"] == r["ftag"]), "ext": pc(lambda r: r["fthg"] < r["ftag"])}


def players(comp: str, season: str) -> dict:
    q = ("SELECT p.name AS joueur, t.name AS equipe, t.crest AS logo, s.matches AS mj, s.goals AS buts, s.assists AS passes, "
         "s.penalties AS pen, s.yellow AS jaunes, s.red AS rouges, s.minutes FROM player_stats s JOIN players p ON p.id=s.player_id "
         "LEFT JOIN teams t ON t.id=s.team_id WHERE s.competition_id=? AND s.season=? ")
    return {"buteurs": db.query(q + "AND s.goals > 0 ORDER BY s.goals DESC, s.minutes ASC LIMIT 20", (comp, season)),
            "passeurs": db.query(q + "AND s.assists > 0 ORDER BY s.assists DESC, s.minutes ASC LIMIT 20", (comp, season)),
            "cartons": db.query(q + "AND (COALESCE(s.yellow,0) + COALESCE(s.red,0)) > 0 ORDER BY COALESCE(s.red,0)*3 + COALESCE(s.yellow,0) DESC LIMIT 20",
                                (comp, season))}


def flair_record(cards: list[dict]) -> dict:
    """Réussite du pronostic Flair figé avant le match (favori 1/N/2) sur les matchs terminés de la compétition."""
    done = [c for c in cards if c["status"] == "terminé" and c.get("official_palier") and c.get("probs") and c.get("fthg") is not None]
    hits = sum(1 for c in done if max(c["probs"], key=c["probs"].get) == OUT(c["fthg"], c["ftag"]))
    return {"n": len(done), "justes": hits, "taux": round(hits / len(done), 3) if done else None}


def _transfer_rows(since_days: int = 200) -> list[dict]:
    since = (datetime.now(timezone.utc) - timedelta(days=since_days)).date().isoformat()
    return db.query("SELECT player_name AS joueur, date, type, in_name, in_logo, out_name, out_logo, in_apif, out_apif "
                    "FROM transfers WHERE date >= ? ORDER BY date DESC, id DESC LIMIT 1500", (since,))


def kind_of(t: str | None) -> str:
    s = (t or "").lower()
    if "back from loan" in s or "return from loan" in s or "retour" in s:
        return "retour de prêt"
    if "loan" in s or "prêt" in s:
        return "prêt"
    if "free" in s or "libre" in s:
        return "libre"
    if re.search(r"\d", s):
        return "transfert payant"
    return "transfert"


def amount(t: str | None) -> str | None:
    s = (t or "").strip()
    return s.replace("M", " M").replace("K", " k") if re.search(r"\d", s) and ("€" in s or "$" in s or "£" in s) else None


def mercato_news(limit: int = 80, since_days: int = 10) -> list[dict]:
    since = (datetime.now(timezone.utc) - timedelta(days=since_days)).isoformat()
    rows = db.query("SELECT source, title, link, published FROM news_items WHERE fetched_at >= ? ORDER BY COALESCE(published, fetched_at) DESC LIMIT 20000",
                    (since,))
    out, per = [], {}
    for r in rows:
        t = f" {r['title'].lower()} "
        if any(w in t for w in MERCATO_WORDS) and per.get(r["source"], 0) < 12:
            per[r["source"]] = per.get(r["source"], 0) + 1
            out.append(r)
        if len(out) >= limit:
            break
    return out


def _league_team_names(comp: str, season: str, tab: dict) -> tuple[set[str], list[int]]:
    names = {normalize(x["equipe"]) for g in tab.get("groupes") or [] for x in g["lignes"] if x.get("equipe")}
    ids = [r["id"] for r in db.query("SELECT DISTINCT t.id, t.name FROM matches m JOIN teams t ON t.id IN (m.home_id, m.away_id) "
                                     "WHERE m.competition_id=? AND m.season=?", (comp, season))]
    names |= {normalize(r["name"]) for r in db.query(
        f"SELECT name FROM teams WHERE id IN ({','.join('?' * len(ids))})", ids)} if ids else set()
    names |= {r["team_name"] and normalize(r["team_name"]) for r in db.query("SELECT team_name FROM transfer_sync WHERE competition_id=?", (comp,))}
    return {n for n in names if n}, ids


def build(cards: list[dict], data: Path) -> dict:
    season = current_season()
    comps = {r["id"]: r for r in db.query("SELECT id, name, country, kind, emoji, sort_order FROM competitions")}
    transfers = _transfer_rows()
    news = mercato_news()
    summary = []
    for code in settings.competitions:
        meta = comps.get(code) or {"id": code, "name": code, "country": "", "kind": "league", "emoji": "⚽", "sort_order": 99}
        cc = [c for c in cards if c["competition_id"] == code]
        now = datetime.now(timezone.utc).isoformat()
        up = sorted((c for c in cc if c["status"] != "terminé" and c["utc_date"] > now), key=lambda c: c["utc_date"])
        res = sorted((c for c in cc if c["status"] == "terminé"), key=lambda c: c["utc_date"], reverse=True)
        tab = table(code, season)
        names, ids = _league_team_names(code, season, tab)
        tr = [t for t in transfers if normalize(t["in_name"] or "") in names or normalize(t["out_name"] or "") in names][:60]
        for t in tr:
            t["genre"], t["montant"] = kind_of(t["type"]), amount(t["type"])
        team_names = [r["name"] for r in db.query(f"SELECT name FROM teams WHERE id IN ({','.join('?' * len(ids))})", ids)] if ids else []
        try:
            press = intuition.headlines_for(team_names, since_days=3, team_ids=ids, per_source=3, limit=30) if team_names else []
        except Exception:
            press = []
        rec = flair_record(cc)
        page = {
            "code": code, "nom": meta["name"], "pays": meta["country"], "type": meta["kind"], "saison": season,
            "generated_at": db.utcnow(), "classement": tab, "a_venir": [c["id"] for c in up], "resultats": [c["id"] for c in res],
            "joueurs": players(code, season), "tendances": trends(code, season), "flair": rec,
            "transferts": tr, "presse": press,
        }
        _write(data / "ligue" / f"{code}.json", page)
        leader = ((tab.get("groupes") or [{}])[0].get("lignes") or [{}])[0] if tab.get("groupes") else {}
        summary.append({"code": code, "nom": meta["name"], "pays": meta["country"], "type": meta["kind"], "ordre": meta["sort_order"],
                        "a_venir": len(up), "prochain": up[0]["utc_date"] if up else None,
                        "leader": {"equipe": leader.get("equipe"), "logo": leader.get("logo"), "pts": leader.get("pts")} if leader else None,
                        "flair": rec, "transferts": len(tr)})
    summary.sort(key=lambda x: x["ordre"])
    _write(data / "ligues.json", {"generated_at": db.utcnow(), "saison": season, "ligues": summary})
    league_of: dict[str, str] = {}
    for code in settings.competitions:
        if (comps.get(code) or {}).get("kind") == "league":
            for r in db.query("SELECT team_name FROM transfer_sync WHERE competition_id=?", (code,)):
                if r["team_name"]:
                    league_of[normalize(r["team_name"])] = code
    allt = []
    for t in transfers[:400]:
        t = dict(t, genre=kind_of(t["type"]), montant=amount(t["type"]))
        t["ligues"] = sorted({league_of.get(normalize(t["in_name"] or "")), league_of.get(normalize(t["out_name"] or ""))} - {None})
        allt.append(t)
    _write(data / "transferts.json", {"generated_at": db.utcnow(), "transferts": allt, "actus": news,
                                      "note": "Transferts officiels (API-Football) des 5 grands championnats, et titres « mercato » de la presse (rumeurs comprises)."})
    return {"ligues": len(summary), "transferts": len(allt), "actus": len(news)}
