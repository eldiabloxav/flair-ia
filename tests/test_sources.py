"""Tests repris de Mes paris foot : sources et rapprochement des équipes."""
import os
import tempfile

os.environ["FLAIR_DATA_DIR"] = tempfile.mkdtemp()
os.environ["AUTO_UPDATE_HOURS"] = "0"

import pytest  # noqa: E402

from moteur import db  # noqa: E402
from moteur.services import models, store, teams  # noqa: E402
from moteur.sources import footballdata_org, highlightly, odds_api  # noqa: E402

db.init_db()


def test_normalisation_et_alias():
    a = teams.resolve_team("Man United", "England", source="t")
    assert teams.resolve_team("Manchester United FC", "England", source="t") == a
    assert teams.resolve_team("Man Utd", "England", source="t") == a
    psg = teams.resolve_team("Paris SG", "France", source="t")
    pfc = teams.resolve_team("Paris FC", "France", source="t")
    assert psg != pfc
    assert teams.resolve_team("Paris Saint-Germain FC", "France", source="t") == psg
    assert teams.resolve_team("FC Bayern München", "Germany", source="t") == teams.resolve_team("Bayern Munich", "Germany", source="t")





def test_matrice_poisson_coherente():
    mk = models.markets_from_matrix(models.score_matrix(1.6, 1.1, -0.08))
    assert abs(sum(mk["1X2"].values()) - 1) < 1e-9
    assert mk["1X2"]["H"] > mk["1X2"]["A"]
    assert abs(mk["OU"]["2.5"]["O"] + mk["OU"]["2.5"]["U"] - 1) < 1e-9
    lh, la = models.lambdas_from_win_expectancy(0.5, 2.6)
    assert abs(lh - la) < 0.25


def test_marche_sans_marge():
    rows = [{"bookmaker": "Pinnacle", "market": "1X2", "selection": s, "line": 0.0, "price": p}
            for s, p in (("H", 2.0), ("D", 3.5), ("A", 4.0))]
    mk = models.market_probs(rows)["1X2"]
    assert abs(sum(mk["probs"].values()) - 1) < 1e-9 and mk["margin"] > 0


def test_lecture_football_data_org(monkeypatch):
    payload_teams = {"teams": [{"id": 524, "name": "Paris Saint-Germain FC", "shortName": "PSG", "tla": "PSG",
                                "crest": "https://crests/524.png", "venue": "Parc des Princes", "address": "24 rue du Commandant Guilbaud Paris 75016",
                                "area": {"name": "France"}}]}
    payload_matches = {"matches": [{"id": 999001, "utcDate": "2026-12-13T20:00:00Z", "status": "TIMED", "matchday": 16, "stage": "REGULAR_SEASON",
                                    "homeTeam": {"id": 524, "name": "Paris Saint-Germain FC", "shortName": "PSG"},
                                    "awayTeam": {"id": 516, "name": "Olympique de Marseille", "shortName": "Marseille"},
                                    "score": {"fullTime": {"home": None, "away": None}, "halfTime": {"home": None, "away": None}},
                                    "referees": [{"name": "Clément Turpin", "type": "REFEREE"}]}]}
    payload_scorers = {"scorers": [{"player": {"id": 7, "name": "Ousmane Dembélé", "nationality": "France"},
                                    "team": {"id": 524, "name": "Paris Saint-Germain FC", "shortName": "PSG"},
                                    "playedMatches": 14, "goals": 11, "assists": 5, "penalties": 2}]}

    def fake(path, params=None, ttl=30, force=False):
        return {"/competitions/FL1/teams": payload_teams, "/competitions/FL1/matches": payload_matches,
                "/competitions/FL1/scorers": payload_scorers}[path]
    monkeypatch.setattr(footballdata_org, "_get", fake)
    c = footballdata_org.sync_teams("FL1", 2026)
    assert footballdata_org.sync_matches("FL1", 2026, c) == 1
    assert footballdata_org.sync_scorers("FL1", 2026, "2026-27", c) == 1
    m = db.query_one("SELECT * FROM matches WHERE fdorg_id=999001")
    assert m["referee"] == "Clément Turpin" and m["status"] == "SCHEDULED" and m["matchday"] == 16
    assert m["home_id"] == teams.resolve_team("Paris SG", "France", create=False)
    s = db.query_one("SELECT * FROM player_stats")
    assert s["goals"] == 11 and s["assists"] == 5


