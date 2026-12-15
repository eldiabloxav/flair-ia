"""Module K (partie « Marché ») — les cotes comme DONNÉES d'information.

Aucun lien d'opérateur, aucun bouton « parier ». On convertit les cotes en
probabilités implicites, on retire la marge et on calcule un consensus.

Méthode de retrait de la marge : normalisation proportionnelle
(p = (1/cote) / somme des 1/cote). Pourquoi : c'est la plus simple à
expliquer et à vérifier ; sur des marchés à 2 ou 3 issues avec des marges de
2 à 6 %, l'écart avec des méthodes plus fines (Shin, puissance) reste de
l'ordre du point de pourcentage. Pinnacle, bookmaker à faible marge réputé
le plus « juste », sert de référence s'il est présent, sinon la moyenne.
"""
from __future__ import annotations

import re
from collections import defaultdict

from .. import db
from ..services import models

MARKET_LABELS = {"1X2": "Résultat 1/N/2", "OU": "Total de buts (plus/moins)", "BTTS": "Les deux équipes marquent",
                 "AH": "Handicap asiatique"}
SEL_LABELS = {"H": "1", "D": "N", "A": "2", "O": "Plus", "U": "Moins", "Y": "Oui", "N": "Non"}
# Marchés demandés par le cahier des charges, à afficher « indisponible » s'ils n'existent pas dans nos sources
WANTED_MARKETS = ["1X2", "Double chance", "Remboursé si nul", "Handicap européen", "AH", "Score exact",
                  "Mi-temps / fin de match", "OU", "BTTS", "Buts par équipe", "Buteur", "Cartons", "Corners", "Tirs"]
DERIVED = {"Double chance": "calculée depuis le 1/N/2", "Remboursé si nul": "calculée depuis le 1/N/2"}
ANOMALY_POINTS = 5.0
# Opérateurs agréés en France (ANJ) : seules leurs cotes servent aux value bets et aux tickets,
# puisque ce sont les seules auxquelles un parieur en France a accès.
FR_BOOKS = ("betclic", "winamax", "pmu", "unibet (fr)", "unibet fr", "netbet", "parions", "zebet", "genybet", "vbet",
            "feelingbet", "olybet", "circus", "dazn", "betsson (fr)", "bwin (fr)", "bet365 (fr)", "pokerstars")


def is_fr_book(name: str) -> bool:
    n = (name or "").lower()
    pays = re.search(r"\((\w{2})\)", n)
    if pays:  # « Winamax (DE) », « Unibet (SE) »… : version étrangère, inaccessible depuis la France
        return pays.group(1) == "fr"
    return any(b in n for b in FR_BOOKS)  # un mouvement de plus de 5 points de % est signalé (indice de contexte, pas une preuve)


def app_key(market: str, sel: str, line) -> str | None:
    """Clé de marché de l'app : 1/N/2, +x.5/-x.5 (total de buts), BTTS_O/BTTS_N."""
    if market == "1X2":
        return {"H": "1", "D": "N", "A": "2"}.get(sel)
    if market == "BTTS":
        return {"Y": "BTTS_O", "N": "BTTS_N"}.get(sel)
    if market == "OU" and line is not None and abs(line * 2 - round(line * 2)) < 1e-9 and round(line * 2) % 2 == 1:
        return ("+" if sel == "O" else "-") + f"{line:g}"
    return None


def _fair(prices: dict, sels: tuple) -> dict | None:
    if not all(prices.get(s) for s in sels):
        return None
    inv = {s: 1 / prices[s] for s in sels}
    tot = sum(inv.values())
    return {s: inv[s] / tot for s in sels} | {"_margin": tot - 1}


def _consensus(rows: list[dict]) -> dict | None:
    """Consensus 1/N/2 sans marge pour un ensemble de lignes de cotes."""
    per_book: dict = defaultdict(dict)
    for o in rows:
        if o["market"] == "1X2" and o["bookmaker"] not in models.SYNTHETIC_BOOKS:
            per_book[o["bookmaker"]][o["selection"]] = o["price"]
    fairs = {b: f for b, p in per_book.items() if (f := _fair(p, ("H", "D", "A")))}
    if not fairs:
        return None
    if "Pinnacle" in fairs:
        ref, f = "Pinnacle", fairs["Pinnacle"]
        probs = {s: f[s] for s in "HDA"}
    else:
        ref = "moyenne des bookmakers"
        probs = {s: sum(f[s] for f in fairs.values()) / len(fairs) for s in "HDA"}
    return {"probs": probs, "reference": ref, "books": len(fairs),
            "avg_margin": sum(f["_margin"] for f in fairs.values()) / len(fairs)}


