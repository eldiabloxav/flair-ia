"""Contrôle qualité AVANT publication : si les fichiers produits par le robot sont cassés, on ne publie pas.

Usage : python outils/verifier_sortie.py out
Code de sortie 0 = tout est bon, 1 = problème (la publication est alors annulée).
"""
import json
import sys
from pathlib import Path


def main(root: str) -> int:
    data = Path(root) / "data"
    problems = []
    for name in ("matches.json", "status.json", "performance.json", "tickets.json", "selection.json", "bilan.json"):
        f = data / name
        if not f.exists():
            problems.append(f"{name} absent")
            continue
        try:
            json.loads(f.read_text(encoding="utf-8"))
        except Exception as exc:
            problems.append(f"{name} illisible : {exc}")
    if not problems:
        m = json.loads((data / "matches.json").read_text(encoding="utf-8"))
        if not isinstance(m.get("matches"), list):
            problems.append("matches.json sans liste de matchs")
        elif not m["matches"]:
            problems.append("aucun match produit (sources toutes en panne ?)")
        for c in m.get("matches", [])[:400]:
            p = c.get("probs")
            if p and abs(sum(p.values()) - 1) > 0.02:
                problems.append(f"probabilités incohérentes pour le match {c.get('id')}")
                break
    bad = 0
    for f in (data / "match").glob("*.json") if (data / "match").exists() else []:
        try:
            json.loads(f.read_text(encoding="utf-8"))
        except Exception:
            bad += 1
    if bad:
        problems.append(f"{bad} fiche(s) de match illisible(s)")
    for p in problems:
        print("PROBLÈME :", p)
    print("Contrôle de la sortie :", "OK" if not problems else "ÉCHEC")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1] if len(sys.argv) > 1 else "out"))
