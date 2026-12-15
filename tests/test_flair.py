"""Tests automatiques Flair IA : python -m pytest tests -q"""
import json
import os
import re
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ["FLAIR_DATA_DIR"] = tempfile.mkdtemp()
os.environ["OFFLINE"] = "1"

import pytest  # noqa: E402

from moteur import db  # noqa: E402
from moteur.flair import ai, journal, market, performance, predict, risk, share  # noqa: E402

db.init_db()
ROOT = Path(__file__).resolve().parent.parent


# ---------- Journal immuable et paliers (module G) ----------
def test_paliers():
    ko = datetime(2027, 1, 10, 20, 0, tzinfo=timezone.utc)
    iso = ko.isoformat()
    assert journal.palier_for(iso, ko - timedelta(hours=70)) == "J-3"
    assert journal.palier_for(iso, ko - timedelta(hours=30)) == "J-2"
    assert journal.palier_for(iso, ko - timedelta(hours=10)) == "J-1"
    assert journal.palier_for(iso, ko - timedelta(hours=4)) == "H-3"
    assert journal.palier_for(iso, ko - timedelta(minutes=50)) == "H-1"
    assert journal.palier_for(iso, ko - timedelta(hours=100)) is None
    assert journal.palier_for(iso, ko + timedelta(minutes=1)) is None


def test_prediction_figee_jamais_reecrite(tmp_path):
    p = journal.freeze(tmp_path, 42, "J-1", {"final_probs": {"H": .5, "D": .3, "A": .2}})
    assert p and p.exists()
    first = p.read_text()
    assert journal.freeze(tmp_path, 42, "J-1", {"final_probs": {"H": .9, "D": .05, "A": .05}}) is None
    assert p.read_text() == first
    data = json.loads(first)
    assert journal.verify(data)
    data["final_probs"]["H"] = 0.99  # falsification
    assert not journal.verify(data)


def test_version_officielle_derniere_avant_coup_envoi(tmp_path):
    for pal in ("J-3", "J-1"):
        journal.freeze(tmp_path, 7, pal, {"final_probs": {"H": .4, "D": .3, "A": .3}})
    items = journal.load_all(tmp_path, 7)
    future = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    assert journal.official(items, future)["palier"] == "J-1"
    past = "2000-01-01T00:00:00+00:00"
    assert journal.official(items, past) is None  # publié APRÈS le coup d'envoi = ne compte pas
    log = journal.changelog(items)
    assert log[0]["changes"] == ["première publication"]


# ---------- Marché (module K) ----------
def test_retrait_marge_proportionnel():
    f = market._fair({"H": 2.0, "D": 3.4, "A": 4.0}, ("H", "D", "A"))
    assert abs(f["H"] + f["D"] + f["A"] - 1) < 1e-9 and f["_margin"] > 0
    rows = [{"bookmaker": b, "market": "1X2", "selection": s, "price": p}
            for b in ("A", "B") for s, p in (("H", 2.0), ("D", 3.4), ("A", 4.0))]
    c = market._consensus(rows)
    assert c["books"] == 2 and c["reference"] == "moyenne des bookmakers"


# ---------- IA : JSON strict, ancre, citations (modules D, J) ----------
def test_validation_json_ia():
    ok = ai.validate({"p_home": .5, "p_draw": .3, "p_away": .2, "confidence": "moyen",
                      "adjustments": [{"data_ref": "absences", "points": 3}, {"data_ref": "inventé", "points": 9}],
                      "key_arguments": ["Victoire garantie", "Bonne forme récente"]}, {"absences", "elo"})
    assert len(ok["adjustments"]) == 1 and len(ok["rejected_adjustments"]) == 1
    assert ok["arguments"] == ["Bonne forme récente"]  # mot interdit filtré
    with pytest.raises(ValueError):
        ai.validate({"p_home": .9, "p_draw": .9, "p_away": .9}, set())
    with pytest.raises(ValueError):
        ai.validate({"p_home": "abc"}, set())