def test_lecture_odds_api(monkeypatch):
    payload = [{"id": "x", "sport_key": "soccer_france_ligue_one", "commence_time": "2026-12-13T20:00:00Z",
                "home_team": "Paris Saint Germain", "away_team": "Marseille",
                "bookmakers": [{"key": "winamax_fr", "title": "Winamax (FR)", "markets": [
                    {"key": "h2h", "outcomes": [{"name": "Paris Saint Germain", "price": 1.45}, {"name": "Marseille", "price": 6.5}, {"name": "Draw", "price": 4.6}]},
                    {"key": "totals", "outcomes": [{"name": "Over", "price": 1.6, "point": 2.5}, {"name": "Under", "price": 2.3, "point": 2.5}]}]}]}]
    monkeypatch.setattr(odds_api, "fetch", lambda *a, **k: payload)
    assert odds_api.sync_comp("FL1") == 5
    m = db.query_one("SELECT id FROM matches WHERE fdorg_id=999001")
    sel = {o["selection"]: o["price"] for o in db.query("SELECT * FROM odds WHERE match_id=? AND market='1X2'", (m["id"],))}
    assert sel == {"H": 1.45, "D": 4.6, "A": 6.5}


def test_lecture_highlightly(monkeypatch):
    payload = {"data": [{"id": 4242, "round": "League Stage - 6", "date": "2026-12-11T17:45:00.000Z",
                         "state": {"description": "Finished", "score": {"current": "2 - 1"}},
                         "homeTeam": {"id": 1, "name": "Real Betis", "logo": "l1"}, "awayTeam": {"id": 2, "name": "Lyon", "logo": "l2"},
                         "league": {"id": 3, "name": "UEFA Europa League"}}], "pagination": {"totalCount": 1}}
    monkeypatch.setattr(highlightly, "league_id", lambda comp, force=False: 3)
    monkeypatch.setattr(highlightly, "_get", lambda *a, **k: payload)
    assert highlightly.sync_cup("EL") == 1
    m = db.query_one("SELECT * FROM matches WHERE hl_id=4242")
    assert (m["fthg"], m["ftag"], m["status"], m["competition_id"]) == (2, 1, "FINISHED", "EL")


def test_saison():
    from datetime import datetime
    assert store.season_of(datetime(2026, 8, 1)) == "2026-27"
    assert store.season_of(datetime(2027, 5, 30)) == "2026-27"


if __name__ == "__main__":
    pytest.main([__file__, "-q"])


def test_api_football_cotes(monkeypatch):
    from moteur import db
    from moteur.sources import api_football as af
    from moteur.services import store
    db.init_db()
    h = db.execute("INSERT INTO teams(name, country) VALUES ('Equipe A','France')")
    a = db.execute("INSERT INTO teams(name, country) VALUES ('Equipe B','France')")
    db.execute("INSERT OR IGNORE INTO competitions(id, name) VALUES ('FL1','Ligue 1')")
    mid = store.upsert_match("FL1", h, a, "2030-01-05T20:00:00+00:00", "test", apif_id=987654)
    page = {"paging": {"total": 1}, "response": [{"fixture": {"id": 987654}, "bookmakers": [
        {"name": "Betclic", "bets": [
            {"id": 1, "values": [{"value": "Home", "odd": "2.10"}, {"value": "Draw", "odd": "3.30"}, {"value": "Away", "odd": "3.60"}]},
            {"id": 5, "values": [{"value": "Over 2.5", "odd": "1.95"}, {"value": "Under 2.5", "odd": "1.85"}]},
            {"id": 8, "values": [{"value": "Yes", "odd": "1.80"}, {"value": "No", "odd": "1.95"}]}]}]}]}
    monkeypatch.setattr(af, "fetch", lambda *a, **k: page)
    monkeypatch.setattr(af.settings, "api_football_key", "x")
    assert af.sync_odds("FL1", 2029, days=1) == 7
    rows = db.query("SELECT market, selection, line, price FROM odds WHERE match_id=? AND source='api-football'", (mid,))
    assert {(r["market"], r["selection"]) for r in rows} == {("1X2", "H"), ("1X2", "D"), ("1X2", "A"), ("OU", "O"), ("OU", "U"), ("BTTS", "Y"), ("BTTS", "N")}
    assert any(r["line"] == 2.5 for r in rows)
