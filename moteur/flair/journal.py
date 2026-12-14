"""Module G + règle d'immuabilité — l'étude sur 3 jours et le journal.

Paliers (heures avant le coup d'envoi) :
  J-3 : 48 à 84 h   base + intuition + risque (provisoire)
  J-2 : 24 à 48 h   actualité, absences, météo, arbitre
  J-1 :  6 à 24 h   cotes, avocat du diable (+ IA si configurées)
  H-3 :  2 à  6 h   dernières infos
  H-1 :  0 à  2 h   composition officielle si publiée (+ IA si configurées)

Chaque palier produit UN fichier `predictions/<match_id>/<palier>.json`,
écrit une seule fois puis plus jamais modifié (le code refuse d'écraser).
Le fichier contient son empreinte SHA-256 : toute modification se verrait.
L'historique Git du dépôt de données date chaque publication.

Version notée sur la page Performance : la DERNIÈRE publiée avant le coup
d'envoi (H-1 normalement ; si le robot a raté H-1, c'est H-3, etc.).
"""
from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

PALIERS = [("J-3", 48, 84), ("J-2", 24, 48), ("J-1", 6, 24), ("H-3", 2, 6), ("H-1", 0, 2)]
# Paliers « comptes rendus IA » : la VEILLE à 18 h (heure de Paris) et le jour J après les COMPOS
SPECIAL = ("VEILLE", "COMPOS")
ORDER = ["J-3", "J-2", "J-1", "VEILLE", "H-3", "COMPOS", "H-1"]
VEILLE_HOUR = 18          # heure locale (Europe/Paris) du compte rendu de la veille
COMPOS_MAX_HOURS = 0.9    # ajustement « compos » au plus tôt 54 min avant le match (compos annoncées ~1 h avant)


class ImmutableError(Exception):
    pass


def palier_for(kickoff_iso: str, now: datetime | None = None) -> str | None:
    now = now or datetime.now(timezone.utc)
    hours = (datetime.fromisoformat(kickoff_iso) - now).total_seconds() / 3600
    for name, lo, hi in PALIERS:
        if lo < hours <= hi:
            return name
    return None


def due_palier(kickoff_iso: str, existing: set[str], lineups_official: bool = False,
               now: datetime | None = None, tz: str = "Europe/Paris") -> str | None:
    """Le palier à figer MAINTENANT (ou None).

    - COMPOS : le jour J, dès que les compositions officielles sont connues (≤ 1 h 30 avant),
      sinon au plus tard 54 min avant le coup d'envoi ;
    - VEILLE : à partir de 18 h (heure de Paris) la veille du match, tant qu'il reste plus de 1 h 30 ;
    - sinon les paliers statistiques classiques J-3, J-2, J-1, H-3 (sans IA).
    """
    from zoneinfo import ZoneInfo
    now = now or datetime.now(timezone.utc)
    ko = datetime.fromisoformat(kickoff_iso)
    hours = (ko - now).total_seconds() / 3600
    if hours <= 0:
        return None
    if "COMPOS" not in existing and (hours <= COMPOS_MAX_HOURS or (lineups_official and hours <= 1.5)):
        return "COMPOS"
    local_ko = ko.astimezone(ZoneInfo(tz))
    veille = (local_ko - timedelta(days=1)).replace(hour=VEILLE_HOUR, minute=0, second=0, microsecond=0)
    if "VEILLE" not in existing and now >= veille and hours > 1.5:
        return "VEILLE"
    pal = palier_for(kickoff_iso, now)
    if pal and pal != "H-1" and pal not in existing:
        return pal
    return None