def test_ancre_statistique_bornee():
    anchor = {"H": .50, "D": .28, "A": .22}
    out = ai.clamp_to_anchor({"H": .85, "D": .10, "A": .05}, anchor, 10)
    assert abs(sum(out.values()) - 1) < 1e-9
    for s in "HDA":
        assert abs(out[s] - anchor[s]) <= 0.10 + 1e-9  # jamais plus de 10 points d'écart
    same = ai.clamp_to_anchor({"H": .52, "D": .27, "A": .21}, anchor, 10)
    assert abs(same["H"] - .52) < 1e-9  # un avis proche n'est pas modifié


def test_ia_desactivee_sans_cle():
    assert ai.providers() == []
    assert ai.run_protocol(1, {}, {"H": .4, "D": .3, "A": .3})["enabled"] is False


def test_extraction_json_dans_texte():
    assert ai.parse_json('Voici : {"p_home": 0.5} merci') == {"p_home": 0.5}


# ---------- Risque de surprise et confiance (module F) ----------
def _pred(h=.7, d=.18, a=.12):
    return {"probs": {"H": h, "D": d, "A": a}, "expected_goals": {"H": 1.8, "A": .8}, "internal_disagreement": 3}


def test_risque_ne_peut_que_baisser_la_confiance():
    p = _pred()
    levels = ["faible", "moyen", "élevé"]
    base = predict.confidence_level(p, 0, 1.0)
    for r in (10, 35, 70, 100):
        assert levels.index(predict.confidence_level(p, r, 1.0)) <= levels.index(base)


def test_score_risque_et_avocat():
    m = {"home": "A", "away": "B"}
    ctx = {"derby": True, "home": {"warnings": ["seulement 2.5 jours de repos"], "stakes": "5e — milieu de tableau"},
           "away": {"warnings": [], "stakes": "18e — zone rouge (à 2 pt(s) du maintien)"}}
    form_h = [{"result": "D"}, {"result": "D"}, {"result": "V"}]
    mk = {"current": {"probs": {"H": .45, "D": .28, "A": .27}}, "anomalies": [{"selection": "1", "points": -6.0}]}
    r = risk.surprise_risk(m, _pred(), ctx, form_h, [], [], {"precip_mm": 8, "label": "pluie"}, mk, 0.5)
    assert 0 <= r["score"] <= 100 and r["score"] > 60 and r["level"] == "match piégeux"
    assert r["checklist"]["derby"] and r["checklist"]["fatigue"]
    adv = risk.devils_advocate(m, _pred(), r, {"summary": {"n": 6, "home_wins": 2, "away_wins": 3, "draws": 1}})
    assert adv and "3 fois sur 10" in adv[0]


# ---------- Performance (échecs inclus) ----------
def test_metriques_et_auc():
    m = performance._metrics([({"H": .6, "D": .25, "A": .15}, "H"), ({"H": .6, "D": .25, "A": .15}, "A")])
    assert m["n"] == 2 and m["accuracy"] == 50.0 and m["logloss"] > 0
    assert performance._auc([80, 70, 10, 5], [1, 1, 0, 0]) == 1.0
    assert performance._auc([10, 10], [1, 0]) == 0.5


def test_performance_vide(tmp_path):
    out = performance.compute(tmp_path)
    assert out["n_matches"] == 0 and "message" in out


# ---------- Partage, conformité et textes (modules H, C) ----------
def test_texte_partage_avec_mentions():
    t = share.share_text({"home": "A", "away": "B"}, {"H": .5, "D": .3, "A": .2}, "moyen")
    assert "aucun résultat garanti" in t and "18+" in t and "09 74 75 13 13" in t


