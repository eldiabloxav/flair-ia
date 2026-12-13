"""Module I (côté robot) — envoie matchs, cotes du jeu et résultats à Supabase.

Facultatif : sans SUPABASE_URL + SUPABASE_SERVICE_KEY, rien n'est envoyé et
l'app propose seulement le jeu « Toi vs l'IA » en solo sur l'appareil.
Les cotes du jeu sont des cotes VIRTUELLES « justes » (sans marge), figées et
horodatées à chaque mise à jour ; un pari garde la cote du moment où il est
placé. Aucun argent réel, aucun lot.
"""
from __future__ import annotations

import os

import httpx


def enabled() -> bool:
    return bool(os.environ.get("SUPABASE_URL") and os.environ.get("SUPABASE_SERVICE_KEY"))


def _headers() -> dict:
    key = os.environ["SUPABASE_SERVICE_KEY"]
    return {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json",
            "Prefer": "resolution=merge-duplicates,return=minimal"}


def push(cards: list[dict]) -> dict:
    if not enabled():
        return {"ignoré": "Supabase non configuré (jeu entre amis désactivé, mode solo seulement)"}
    url = os.environ["SUPABASE_URL"].rstrip("/")
    rows = []
    for c in cards:
        go = c.get("game_odds") or {}
        rows.append({"id": c["id"], "competition": c["competition"], "home": c["home"], "away": c["away"],
                     "kickoff": c["utc_date"], "status": c["status"], "fthg": c.get("fthg"), "ftag": c.get("ftag"),
                     "odds_h": go.get("H"), "odds_d": go.get("D"), "odds_a": go.get("A"), "odds_at": go.get("at"),
                     "ai_pick": c.get("pick")})
    r = httpx.post(f"{url}/rest/v1/matches", headers=_headers(), json=rows, timeout=30)
    r.raise_for_status()
    s = httpx.post(f"{url}/rest/v1/rpc/settle_bets", headers=_headers(), json={}, timeout=30)
    s.raise_for_status()
    return {"matchs envoyés": len(rows), "paris réglés": s.text[:50]}