def _digest(payload: dict) -> str:
    body = json.dumps({k: v for k, v in payload.items() if k != "sha256"}, sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(body.encode()).hexdigest()


def verify(payload: dict) -> bool:
    return payload.get("sha256") == _digest(payload)


def freeze(out_dir: Path, match_id: int, palier: str, payload: dict) -> Path | None:
    """Écrit la prédiction d'un palier. Ne réécrit JAMAIS un fichier existant."""
    path = out_dir / "predictions" / str(match_id) / f"{palier}.json"
    if path.exists():
        return None
    payload = dict(payload, palier=palier, published_at=datetime.now(timezone.utc).replace(microsecond=0).isoformat())
    payload["sha256"] = _digest(payload)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    if path.exists():  # sécurité en cas d'exécution concurrente
        tmp.unlink()
        raise ImmutableError(f"{path} existe déjà")
    tmp.rename(path)
    return path


def load_all(out_dir: Path, match_id: int) -> list[dict]:
    d = out_dir / "predictions" / str(match_id)
    if not d.exists():
        return []
    items = []
    for f in d.glob("*.json"):
        try:
            items.append(json.loads(f.read_text(encoding="utf-8")))
        except Exception:
            continue
    return sorted(items, key=lambda x: (x.get("published_at") or "", ORDER.index(x["palier"]) if x.get("palier") in ORDER else 99))


def official(items: list[dict], kickoff_iso: str) -> dict | None:
    """La version qui compte : la dernière publiée AVANT le coup d'envoi, et intacte."""
    ok = [x for x in items if x.get("published_at", "9") < kickoff_iso and verify(x)]
    return ok[-1] if ok else None


def changelog(items: list[dict]) -> list[dict]:
    """Journal des changements entre paliers successifs (ce qui a bougé et pourquoi)."""
    out = []
    prev = None
    for x in items:
        entry = {"palier": x["palier"], "at": x["published_at"], "changes": []}
        p = x.get("final_probs") or {}
        if prev is None:
            entry["changes"].append("première publication")
        else:
            pp = prev.get("final_probs") or {}
            for s, lab in (("H", "1"), ("D", "N"), ("A", "2")):
                if p and pp and abs(p[s] - pp[s]) >= 0.02:
                    entry["changes"].append(f"{lab} : {pp[s]:.0%} → {p[s]:.0%}")
            if x.get("confidence") != prev.get("confidence"):
                entry["changes"].append(f"confiance : {prev.get('confidence')} → {x.get('confidence')}")
            r0, r1 = (prev.get("surprise_risk") or {}).get("score"), (x.get("surprise_risk") or {}).get("score")
            if r0 is not None and r1 is not None and abs(r1 - r0) >= 10:
                entry["changes"].append(f"risque de surprise : {r0} → {r1}")
            if x.get("lineups_official") and not prev.get("lineups_official"):
                entry["changes"].append("compositions officielles publiées")
            if not entry["changes"]:
                entry["changes"].append("pas de changement notable")
        out.append(entry)
        prev = x
    return out


def snapshot(dossier: dict) -> dict:
    """Ce qu'on fige à un palier : l'essentiel, pas tout le dossier."""
    lineups = (dossier["official_data"]["compositions"] or {}).get("value")
    return {
        "match_id": dossier["match_id"], "match": dossier["match"],
        "model_version": dossier["model"].get("model_version"),
        "model_probs": dossier["model_probs"], "final_probs": dossier["final_probs"],
        "market_probs": dossier["market_consensus"], "ai_probs": dossier["ai_probs"],
        "ai_disagreements": (dossier.get("ai") or {}).get("disagreements", []),
        "ai_log": (dossier.get("ai") or {}).get("log", []),
        "ai": {k: (dossier.get("ai") or {}).get(k) for k in ("enabled", "ok", "reason", "per_ai", "synthesis", "raw_average",
                                                              "spread_points", "disagreements", "providers",
                                                              "max_shift_points", "errors")},
        "intuition_full": dossier.get("intuition_score"),
        "intuition": {k: dossier["intuition_score"].get(k) for k in ("available", "score", "consensus")},
        "likely_score": dossier["model"].get("likely_score"),
        "expected_goals": dossier["model"].get("expected_goals"),
        "confidence": dossier["confidence"], "surprise_risk": {k: dossier["surprise_risk"][k] for k in ("score", "level", "items")},
        "devils_advocate": dossier["devils_advocate"], "why": dossier["why"],
        "data_quality": dossier["data_quality"], "missing_fields": dossier["missing_fields"],
        "unverified": dossier["unverified"],
        "compte_rendu": dossier.get("compte_rendu"),
        "markets_all": dossier.get("markets_all"), "ai_markets": dossier.get("ai_markets"),
        "lineups_official": isinstance(lineups, list) and any(lu.get("kind") == "officielle" for lu in lineups),
    }