def test_aucun_mot_interdit_ni_lien_operateur_dans_l_app():
    banned = re.compile(r"\b(quasi sûr|garanti(?!e?s? )|100 ?%|battez les bookmakers)\b", re.I)
    for f in (ROOT / "site").glob("*.js"):
        txt = f.read_text(encoding="utf-8")
        for line in txt.splitlines():
            if "aucun résultat garanti" in line or "Victoire garantie" in line:
                continue
            assert not banned.search(line), f"{f.name}: {line.strip()[:80]}"
        # Liens vers des opérateurs de paris : uniquement ceux agréés par l'ANJ, et toujours avec le message jeu responsable
        anj = {"betclic.fr", "winamax.fr", "unibet.fr", "pmu.fr", "bet365.fr", "netbet.fr", "bwin.fr", "betsson.fr",
               "circusbet.fr", "daznbet.fr", "feelingbet.fr", "olybet.fr", "genybet.fr", "yesorno-jeu.fr", "vbet.fr",
               "pokerstarssports.fr", "parionssport.fdj.fr"}
        bet_words = re.compile(r"https?://[^\"' ]*(bet|pari(?!sien)|winamax|unibet|pmu|bwin)[^\"' ]*", re.I)
        for url in bet_words.findall(txt) and re.findall(r"https?://[^\"' )]+", txt):
            host = re.sub(r"^https?://", "", url).split("/")[0].lower()
            if re.search(r"(bet|pari(?!sien)|winamax|unibet|pmu|bwin)", host):
                assert any(host == d or host.endswith("." + d) for d in anj), f"{f.name}: opérateur non agréé ANJ {host}"
        if any(d in txt for d in anj):
            assert "09 74 75 13 13" in txt and "18 ans" in txt


def test_mentions_permanentes():
    html = (ROOT / "site" / "index.html").read_text(encoding="utf-8")
    assert "09 74 75 13 13" in html and "18+" in html and "aucun résultat garanti" in html


def test_cles_jamais_dans_le_code():
    pat = re.compile(r"(sk-ant-[A-Za-z0-9]{10,}|sk-[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{30,})")
    for f in list((ROOT / "moteur").rglob("*.py")) + list((ROOT / "site").glob("*.js")):
        if f.name == "qrcode.js":
            continue
        assert not pat.search(f.read_text(encoding="utf-8")), f.name


def test_regle_85_pourcent():
    # « Un favori à 85 % perd environ 1 match sur 7 » : 1 / (1 - 0.85) = 6,7 → 7
    assert round(1 / (1 - 0.85)) == 7
    js = (ROOT / "site" / "app.js").read_text(encoding="utf-8")
    assert "Math.round(1 / (1 - p))" in js


# ---------- Bout en bout sur une vraie base (si disponible) ----------
REAL_DB = os.environ.get("FLAIR_TEST_DB")


@pytest.mark.skipif(not REAL_DB, reason="FLAIR_TEST_DB non défini")
def test_robot_bout_en_bout(tmp_path):
    import shutil
    import subprocess
    import sys
    data_dir = tmp_path / "db"
    data_dir.mkdir()
    shutil.copy(REAL_DB, data_dir / "flair.sqlite3")
    env = dict(os.environ, FLAIR_DATA_DIR=str(data_dir), OFFLINE="1")
    r = subprocess.run([sys.executable, "-m", "moteur.run", "--out", str(tmp_path / "out"), "--no-sync"],
                       cwd=ROOT, env=env, capture_output=True, text=True, timeout=900)
    assert r.returncode == 0, r.stderr[-800:]
    m = json.loads((tmp_path / "out" / "data" / "matches.json").read_text(encoding="utf-8"))
    assert m["matches"]
    for c in m["matches"]:
        if c["probs"]:
            assert abs(sum(c["probs"].values()) - 1) < 1e-6
            assert c["confidence"] in ("faible", "moyen", "élevé")
            assert 0 <= c["risk"]["score"] <= 100
    d = json.loads(next((tmp_path / "out" / "data" / "match").glob("*.json")).read_text(encoding="utf-8"))
    for key in ("match_id", "fetched_at", "sources", "official_data", "odds", "market_consensus", "model_probs",
                "ai_probs", "intuition_score", "surprise_risk", "missing_fields", "confidence", "notes"):
        assert key in d


