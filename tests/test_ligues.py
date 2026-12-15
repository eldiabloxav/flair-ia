"""Tests : classements, transferts et pages Championnats / Mercato."""
import json
import os
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ.setdefault("FLAIR_DATA_DIR", tempfile.mkdtemp())
os.environ["AUTO_UPDATE_HOURS"] = "0"

from moteur import db  # noqa: E402
from moteur.flair import ligues  # noqa: E402
from moteur.services import store, teams  # noqa: E402
from moteur.sources import api_football  # noqa: E402

db.init_db()


def _row(rank, tid, name, pts):
    side = {"played": 15, "win": 10, "draw": 3, "lose": 2, "goals": {"for": 30, "against": 12}}
    return {"rank": rank, "team": {"id": tid, "name": name, "logo": f"https://logo/{tid}.png"}, "points": pts, "goalsDiff": 18,
            "group": "Ligue 1", "form": "WWDLW", "description": "Ligue des champions" if rank == 1 else None,
            "all": side, "home": side, "away": side}


def test_classement_et_transferts(monkeypatch):
    season = store.current_season()
    today = datetime.now(timezone.utc).date()

    def fake(path, params, ttl=180, force=False):
        if path == "/standings":
            return [{"league": {"standings": [[_row(1, 85, "Paris Saint Germain", 36), _row(2, 81, "Marseille", 31)]]}}]
        if path == "/transfers":
            return [{"player": {"id": 1, "name": "Joueur Test"}, "transfers": [
                {"date": (today - timedelta(days=20)).isoformat(), "type": "€ 25M",
                 "teams": {"in": {"id": 85, "name": "Paris Saint Germain", "logo": "x"}, "out": {"id": 50, "name": "Benfica", "logo": "y"}}},
                {"date": "2015-07-01", "type": "Loan", "teams": {"in": {"id": 81, "name": "Marseille"}, "out": {"id": 9, "name": "Vieux club"}}}]}]
        return []
    monkeypatch.setattr(api_football, "_get", fake)
    assert api_football.sync_standings("FL1", int(season[:4]), season) == 2
    assert api_football.sync_transfers(max_teams=10) == 2       # 1 transfert récent × 2 clubs lus (même ligne mise à jour)
    rows = db.query("SELECT * FROM transfers")
    assert len(rows) == 1 and rows[0]["player_name"] == "Joueur Test"   # le vieux transfert est ignoré
    assert api_football.sync_transfers(max_teams=10) == 0       # chaque club n'est relu qu'une fois par jour

    out = Path(tempfile.mkdtemp())
    card = {"id": 1, "competition_id": "FL1", "status": "terminé", "utc_date": "2026-12-01T20:00:00+00:00", "official_palier": "H-1",
            "probs": {"H": 0.6, "D": 0.25, "A": 0.15}, "fthg": 2, "ftag": 1}
    res = ligues.build([card], out)
    assert res["ligues"] >= 1
    page = json.loads((out / "ligue" / "FL1.json").read_text(encoding="utf-8"))
    assert page["classement"]["source"] == "officiel"
    assert page["classement"]["groupes"][0]["lignes"][0]["equipe"] == "Paris Saint Germain"
    assert page["flair"] == {"n": 1, "justes": 1, "taux": 1.0}
    assert page["transferts"] and page["transferts"][0]["genre"] == "transfert payant"
    tr = json.loads((out / "transferts.json").read_text(encoding="utf-8"))
    assert tr["transferts"][0]["ligues"] == ["FL1"]


def test_classement_calcule_en_secours():
    season = store.current_season()
    a = teams.resolve_team("Equipe Alpha", "Spain", source="t")
    b = teams.resolve_team("Equipe Beta", "Spain", source="t")
    store.upsert_match("PD", a, b, (datetime.now(timezone.utc) - timedelta(days=2)).isoformat(), "t", status="FINISHED", fthg=0, ftag=2)
    t = ligues.table("PD", season)
    assert t["source"] == "calculé"
    top = t["groupes"][0]["lignes"][0]
    assert top["equipe"] == "Equipe Beta" and top["pts"] == 3 and top["ext"]["g"] == 1


def test_genre_et_montant():
    assert ligues.kind_of("Loan") == "prêt" and ligues.kind_of("Back from Loan") == ligues.kind_of("Return from loan") == "retour de prêt"
    assert ligues.kind_of("Free") == "libre" and ligues.amount("€ 25M") == "€ 25 M"


