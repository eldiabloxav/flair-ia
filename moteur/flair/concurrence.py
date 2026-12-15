"""Rubrique « Concurrence IA » : les pronostics de chaque concurrent, match par match, archivés pour toujours.

Concurrents côté robot : Flair (synthèse), le modèle statistique, le marché, et chaque IA (Claude, Gemini, Mistral).
Pour un match terminé, on prend la version OFFICIELLE (la dernière figée avant le coup d'envoi) : personne ne
peut changer d'avis après coup. Pour un match à venir, on montre la dernière version publiée.
L'utilisateur ajoute ses propres pronostics dans l'app ; la comparaison se fait sur les mêmes matchs.

Produit data/concurrence.json : { matchs: [...], classement: [...], par_mois: {...} }.
Le fichier est recalculé à chaque passage à partir des prédictions figées (dossier predictions/, jamais effacé) :
l'archive est donc complète depuis le premier match suivi.
"""
from __future__ import annotations

from collections import defaultdict
from pathlib import Path

from .. import db
from . import journal

OUT = lambda h, a: "H" if h > a else "D" if h == a else "A"  # noqa: E731


def _pick(p: dict | None) -> dict | None:
    if not p or not all(k in p for k in "HDA"):
        return None
    k = max("HDA", key=lambda s: p[s])
    return {"pick": k, "p": round(p[k], 3), "probs": {s: round(p[s], 3) for s in "HDA"}}


def build(data: Path) -> dict:
    pdir = data / "predictions"
    rows = []
    for d in sorted(pdir.iterdir()) if pdir.exists() else []:
        if not d.is_dir() or not d.name.isdigit():
            continue
        m = db.query_one("SELECT m.id, m.utc_date, m.status, m.fthg, m.ftag, m.competition_id, c.name AS comp, th.name AS home, ta.name AS away "
                         "FROM matches m JOIN teams th ON th.id=m.home_id JOIN teams ta ON ta.id=m.away_id "
                         "LEFT JOIN competitions c ON c.id=m.competition_id WHERE m.id=?", (int(d.name),))
        if not m:
            continue
        items = journal.load_all(data, m["id"])
        if not items:
            continue
        done = m["status"] == "FINISHED" and m["fthg"] is not None
        ref = journal.official(items, m["utc_date"]) if done else items[-1]
        if not ref:
            continue
        comp = {"Flair": _pick(ref.get("final_probs")), "Modèle": _pick(ref.get("model_probs")), "Marché": _pick(ref.get("market_probs"))}
        for name, p in (ref.get("ai_probs") or {}).items():
            comp[name] = _pick(p)
        rows.append({"id": m["id"], "date": m["utc_date"], "comp": m["comp"] or m["competition_id"], "comp_id": m["competition_id"],
                     "home": m["home"], "away": m["away"], "fini": done,
                     "score": f"{m['fthg']}-{m['ftag']}" if done else None, "resultat": OUT(m["fthg"], m["ftag"]) if done else None,
                     "palier": ref.get("palier"), "score_flair": ref.get("likely_score"),
                     "pronos": {k: v for k, v in comp.items() if v}})
    rows.sort(key=lambda r: r["date"], reverse=True)
    # Classement des concurrents du robot sur tous les matchs terminés (l'app y ajoute l'utilisateur)
    tot = defaultdict(lambda: {"n": 0, "justes": 0})
    month = defaultdict(lambda: defaultdict(lambda: {"n": 0, "justes": 0}))
    for r in rows:
        if not r["fini"]:
            continue
        for name, pr in r["pronos"].items():
            ok = pr["pick"] == r["resultat"]
            tot[name]["n"] += 1
            tot[name]["justes"] += ok
            month[r["date"][:7]][name]["n"] += 1
            month[r["date"][:7]][name]["justes"] += ok
    classement = sorted(({"nom": k, **v, "taux": round(v["justes"] / v["n"], 3)} for k, v in tot.items() if v["n"]),
                        key=lambda x: (-x["taux"], -x["n"]))
    return {"generated_at": db.utcnow(), "matchs": rows, "classement": classement,
            "par_mois": {mo: {k: dict(v) for k, v in d.items()} for mo, d in sorted(month.items(), reverse=True)},
            "regle": "Version officielle = dernière version figée avant le coup d'envoi. Pronostic = issue 1/N/2 la plus probable."}