# ---------- IA : lecture robuste des réponses et messages d'erreur ----------
def test_parse_json_variantes():
    assert ai.parse_json('```json\n{"p_home": 0.5}\n```') == {"p_home": 0.5}
    assert ai.parse_json('Voici : {"a": {"b": 1}} et du texte {x}') == {"a": {"b": 1}}
    with pytest.raises(ValueError):
        ai.parse_json("pas de json")


def test_erreur_http_lisible():
    import httpx
    r = httpx.Response(400, json={"type": "error", "error": {"type": "invalid_request_error",
                                                              "message": "Your credit balance is too low"}})
    with pytest.raises(RuntimeError, match="credit balance"):
        ai._raise_for(r, "Claude")
    ai._raise_for(httpx.Response(200, json={}), "Claude")


def test_verifier_sortie(tmp_path):
    import subprocess, sys
    d = tmp_path / "data"
    d.mkdir()
    (d / "matches.json").write_text(json.dumps({"matches": [{"id": 1, "probs": {"H": .5, "D": .3, "A": .2}}]}))
    (d / "status.json").write_text("{}")
    (d / "performance.json").write_text("{}")
    (d / "tickets.json").write_text("{}")
    (d / "selection.json").write_text("{}")
    (d / "bilan.json").write_text("{}")
    ok = subprocess.run([sys.executable, str(ROOT / "outils" / "verifier_sortie.py"), str(tmp_path)])
    assert ok.returncode == 0
    (d / "matches.json").write_text("{cassé")
    ko = subprocess.run([sys.executable, str(ROOT / "outils" / "verifier_sortie.py"), str(tmp_path)])
    assert ko.returncode == 1


def test_paliers_veille_et_compos():
    ko = "2027-01-10T20:00:00+00:00"   # 21 h à Paris
    t = lambda iso: datetime.fromisoformat(iso)  # noqa: E731
    assert journal.due_palier(ko, set(), now=t("2027-01-09T16:30:00+00:00")) == "J-2"          # 17 h 30 Paris la veille (27 h 30 avant)
    assert journal.due_palier(ko, {"J-1"}, now=t("2027-01-09T17:07:00+00:00")) == "VEILLE"     # 18 h 07 Paris
    assert journal.due_palier(ko, {"J-1", "VEILLE"}, now=t("2027-01-10T16:00:00+00:00")) == "H-3"
    assert journal.due_palier(ko, {"J-1", "VEILLE", "H-3"}, now=t("2027-01-10T18:40:00+00:00")) is None
    assert journal.due_palier(ko, {"J-1", "VEILLE", "H-3"}, True, now=t("2027-01-10T18:40:00+00:00")) == "COMPOS"
    assert journal.due_palier(ko, {"J-1", "VEILLE", "H-3"}, now=t("2027-01-10T19:10:00+00:00")) == "COMPOS"
    assert journal.due_palier(ko, {"VEILLE", "COMPOS"}, now=t("2027-01-10T19:30:00+00:00")) is None
    assert journal.due_palier(ko, set(), now=t("2027-01-10T20:01:00+00:00")) is None
    # Robot en retard : la VEILLE est rattrapée le jour J tant qu'il reste plus de 1 h 30
    assert journal.due_palier(ko, {"J-1"}, now=t("2027-01-10T10:00:00+00:00")) == "VEILLE"