def test_doublons_fusionnes():
    from moteur.services import dedupe
    when = (datetime.now(timezone.utc) + timedelta(days=2)).replace(hour=20, minute=0, second=0, microsecond=0)
    braga = teams.resolve_team("SC Braga Test", "Portugal", source="t")
    eg1 = teams.resolve_team("Egnatia Rrogozhine Test", "Albania", source="a")
    eg2 = teams.resolve_team("KF Egnatia Test", "Albania", source="b")
    m1 = store.upsert_match("ECL", braga, eg1, when.isoformat(), "a", status="SCHEDULED")
    m2 = store.upsert_match("ECL", braga, eg2, when.isoformat(), "b", status="SCHEDULED", apif_id=987654)
    assert m1 != m2
    res = dedupe.auto_merge()
    assert len(res) == 1 and "→" in res[0]
    left = db.query("SELECT id, away_id, apif_id FROM matches WHERE id IN (?,?)", (m1, m2))
    assert len(left) == 1 and left[0]["apif_id"] == 987654
    assert dedupe.find_pairs() == []
    # la prochaine fois, l'autre nom est reconnu directement
    assert teams.resolve_team("KF Egnatia Test", "Albania", source="c") == teams.resolve_team("Egnatia Rrogozhine Test", "Albania", source="c")


def test_doublons_deux_noms_differents():
    from moteur.services import dedupe
    when = (datetime.now(timezone.utc) + timedelta(days=2)).replace(hour=21, minute=0, second=0, microsecond=0)
    a1 = teams.resolve_team("Twentex", "Netherlands", source="a"); b1 = teams.resolve_team("Kairatx Almaty", "Kazakhstan", source="a")
    a2 = teams.resolve_team("FC Twentex Enschede", "Netherlands", source="b"); b2 = teams.resolve_team("FC Kairatx", "Kazakhstan", source="b")
    m1 = store.upsert_match("ECL", a1, b1, when.isoformat(), "a", status="SCHEDULED")
    store.upsert_match("ECL", a2, b2, when.isoformat(), "b", status="SCHEDULED")
    assert len(dedupe.auto_merge()) == 2
    assert db.query("SELECT id FROM matches WHERE competition_id='ECL' AND utc_date=?", (when.isoformat(),)) == [{"id": m1}] or \
        len(db.query("SELECT id FROM matches WHERE competition_id='ECL' AND utc_date=?", (when.isoformat(),))) == 1


def test_cles_de_cotes_reelles():
    from moteur.flair import market
    assert market.app_key("1X2", "D", 0) == "N" and market.app_key("OU", "O", 2.5) == "+2.5" and market.app_key("OU", "U", 1.5) == "-1.5"
    assert market.app_key("OU", "O", 2.25) is None and market.app_key("BTTS", "Y", 0) == "BTTS_O"
    assert market.is_fr_book("Betclic (FR)") and not market.is_fr_book("Winamax (DE)")


def test_concurrence_archive():
    from moteur.flair import concurrence, journal
    out = Path(tempfile.mkdtemp())
    a = teams.resolve_team("Club Conc A", "France", source="t"); b = teams.resolve_team("Club Conc B", "France", source="t")
    ko = datetime.now(timezone.utc) - timedelta(days=1)
    mid = store.upsert_match("FL1", a, b, ko.isoformat(), "t", status="FINISHED", fthg=2, ftag=0)
    snap = {"match_id": mid, "final_probs": {"H": 0.6, "D": 0.25, "A": 0.15}, "model_probs": {"H": 0.5, "D": 0.3, "A": 0.2},
            "market_probs": None, "ai_probs": {"Claude": {"H": 0.3, "D": 0.4, "A": 0.3}}, "likely_score": "1-0"}
    journal.freeze(out, mid, "H-3", snap, now=ko - timedelta(hours=3)) if "now" in journal.freeze.__code__.co_varnames else journal.freeze(out, mid, "H-3", snap)
    items = journal.load_all(out, mid)
    for it in items:
        it["published_at"] = (ko - timedelta(hours=3)).isoformat()
    import moteur.flair.journal as J
    orig = J.load_all
    J.load_all = lambda d, i: items if i == mid else orig(d, i)
    J_verify = J.verify
    J.verify = lambda x: True
    try:
        res = concurrence.build(out)
    finally:
        J.load_all = orig; J.verify = J_verify
    r = next(x for x in res["matchs"] if x["id"] == mid)
    assert r["resultat"] == "H" and r["pronos"]["Flair"]["pick"] == "H" and r["pronos"]["Claude"]["pick"] == "D"
    cl = {c["nom"]: c for c in res["classement"]}
    assert cl["Flair"]["justes"] >= 1 and cl["Claude"]["n"] >= 1