def match_market(match_id: int) -> dict:
    rows = db.query("SELECT bookmaker, market, selection, line, price, kind, fetched_at, source FROM odds "
                    "WHERE match_id=? ORDER BY fetched_at", (match_id,))
    if not rows:
        return {"available": False, "reason": "aucune cote collectée pour ce match", "missing_markets": WANTED_MARKETS}
    opening = [r for r in rows if r["kind"] == "open"]
    closing = [r for r in rows if r["kind"] == "close"]
    latest = models.latest_odds(match_id)
    cons_open, cons_now, cons_close = _consensus(opening), _consensus(latest), _consensus(closing)

    # Mouvements horodatés du consensus (un point par date de collecte)
    by_time: dict = defaultdict(list)
    for r in rows:
        by_time[r["fetched_at"]].append(r)
    movements = []
    for t in sorted(by_time):
        c = _consensus(by_time[t])
        if c:
            movements.append({"at": t, "probs": {s: round(c["probs"][s], 4) for s in "HDA"}, "books": c["books"]})

    anomalies = []
    if cons_open and cons_now:
        for s in "HDA":
            delta = 100 * (cons_now["probs"][s] - cons_open["probs"][s])
            if abs(delta) >= ANOMALY_POINTS:
                anomalies.append({"selection": SEL_LABELS[s], "points": round(delta, 1),
                                  "note": "mouvement important du marché depuis l'ouverture (indice, pas une preuve)"})

    # Tableau par marché / bookmaker (dernière valeur connue)
    table: dict = defaultdict(lambda: defaultdict(dict))
    for o in latest:
        if o["bookmaker"] in models.SYNTHETIC_BOOKS:
            continue
        key = f"{SEL_LABELS.get(o['selection'], o['selection'])}" + (f" {o['line']:g}" if o["market"] in ("OU", "AH") else "")
        table[o["market"]][o["bookmaker"]][key] = o["price"]
    present = set(table)
    derived = {}
    if cons_now:
        p = cons_now["probs"]
        derived["Double chance"] = {"1N": p["H"] + p["D"], "N2": p["D"] + p["A"], "12": p["H"] + p["A"]}
        derived["Remboursé si nul"] = {"1": p["H"] / (p["H"] + p["A"]), "2": p["A"] / (p["H"] + p["A"])}
    missing = [m for m in WANTED_MARKETS if m not in present and m not in derived]
    # Meilleure cote observée par issue (sert au calcul des value bets)
    best: dict = {}
    for o in latest:
        if o["bookmaker"] in models.SYNTHETIC_BOOKS or not o["price"] or "exchange" in o["bookmaker"].lower() \
                or "betfair" in o["bookmaker"].lower():
            continue  # bourses de paris exclues : cotes hors commission, non proposées en France
        if not is_fr_book(o["bookmaker"]):
            continue  # cote d'un opérateur non agréé en France : inutilisable pour un parieur en France
        key = {("1X2", "H"): "H", ("1X2", "D"): "D", ("1X2", "A"): "A", ("BTTS", "Y"): "BTTS_Y",
               ("BTTS", "N"): "BTTS_N"}.get((o["market"], o["selection"]))
        if o["market"] == "OU" and abs((o["line"] or 0) - 2.5) < 1e-9:
            key = "O25" if o["selection"] == "O" else "U25"
        if key and (key not in best or o["price"] > best[key]["price"]):
            best[key] = {"price": o["price"], "book": o["bookmaker"]}
    # Cotes réelles des opérateurs agréés en France, dans les clés de l'app (1, N, 2, +2.5, BTTS_O…)
    real, fr_table = {}, defaultdict(dict)
    for o in latest:
        if o["bookmaker"] in models.SYNTHETIC_BOOKS or not o["price"] or not is_fr_book(o["bookmaker"]):
            continue
        k = app_key(o["market"], o["selection"], o["line"])
        if not k:
            continue
        book = re.sub(r"\s*\(fr\)\s*$", "", o["bookmaker"], flags=re.I).strip()
        fr_table[book][k] = o["price"]
        if k not in real or o["price"] > real[k]["price"]:
            real[k] = {"price": o["price"], "book": book, "at": o["fetched_at"]}
    sources = sorted({r["source"] or "?" for r in rows})
    return {
        "available": True,
        "method": "normalisation proportionnelle ; référence Pinnacle si présent, sinon moyenne",
        "opening": cons_open, "current": cons_now, "closing": cons_close,
        "movements": movements[-60:], "anomalies": anomalies,
        "markets": {m: {"label": MARKET_LABELS.get(m, m), "books": {b: dict(v) for b, v in bk.items()}}
                    for m, bk in table.items()},
        "derived": derived, "missing_markets": missing, "sources": sources, "best": best,
        "real": real, "fr_table": {b: dict(v) for b, v in fr_table.items()},
        "last_fetch": rows[-1]["fetched_at"],
    }