# ---------- Compte rendu, value bets et aide aux tickets ----------
def test_value_bets_et_tickets():
    from moteur.flair import report
    best = {"H": {"price": 2.40, "book": "A"}, "D": {"price": 3.2, "book": "B"}, "A": {"price": 3.0, "book": "C"},
            "O25": {"price": 2.1, "book": "A"}}
    vb = report.value_bets({"H": .50, "D": .25, "A": .25}, .45, None, best, "Lens", "Lille")
    sels = [v["selection"] for v in vb]
    assert "H" in sels                      # 0,50 × 2,40 = 1,20 → +20 %
    assert "D" not in sels                  # 0,25 × 3,2 = 0,80
    assert "A" not in sels and "O25" not in sels
    now = datetime(2027, 1, 10, 12, tzinfo=timezone.utc)
    ko = (now + timedelta(hours=8)).isoformat()
    cards = [
        {"id": 1, "home": "A", "away": "B", "competition": "L1", "utc_date": ko, "status": "programmé",
         "probs": {"H": .70, "D": .18, "A": .12}, "confidence": "élevé", "risk": {"score": 10}, "value_bets": []},
        {"id": 2, "home": "C", "away": "D", "competition": "L1", "utc_date": ko, "status": "programmé",
         "probs": {"H": .52, "D": .26, "A": .22}, "confidence": "moyen", "risk": {"score": 20},
         "value_bets": [dict(vb[0], selection="A", prob=.40)]},
        {"id": 3, "home": "E", "away": "F", "competition": "L1", "utc_date": (now + timedelta(days=5)).isoformat(),
         "status": "programmé", "probs": {"H": .80, "D": .1, "A": .1}, "confidence": "élevé", "risk": {"score": 5}},
    ]
    t = report.tickets(cards, now=now)
    lv = t["levels"]
    assert [p["match_id"] for p in lv["sur"]["picks"]] == [1]
    assert lv["moyen"]["picks"][0]["selection"] == "HD"     # double chance 78 %
    assert lv["risque"]["picks"][0]["match_id"] == 2
    assert all(p["match_id"] != 3 for lvl in lv.values() for p in lvl["picks"])  # hors des 48 h
    assert "18+" in t["warning"]


def test_validate_garde_le_compte_rendu():
    ans = {"p_home": .5, "p_draw": .3, "p_away": .2, "compte_rendu": "Lens en forme, Lille privé de deux titulaires."}
    assert "Lens en forme" in ai.validate(ans, set())["summary"]
    ans["compte_rendu"] = "Victoire sûre de Lens."
    assert ai.validate(ans, set())["summary"] == ""


def test_value_bet_garde_fous():
    from moteur.flair import report
    best = {"H": {"price": 4.0, "book": "X"}, "A": {"price": 2.3, "book": "Y"}}
    # écart énorme (+100 %) : suspect, écarté
    assert not report.value_bets({"H": .5, "D": .25, "A": .25}, None, None, {"H": best["H"]}, "a", "b")
    # Flair IA ne dépasse pas le marché de 3 points : pas de value bet
    assert not report.value_bets({"H": .3, "D": .25, "A": .46}, None, None, best, "a", "b", {"H": .3, "D": .25, "A": .45})
    assert report.value_bets({"H": .3, "D": .2, "A": .5}, None, None, best, "a", "b", {"H": .35, "D": .2, "A": .45})


def test_cotes_operateurs_francais_seulement():
    from moteur.flair import market
    assert market.is_fr_book("Winamax (FR)") and market.is_fr_book("Betclic") and market.is_fr_book("PMU (FR)")
    assert not market.is_fr_book("1xBet") and not market.is_fr_book("Unibet (SE)") and not market.is_fr_book("Bet365")
    assert not market.is_fr_book("Winamax (DE)") and market.is_fr_book("Winamax (FR)")


def test_titres_presse_nettoyes_et_mot_entier(monkeypatch):
    from moteur.flair import intuition
    rss = ('<rss><channel><item><title>&lt;p&gt;Pari tra Napoli e Milan, la Juve pu&amp;ograve; accorciare&lt;/p&gt;</title>'
           '<link>https://ex.it/1</link></item><item><title>Internazionale: Inter in forma</title><link>https://ex.it/2</link></item>'
           '<item><title>International break news</title><link>https://ex.it/3</link></item></channel></rss>')
    monkeypatch.setattr(intuition, "fetch", lambda *a, **k: rss)
    monkeypatch.setattr(intuition.settings, "rss_feeds", ("https://ex.it/rss",))
    intuition.sync_feeds(force=True)
    titres = [r["title"] for r in db.query("SELECT title FROM news_items WHERE link LIKE 'https://ex.it/%'")]
    assert "Pari tra Napoli e Milan, la Juve può accorciare" in titres
    hs = intuition.headlines_for(["Inter"])
    assert [h["link"] for h in hs] == ["https://ex.it/2"]   # « International » ne compte pas pour « Inter »


