"""Point d'entrée du robot : collecte → calcul → fichiers publics.

Usage :  python -m moteur.run --out sortie            (collecte + calcul)
         python -m moteur.run --out sortie --no-sync  (calcul seul, données déjà en base)

Arborescence produite (publiée telle quelle sur GitHub Pages) :
  data/matches.json            cartes des matchs à venir et récents
  data/match/<id>.json         dossier complet d'un match (module K)
  data/predictions/<id>/<palier>.json   prédictions figées (immuables)
  data/performance.json        page Performance (échecs inclus)
  data/backtest.json           simulation honnête sur les saisons passées
  data/status.json             état des sources, des IA et du robot
  data/og/<id>.png  m/<id>.html   partage (aperçu Open Graph)
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import db
from .config import settings
from .flair import ai, backtest, dossier, groups_backend, intuition, journal, ligues, performance, share
from .flair import report as compte_rendu

AI_PALIERS = tuple(p.strip() for p in os.environ.get("AI_PALIERS", "VEILLE,COMPOS").split(",") if p.strip())


def _write(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=str), encoding="utf-8")
    tmp.replace(path)


def _matches(now: datetime, days_ahead: int, days_back: int) -> list[dict]:
    comps = settings.competitions
    q = ",".join("?" * len(comps))
    return db.query(
        f"SELECT m.id, m.utc_date, m.status, m.competition_id FROM matches m WHERE m.competition_id IN ({q}) "
        "AND m.utc_date BETWEEN ? AND ? ORDER BY m.utc_date",
        (*comps, (now - timedelta(days=days_back)).isoformat(), (now + timedelta(days=days_ahead)).isoformat()))


def _game_odds(d: dict) -> dict | None:
    """Cotes VIRTUELLES du jeu entre amis : justes (sans marge), du marché sinon du modèle."""
    p = d.get("market_consensus") or d.get("model_probs")
    if not p:
        return None
    return {s: round(max(1.01, 1 / max(p[s], 0.01)), 2) for s in "HDA"} | {
        "at": d["fetched_at"], "from": "marché sans marge" if d.get("market_consensus") else "modèle Flair"}


def card(d: dict, items: list[dict], kickoff: str) -> dict:
    m = d["match"]
    probs = d["final_probs"]
    off = journal.official(items, kickoff) if m["status"] == "terminé" else None
    # Match terminé sans version figée avant le coup d'envoi : pas de pronostic affiché (il serait recalculé après coup)
    shown = (off or {}).get("final_probs") if m["status"] == "terminé" else probs
    fav = max(shown, key=shown.get) if shown else None
    row = db.query_one("SELECT fthg, ftag, apif_id FROM matches WHERE id=?", (d["match_id"],))
    return {
        "id": d["match_id"], "competition": m["competition"], "competition_id": m["competition_id"],
        "home": m["home"], "away": m["away"], "home_crest": m["home_crest"], "away_crest": m["away_crest"],
        "utc_date": m["utc_date"], "status": m["status"], "fthg": row["fthg"], "ftag": row["ftag"],
        "probs": shown, "model_probs": d["model_probs"], "market_probs": d["market_consensus"],
        "confidence": (off or {}).get("confidence") or d["confidence"],
        "risk": {"score": d["surprise_risk"]["score"], "level": d["surprise_risk"]["level"]},
        "why": (off or {}).get("why") or d["why"], "likely_score": d["model"].get("likely_score"),
        "pick": fav, "paliers": [x["palier"] for x in items], "official_palier": (off or {}).get("palier"),
        "ai_used": bool(d["ai_probs"]), "data_quality": d["data_quality"],
        "game_odds": _game_odds(d), "updated_at": d["fetched_at"],
        "version": (items[-1]["sha256"][:10] if items else None),
        "value_bets": ((d.get("compte_rendu") or {}).get("value_bets") or [])[:3]
        if m["status"] != "terminé" and datetime.fromisoformat(kickoff) > datetime.now(timezone.utc) else [],
        "best_odds": {k: v for k, v in (((d.get("compte_rendu") or {}).get("cotes") or {}).get("meilleures") or {}).items() if k in ("H", "D", "A")},
        "report_paliers": [x["palier"] for x in items if x["palier"] in journal.SPECIAL],
        "ai_names": sorted((d.get("ai_probs") or {}).keys()),
        "markets": d.get("markets_all") or {}, "ai_markets": d.get("ai_markets") or {},
        "apif_id": row["apif_id"],   # pour les scores en direct (/api/live)
        "real_odds": ((d.get("odds") or {}).get("real") or {}) if m["status"] != "terminé" else {},
        "odds_at": (d.get("odds") or {}).get("last_fetch"),
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--no-sync", action="store_true")
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--now", help="date simulée (tests), ISO 8601")
    args = ap.parse_args(argv)
    root = Path(args.out)
    data = root / "data"
    t0 = time.time()
    db.init_db()
    report = []
    try:
        ai_check = ai.health_check() if not settings.offline else []
    except Exception as exc:
        ai_check = [{"provider": "?", "ok": False, "message": str(exc)[:200]}]
    for c in ai_check:
        print(f"[IA] {c['provider']} ({c.get('model')}) : {'OK' if c['ok'] else 'ÉCHEC'} — {c['message']}")
    if not args.no_sync and not settings.offline:
        from .services import sync
        report = sync.run()
        try:
            report.append({"source": "Flux RSS", "status": "ok", "message": f"{intuition.sync_feeds()} titres"})
        except Exception as exc:
            report.append({"source": "Flux RSS", "status": "erreur", "message": str(exc)[:200]})
    else:
        from .services import models
        models.compute_local_elo(store=False)

    try:  # matchs en double (même rencontre, clubs nommés différemment selon les sources)
        from .services import dedupe
        merges = dedupe.auto_merge(data)
        if merges:
            print("Doublons fusionnés :", "; ".join(merges))
            report.append({"source": "Doublons", "status": "ok", "message": f"{len(merges)} fusion(s) : " + "; ".join(merges)[:250]})
    except Exception as exc:
        report.append({"source": "Doublons", "status": "erreur", "message": str(exc)[:200]})
    now = datetime.fromisoformat(args.now) if args.now else datetime.now(timezone.utc)
    cards, errors = [], []
    for row in _matches(now, args.days, 14):
        mid, kickoff = row["id"], row["utc_date"]
        upcoming = datetime.fromisoformat(kickoff) > now
        try:
            existing = journal.load_all(data, mid)
            have = {x["palier"] for x in existing}
            lu = db.query_one("SELECT COUNT(*) AS n FROM lineups WHERE match_id=? AND kind='officielle'", (mid,))
            pal = journal.due_palier(kickoff, have, bool(lu and lu["n"]), now) if upcoming else None
            new_palier = bool(pal)
            with_ai = bool(new_palier and pal in AI_PALIERS and ai.providers())
            d = dossier.build(mid, with_ai=with_ai)
            if d is None:
                continue
            if new_palier and d["final_probs"]:
                journal.freeze(data, mid, pal, journal.snapshot(d))
            items = journal.load_all(data, mid)
            last = items[-1] if items else None
            if upcoming and not with_ai and last and (last.get("ai") or {}).get("ok"):
                # Entre deux paliers : on garde l'analyse complète (IA + intuition) de la dernière version figée
                d["ai"] = dict(last["ai"], from_palier=last["palier"])
                d["ai_probs"] = last.get("ai_probs") or {}
                d["ai_markets"] = last.get("ai_markets") or d.get("ai_markets")
                d["final_probs"] = last.get("final_probs") or d["final_probs"]
                d["confidence"] = last.get("confidence") or d["confidence"]
                if (last.get("intuition_full") or {}).get("available"):
                    d["intuition_score"] = last["intuition_full"]
            d["history"] = {"paliers": items, "changelog": journal.changelog(items),
                            "official": (journal.official(items, kickoff) or {}).get("palier")}
            _write(data / "match" / f"{mid}.json", d)
            c = card(d, items, kickoff)
            cards.append(c)
            if upcoming and c["probs"]:
                share.share_page(root, {**d["match"], "id": mid}, c["probs"], c["confidence"])
        except Exception as exc:  # un match en erreur ne bloque pas les autres
            errors.append({"match_id": mid, "error": str(exc)[:300]})
            print(f"[erreur] match {mid} : {exc}", file=sys.stderr)

    root.mkdir(parents=True, exist_ok=True)
    (root / "robots.txt").write_text("User-agent: *\nDisallow: /\n", encoding="utf-8")  # période de test : non référencé
    _write(data / "matches.json", {"generated_at": db.utcnow(), "competitions": list(settings.competitions),
                                   "matches": cards})
    try:  # pages Championnats et Mercato : ne bloquent jamais la publication des pronostics
        print("Championnats / mercato :", ligues.build(cards, data))
    except Exception as exc:
        errors.append({"match_id": "ligues", "error": str(exc)[:300]})
        print("[erreur] championnats :", exc, file=sys.stderr)
    tk = compte_rendu.tickets(cards)
    _write(data / "tickets.json", tk)
    # Sélection du jour (≥ 80 % estimés) : aujourd'hui et demain, puis figée une fois pour mesurer sa réussite réelle
    from zoneinfo import ZoneInfo
    paris_now = datetime.now(ZoneInfo("Europe/Paris"))
    days = [paris_now.date().isoformat(), (paris_now + timedelta(days=1)).date().isoformat()]
    sels = [compte_rendu.selection(cards, dday, now) for dday in days]
    for sel in sels:
        fpath = data / "selections" / f"{sel['day']}.json"
        first_ko = min((c["utc_date"] for c in cards if compte_rendu._paris_day(c["utc_date"]) == sel["day"]), default=None)
        veille_18h = sel["day"] != days[0] and paris_now.hour >= 18
        soon = first_ko and (datetime.fromisoformat(first_ko) - now).total_seconds() < 3 * 3600
        if sel["picks"] and not fpath.exists() and (veille_18h or soon or sel["day"] == days[0]):
            _write(fpath, dict(sel, frozen_at=db.utcnow()))
    by_id = {r["id"]: r for r in db.query("SELECT id, status, fthg, ftag FROM matches WHERE status='FINISHED'")}
    # Bilan : on note TOUTES les propositions (avant le match), puis on les vérifie au résultat
    dix = [compte_rendu.ten_tickets(cards, dday, now) for dday in days]
    _write(data / "dix_tickets.json", {"generated_at": db.utcnow(), "days": dix})
    items, combos = compte_rendu.proposals_from(cards, tk, sels, dix)
    compte_rendu.record_proposals(data, items, combos, now)
    _write(data / "bilan.json", dict(compte_rendu.bilan(data, by_id), generated_at=db.utcnow()))
    _write(data / "selection.json", {"generated_at": db.utcnow(), "days": sels,
                                     "track_record": compte_rendu.evaluate_selections(data, by_id)})
    _write(data / "performance.json", performance.compute(data))
    try:  # rubrique Concurrence IA : archive complète des pronostics de chaque concurrent
        from .flair import concurrence
        _write(data / "concurrence.json", concurrence.build(data))
    except Exception as exc:
        errors.append({"match_id": "concurrence", "error": str(exc)[:300]})
    bt_path = data / "backtest.json"
    stale = True
    if bt_path.exists():
        try:
            old = json.loads(bt_path.read_text(encoding="utf-8"))
            stale = datetime.now(timezone.utc) - datetime.fromisoformat(old.get("generated_at", "2000-01-01T00:00:00+00:00")) > timedelta(days=7)
        except Exception:
            stale = True
    rt_path = data / "retro.json"
    if stale or not rt_path.exists():
        from .services.sync import seasons_to_load
        seasons = sorted(seasons_to_load())[1:]  # la plus ancienne sert seulement d'historique
        if stale:
            _write(bt_path, backtest.run(settings.competitions, seasons, db.get_setting_float("model_weight_dc")))
        try:
            _write(rt_path, backtest.retro(settings.competitions, seasons, db.get_setting_float("model_weight_dc")))
        except Exception as exc:  # la rétro-analyse ne doit jamais bloquer la publication
            print("Rétro-analyse impossible :", exc)
    try:
        gb = groups_backend.push(cards)
    except Exception as exc:
        gb = {"erreur": str(exc)[:200]}
    srcs = db.query("SELECT source, status, message, MAX(started_at) AS at FROM sync_log GROUP BY source")
    _write(data / "status.json", {
        "generated_at": db.utcnow(), "duration_s": round(time.time() - t0, 1), "sources": srcs, "run_report": report,
        "errors": errors, "ai": ai.usage_summary(), "ai_check": ai_check,
        "run": {"url": os.environ.get("GITHUB_RUN_URL"), "event": os.environ.get("GITHUB_EVENT"),
                "schedule": "toutes les 30 min (+ veilleur)"}, "groups_backend": gb, "ai_paliers": AI_PALIERS,
        "competitions": list(settings.competitions), "timezone": settings.timezone,
    })
    print(f"OK : {len(cards)} matchs, {len(errors)} erreur(s), {time.time() - t0:.0f} s")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