def test_selection_du_jour_80():
    from moteur.flair import report
    pred = {"goals": {"O0.5": .95, "O1.5": .82, "O2.5": .55, "O3.5": .30, "O4.5": .12, "H_scores": .85, "A_scores": .70}, "btts": .6}
    mk = report.markets({"H": .55, "D": .27, "A": .18}, pred, "Lens", "Lille")
    assert round(mk["1N"]["p"], 2) == .82 and mk["-4.5"]["p"] == .88 and mk["+0.5"]["p"] == .95
    now = datetime(2027, 1, 10, 9, tzinfo=timezone.utc)
    card = {"id": 7, "home": "Lens", "away": "Lille", "competition": "L1", "utc_date": "2027-01-10T19:00:00+00:00",
            "status": "programmé", "risk": {"score": 20}, "data_quality": .8, "markets": mk,
            "ai_markets": {"Claude": {"1N": .80}, "Mistral": {"1N": .84}}}
    sel = report.selection([card], "2027-01-10", now)
    p = sel["picks"][0]
    assert p["selection"] == "1N" and p["prob"] >= .80 and set(p["ai"]) == {"Claude", "Mistral"}   # le moins évident ≥ 80 %
    card["ai_markets"]["Claude"]["1N"] = .60       # une IA n'y croit pas : on prend un autre pari
    assert report.selection([card], "2027-01-10", now)["picks"][0]["selection"] != "1N"
    assert report.outcome("1N", 1, 1) and not report.outcome("+1.5", 1, 0) and report.outcome("-3.5", 2, 1)
    assert report.outcome("BTTS_N", 2, 0) and not report.outcome("EXT_MARQUE", 3, 0)


def test_meteo_et_absents():
    from moteur.flair import report
    assert report.weather_effect(None)[0] == 0
    assert report.weather_effect({"code": 3, "precip_mm": 0, "wind_kmh": 18, "temp_c": 11})[0] == 0
    assert report.weather_effect({"code": 65, "precip_mm": 7, "wind_kmh": 10, "temp_c": 8})[0] == 2
    assert report.weather_effect({"code": 73, "precip_mm": 1, "wind_kmh": 10, "temp_c": -1})[0] == 3
    m = report.meteo({"code": 61, "label": "Pluie faible", "precip_mm": 1.2, "wind_kmh": 12, "temp_c": 9})
    assert m["disponible"] and m["niveau"] == 1 and "Pluie" in m["effet"]


def test_absents_derniere_liste_sans_doublon(monkeypatch, tmp_path):
    from datetime import datetime, timedelta, timezone
    from moteur import db
    from moteur.sources import api_football as af
    db.init_db(); db.execute("DELETE FROM absences")
    today = datetime.now(timezone.utc).date()
    old, new = (today - timedelta(days=40)).isoformat(), (today + timedelta(days=1)).isoformat()
    team = {"id": 64, "name": "Hull"}
    rows = [{"player": {"name": "A", "type": "Missing Fixture", "reason": "Knee"}, "team": team, "fixture": {"date": d}} for d in (old, new, new)]
    rows += [{"player": {"name": "B", "type": "Missing Fixture", "reason": "Ankle"}, "team": team, "fixture": {"date": old}}]
    monkeypatch.setattr(af, "_get", lambda *a, **k: rows)
    monkeypatch.setattr(af, "_team", lambda t, c: 1)
    if not db.query_one("SELECT id FROM teams WHERE id=1"):
        db.execute("INSERT INTO teams(id, name) VALUES (1, 'Hull FC test')")
    assert af.sync_injuries("PL", 2026) == 1
    act = db.query("SELECT player_name FROM absences WHERE active=1")
    assert [r["player_name"] for r in act] == ["A"]          # B guéri (absent seulement d'une vieille liste), A sans doublon


def test_bilan_verifie_toutes_les_propositions(tmp_path):
    from moteur.flair import report
    now = datetime(2027, 1, 10, 9, tzinfo=timezone.utc)
    ko = "2027-01-10T19:00:00+00:00"
    items = [{"source": "selection", "match_id": 1, "match": "A - B", "competition": "L1", "utc_date": ko, "selection": "1N", "label": "A ou nul", "prob": .82},
             {"source": "sur", "match_id": 2, "match": "C - D", "competition": "L1", "utc_date": ko, "selection": "H", "label": "C gagne", "prob": .7},
             {"source": "value", "match_id": 2, "match": "C - D", "competition": "L1", "utc_date": ko, "selection": "U25", "label": "Moins de 2,5", "prob": .6}]
    combos = [{"source": "selection", "legs": [[1, "1N"], [2, "H"]], "prob": .57}]
    assert report.record_proposals(tmp_path, items, combos, now) == 3
    items[0]["prob"] = .99                                   # une modification plus tard n'écrase pas la 1re version
    assert report.record_proposals(tmp_path, items, combos, now) == 0
    b = report.bilan(tmp_path, {1: {"fthg": 1, "ftag": 1}, 2: {"fthg": 0, "ftag": 1}})
    assert b["total"] == {"n": 3, "ok": 2, "rate": 66.7, "announced": 70.7}
    assert b["par_type"]["Double chance"]["ok"] == 1 and b["par_type"]["Résultat (1N2)"]["ok"] == 0
    assert b["jours"][0]["combos"][0]["won"] is False


def test_dix_tickets_et_bilan(tmp_path):
    from moteur.flair import report
    now = datetime(2027, 1, 10, 9, tzinfo=timezone.utc)
    pred = {"goals": {"O0.5": .93, "O1.5": .78, "O2.5": .55, "O3.5": .30, "O4.5": .12, "H_scores": .85, "A_scores": .66}, "btts": .58}
    cards = []
    for i in range(6):
        mk = report.markets({"H": .55 + i * .03, "D": .25, "A": .20 - i * .03}, pred, f"E{i}", f"F{i}")
        cards.append({"id": i, "home": f"E{i}", "away": f"F{i}", "competition": "L1", "utc_date": "2027-01-10T19:00:00+00:00",
                      "status": "programmé", "risk": {"score": 20}, "markets": mk, "ai_markets": {"Claude": {"1N": .8}},
                      "value_bets": [{"selection": "U25", "label": "Moins de 2,5 buts", "prob": .45, "fair_price": 2.22, "best_price": 2.5, "bookmaker": "X (FR)"}] if i == 0 else []})
    d = report.ten_tickets(cards, "2027-01-10", now)
    assert len(d["tickets"]) == 10
    for t in d["tickets"]:
        ids = [x["match_id"] for x in t["legs"]]
        assert len(ids) == len(set(ids)) and 0 < t["prob"] <= 1
    items, combos = report.proposals_from(cards, {"levels": {}}, [], [d])
    report.record_proposals(tmp_path, items, combos, now)
    b = report.bilan(tmp_path, {i: {"fthg": 2, "ftag": 1} for i in range(6)})
    assert b["dix_tickets"]["n"] == 10 and len([c for c in b["jours"][0]["combos"] if c["nom"]]) == 10
    assert len(b["formules"]) == 10 and all(f["n"] == 1 for f in b["formules"])
    assert b["formules"][0]["gain_pour_1_euro"] >= b["formules"][-1]["gain_pour_1_euro"]


def test_retro_sans_donnees():
    from moteur.flair import backtest
    r = backtest.retro(("XX",), ["2025-26"])
    assert r["available"] is False and r["formules"] == []
