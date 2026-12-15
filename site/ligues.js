/* Flair IA — Championnats (une page par compétition), pages Équipe, Mercato (transferts), Presse et « Plus ». */
"use strict";
(function () {
  const F = window.Flair;
  const { esc, api, store } = F;
  const $ = (s, el = document) => el.querySelector(s);
  const ext = (n, u, cls = "") => `<a class="${cls}" href="${esc(u)}" target="_blank" rel="noopener nofollow">${esc(n)} ↗</a>`;
  const pc = (x) => (x == null ? "—" : Math.round(x * 100) + " %");
  const logo = (u) => (u ? `<img src="${esc(u)}" alt="" loading="lazy" width="22" height="22">` : '<span class="nologo"></span>');
  const enc = encodeURIComponent;

  /* ---------- Presse légale (médias reconnus, accès direct, sans commission) ---------- */
  const PRESS = {
    FL1: [["L'Équipe · Ligue 1", "https://www.lequipe.fr/Football/Ligue-1/"], ["RMC Sport · Ligue 1", "https://rmcsport.bfmtv.com/football/ligue-1/"],
      ["Foot Mercato", "https://www.footmercato.net/"], ["So Foot", "https://www.sofoot.com/"], ["Le Parisien Sport", "https://www.leparisien.fr/sports/football/"],
      ["Ouest-France Foot", "https://www.ouest-france.fr/sport/football/"], ["Ligue 1 (officiel)", "https://ligue1.com/"]],
    PL: [["BBC Sport · Premier League", "https://www.bbc.com/sport/football/premier-league"], ["Sky Sports · Premier League", "https://www.skysports.com/premier-league"],
      ["The Guardian · Football", "https://www.theguardian.com/football"], ["Premier League (officiel)", "https://www.premierleague.com/"], ["L'Équipe · Football", "https://www.lequipe.fr/Football/"]],
    PD: [["Marca · LaLiga", "https://www.marca.com/futbol/primera-division.html"], ["AS · Fútbol", "https://as.com/futbol/"],
      ["Mundo Deportivo", "https://www.mundodeportivo.com/futbol"], ["LaLiga (officiel)", "https://www.laliga.com/"], ["L'Équipe · Football", "https://www.lequipe.fr/Football/"]],
    SA: [["La Gazzetta dello Sport · Serie A", "https://www.gazzetta.it/Calcio/Serie-A/"], ["Corriere dello Sport", "https://www.corrieredellosport.it/calcio"],
      ["Tuttosport", "https://www.tuttosport.com/"], ["Serie A (officiel)", "https://www.legaseriea.it/"], ["L'Équipe · Football", "https://www.lequipe.fr/Football/"]],
    BL1: [["Kicker · Bundesliga", "https://www.kicker.de/bundesliga/startseite"], ["Sport1 · Fußball", "https://www.sport1.de/fussball"],
      ["Sportschau", "https://www.sportschau.de/fussball/"], ["Bundesliga (officiel)", "https://www.bundesliga.com/fr/bundesliga"], ["L'Équipe · Football", "https://www.lequipe.fr/Football/"]],
    CL: [["UEFA · Ligue des champions", "https://fr.uefa.com/uefachampionsleague/"], ["L'Équipe · Football", "https://www.lequipe.fr/Football/"], ["RMC Sport · Football", "https://rmcsport.bfmtv.com/football/"], ["BBC Sport · Football", "https://www.bbc.com/sport/football"]],
    EL: [["UEFA · Europa League", "https://fr.uefa.com/uefaeuropaleague/"], ["L'Équipe · Football", "https://www.lequipe.fr/Football/"], ["RMC Sport · Football", "https://rmcsport.bfmtv.com/football/"], ["BBC Sport · Football", "https://www.bbc.com/sport/football"]],
    ECL: [["UEFA · Conference League", "https://fr.uefa.com/uefaconferenceleague/"], ["L'Équipe · Football", "https://www.lequipe.fr/Football/"], ["RMC Sport · Football", "https://rmcsport.bfmtv.com/football/"], ["BBC Sport · Football", "https://www.bbc.com/sport/football"]],
  };
  const INTL = [["ESPN FC", "https://www.espn.com/soccer/"], ["Goal", "https://www.goal.com/fr"], ["Eurosport", "https://www.eurosport.fr/football/"], ["beIN Sports", "https://www.beinsports.com/fr-fr/football"]];
  const MERCATO_SITES = [["Foot Mercato", "https://www.footmercato.net/"], ["Transfermarkt · rumeurs", "https://www.transfermarkt.fr/geruchte/aktuelle/statistik"],
    ["Sky Sports · Transfer Centre", "https://www.skysports.com/transfer-centre"], ["Marca · Fichajes", "https://www.marca.com/futbol/fichajes.html"],
    ["Calciomercato", "https://www.calciomercato.com/"], ["Tuttomercatoweb", "https://www.tuttomercatoweb.com/"], ["Transfermarkt · transferts", "https://www.transfermarkt.fr/transfers/neuestetransfers/statistik"]];
  const gnews = (q) => `https://news.google.com/search?q=${enc(q)}&hl=fr&gl=FR&ceid=FR:fr`;
  const bnews = (q) => `https://www.bing.com/news/search?q=${enc(q)}`;
  const NAMES = { FL1: "Ligue 1", PL: "Premier League", PD: "LaLiga", SA: "Serie A", BL1: "Bundesliga", CL: "Ligue des champions", EL: "Europa League", ECL: "Conference League" };
  const FLAG = (c) => ({ PL: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", PD: "🇪🇸", SA: "🇮🇹", BL1: "🇩🇪", FL1: "🇫🇷", CL: "⭐", EL: "🟠", ECL: "🟢" }[c] || "⚽");

  function headlinesList(hs, max = 12) {
    if (!hs || !hs.length) return '<p class="small muted">Pas encore d\'article repéré par le robot (il lit la presse toutes les 30 min).</p>';
    return `<ul class="news">${hs.slice(0, max).map((h) => `<li><a href="${esc(h.link)}" target="_blank" rel="noopener nofollow"><b>${esc(h.title)}</b><span class="small muted">${esc(h.source || "")}${h.published ? " · " + F.fmtDate(h.published) : ""}</span></a></li>`).join("")}</ul>`;
  }
  /** Onglet « Presse » de la fiche match : articles lus + accès direct à plusieurs médias. */
  function pressPanel(m, code, headlines) {
    const q = `${m.home} ${m.away}`;
    return `<div class="card"><h2>📰 Articles sur ce match</h2>${headlinesList(headlines)}</div>
      <div class="card"><h2>Lire la presse sur ce match</h2><p class="small muted">Ouvre les articles récents de tous les médias sur ce match, ou sur une des deux équipes.</p>
        <div class="presse">
          ${ext("Google Actualités : " + q, gnews(q), "pbtn main")}
          ${ext("Bing Actualités : " + q, bnews(q), "pbtn")}
          ${ext("Actu " + m.home, gnews(m.home + " football"), "pbtn")}
          ${ext("Actu " + m.away, gnews(m.away + " football"), "pbtn")}
        </div></div>
      <div class="card"><h2>${FLAG(code)} Médias ${esc(NAMES[code] || "")}</h2><div class="links">${(PRESS[code] || []).map(([n, u]) => ext(n, u)).join("")}</div>
        <h3>International</h3><div class="links">${INTL.map(([n, u]) => ext(n, u)).join("")}</div>
        <p class="small muted">Médias reconnus, liens directs, sans publicité ni commission. <a href="#/liens">Tous les liens</a></p></div>`;
  }

  /* ---------- Liste des championnats ---------- */
  async function viewLigues() {
    const L = await api("ligues.json", { fresh: true }).catch(() => null);
    const data = await api("matches.json");
    const list = L?.ligues || [...new Set((data.matches || []).map((m) => m.competition_id))].map((c) => ({ code: c, nom: NAMES[c] || c, type: ["CL", "EL", "ECL"].includes(c) ? "cup" : "league" }));
    const now = new Date().toISOString();
    const upc = (c) => (data.matches || []).filter((m) => m.competition_id === c && m.status !== "terminé" && m.utc_date > now).length;
    const card = (l) => `<a class="lcard" href="#/ligue/${esc(l.code)}"><span class="lflag">${FLAG(l.code)}</span>
      <span class="lname"><b>${esc(l.nom)}</b>
        ${l.leader?.equipe ? `<span class="small">${logo(l.leader.logo)} ${esc(l.leader.equipe)} · <b>${l.leader.pts ?? ""} pts</b></span>` : ""}
        <span class="small muted">${upc(l.code) || l.a_venir || 0} match(s) à venir${l.flair?.taux != null ? ` · Flair ${pc(l.flair.taux)} justes` : ""}</span></span><span class="chev">›</span></a>`;
    F.main.innerHTML = `<h1>Championnats</h1><p class="muted small">Chaque compétition a sa page : matchs, classement, buteurs, tendances, mercato et presse.</p>
      <h2 class="gh">Championnats</h2><div class="lgrid">${list.filter((l) => l.type !== "cup").map(card).join("")}</div>
      <h2 class="gh">Coupes d'Europe</h2><div class="lgrid">${list.filter((l) => l.type === "cup").map(card).join("")}</div>
      <p class="small muted center">Mis à jour ${L ? F.fmtDate(L.generated_at) : "—"} · saison ${esc(L?.saison || "")}</p>`;
  }

  /* ---------- Page d'un championnat ---------- */
  function formIcons(f) {
    return `<span class="form">${String(f || "").slice(-5).split("").map((c) => { const r = c === "W" ? "V" : c === "D" ? "N" : c === "L" ? "D" : c; return `<i class="${r}">${r}</i>`; }).join("")}</span>`;
  }
  function zone(info) {
    const s = (info || "").toLowerCase();
    if (/champions|ligue des champions/.test(s)) return "z-cl";
    if (/europa league|europa/.test(s) && !/conference/.test(s)) return "z-el";
    if (/conference/.test(s)) return "z-ecl";
    if (/relegation|relégation|barrage|play-off|playoff/.test(s)) return /relegation|relégation/.test(s) && !/play/.test(s) ? "z-rel" : "z-po";
    if (/next round|1\/8|round of 16|qualif/.test(s)) return "z-cl";
    return "";
  }
  function tableHtml(tab, code, mode) {
    if (!tab || !(tab.groupes || []).length) return '<div class="empty">Classement pas encore disponible : il arrive au prochain passage du robot.</div>';
    const pick = (r) => (mode === "dom" ? { ...r, ...r.dom } : mode === "ext" ? { ...r, ...r.ext } : r);
    const ptsOf = (r) => (mode === "all" ? r.pts : (r.g || 0) * 3 + (r.n || 0));
    return tab.groupes.map((g) => {
      let rows = g.lignes.map(pick);
      if (mode !== "all") rows = rows.slice().sort((a, b) => ptsOf(b) - ptsOf(a) || ((b.bp - b.bc) - (a.bp - a.bc)));
      return `${g.nom && tab.groupes.length > 1 ? `<h3>${esc(g.nom)}</h3>` : ""}<div class="scroll"><table class="std"><thead><tr><th>#</th><th class="tl">Équipe</th><th>J</th><th>G</th><th>N</th><th>P</th><th>Diff</th><th>Pts</th><th class="expert-hide">Forme</th></tr></thead><tbody>
        ${rows.map((r, i) => `<tr class="${mode === "all" ? zone(r.info) : ""}"><td class="rk">${mode === "all" ? r.rang : i + 1}</td>
          <td class="tl"><a href="#/equipe/${esc(code)}/${enc(r.equipe)}">${logo(r.logo)}<span>${esc(r.equipe)}</span></a></td>
          <td>${r.j ?? "—"}</td><td>${r.g ?? "—"}</td><td>${r.n ?? "—"}</td><td>${r.p ?? "—"}</td><td>${(r.bp ?? 0) - (r.bc ?? 0) > 0 ? "+" : ""}${(r.bp ?? 0) - (r.bc ?? 0)}</td><td><b>${ptsOf(r)}</b></td>
          <td class="expert-hide">${mode === "all" ? formIcons(r.forme) : ""}</td></tr>`).join("")}</tbody></table></div>`;
    }).join("") + `<p class="legend small muted"><span class="lz z-cl"></span> Ligue des champions / qualifié · <span class="lz z-el"></span> Europa League · <span class="lz z-ecl"></span> Conference League · <span class="lz z-po"></span> barrage · <span class="lz z-rel"></span> relégation<br>
      ${tab.source === "officiel" ? "Classement officiel" : "Classement recalculé d'après les résultats connus"} · ${F.fmtDate(tab.updated_at)}. Touche une équipe pour voir sa page.</p>`;
  }
  function transferCard(t) {
    const g = t.genre || "transfert";
    return `<div class="trf"><div class="trf-top"><b>${esc(t.joueur)}</b><span class="tbadge2 g-${esc(g.replace(/\s|'/g, "-"))}">${esc(t.montant || g)}</span></div>
      <div class="trf-move"><span>${logo(t.out_logo)}<span>${esc(t.out_name || "?")}</span></span><span class="arr">→</span><span>${logo(t.in_logo)}<b>${esc(t.in_name || "?")}</b></span></div>
      <div class="small muted">${new Date(t.date + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" })}${t.montant ? " · " + esc(g) : ""}</div></div>`;
  }
  function playersTable(list, key, label) {
    if (!list || !list.length) return '<div class="empty">Pas encore de données joueurs pour cette compétition.</div>';
    return `<div class="scroll"><table class="std"><thead><tr><th>#</th><th class="tl">Joueur</th><th>${label}</th><th>MJ</th></tr></thead><tbody>
      ${list.map((p, i) => `<tr><td class="rk">${i + 1}</td><td class="tl"><span class="pl2"><b>${esc(p.joueur)}</b><span class="small muted">${logo(p.logo)} ${esc(p.equipe || "")}</span></span></td>
        <td><b>${key === "cartons" ? `${p.jaunes || 0} 🟨 ${p.rouges ? p.rouges + " 🟥" : ""}` : p[key]}</b>${key === "buts" && p.pen ? `<span class="small muted"> (${p.pen} pen.)</span>` : ""}</td><td>${p.mj ?? "—"}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function trendBars(t) {
    if (!t) return '<div class="empty">Pas encore assez de matchs joués.</div>';
    const r = [["Plus de 1,5 but", t.plus_1_5], ["Plus de 2,5 buts", t.plus_2_5], ["Les deux équipes marquent", t.deux_marquent], ["0-0", t.zero_zero]];
    return `<div class="big3"><div><span class="lab">Victoire domicile</span><b>${pc(t.dom)}</b></div><div><span class="lab">Nul</span><b>${pc(t.nul)}</b></div><div><span class="lab">Victoire extérieur</span><b>${pc(t.ext)}</b></div></div>
      <div class="bar thin">${[["H", t.dom], ["D", t.nul], ["A", t.ext]].map(([k, v]) => `<div class="${k}" style="flex:${v}"></div>`).join("")}</div>
      <p class="center"><b style="font-size:26px">${String(t.buts_par_match).replace(".", ",")}</b> buts par match en moyenne <span class="muted small">(${t.matchs} matchs)</span></p>
      ${r.map(([l, v]) => `<div class="tbar"><span>${l}</span><span class="tb"><i style="width:${Math.round((v || 0) * 100)}%"></i></span><b>${pc(v)}</b></div>`).join("")}`;
  }
  async function viewLigue(code, sub) {
    const [L, data] = await Promise.all([api(`ligue/${code}.json`, { fresh: true }).catch(() => null), api("matches.json", { fresh: true })]);
    const all = (data.matches || []).filter((m) => m.competition_id === code);
    const name = L?.nom || all[0]?.competition || NAMES[code] || code;
    const seg = sub || store.get("lgSeg", "matchs");
    const segs = [["matchs", "Matchs"], ["classement", "Classement"], ["joueurs", "Joueurs"], ["stats", "Tendances"], ["mercato", "Mercato"], ["presse", "Presse"]];
    const now = Date.now(), seen = store.get("seen", {});
    let body = "";
    if (seg === "matchs") {
      const up = all.filter((m) => m.status !== "terminé" && new Date(m.utc_date).getTime() > now - 3 * 3600e3).sort((a, b) => a.utc_date.localeCompare(b.utc_date));
      const done = all.filter((m) => m.status === "terminé").sort((a, b) => b.utc_date.localeCompare(a.utc_date));
      const byDay = (ms) => { const g = {}; ms.forEach((m) => (g[F.dayKey(m.utc_date)] ||= []).push(m)); return Object.entries(g); };
      body = (up.length ? byDay(up).map(([k, ms]) => `<h3 class="dayh">${esc(F.dayLabel(k))}</h3><div class="league">${ms.map((m) => F.row(m, now, seen)).join("")}</div>`).join("") : '<div class="empty">Pas de match à venir dans les 7 prochains jours.</div>')
        + (done.length ? `<details class="sec"><summary>Derniers résultats (${done.length})</summary><div class="in"><div class="league">${done.map((m) => F.row(m, now, seen)).join("")}</div></div></details>` : "");
    } else if (seg === "classement") {
      const mode = store.get("stdMode", "all");
      body = `<div class="filters">${[["all", "Général"], ["dom", "Domicile"], ["ext", "Extérieur"]].map(([k, l]) => `<button class="chip" type="button" data-std="${k}" aria-pressed="${k === mode}">${l}</button>`).join("")}</div>${tableHtml(L?.classement, code, mode)}`;
    } else if (seg === "joueurs") {
      const k = store.get("plSeg", "buts");
      const j = L?.joueurs || {};
      body = `<div class="filters">${[["buts", "⚽ Buteurs"], ["passes", "🅰️ Passeurs"], ["cartons", "🟨 Cartons"]].map(([x, l]) => `<button class="chip" type="button" data-pl="${x}" aria-pressed="${x === k}">${l}</button>`).join("")}</div>
        ${k === "buts" ? playersTable(j.buteurs, "buts", "Buts") : k === "passes" ? playersTable(j.passeurs, "passes", "Passes") : playersTable(j.cartons, "cartons", "Cartons")}`;
    } else if (seg === "stats") {
      const fr = L?.flair;
      body = `<div class="card"><h2>Tendances de la saison</h2>${trendBars(L?.tendances)}<p class="small muted">Calculé sur tous les matchs terminés de la saison ${esc(L?.saison || "")}. Utile pour les paris « buts » et « les deux marquent ».</p></div>
        <div class="card"><h2>⭐ Flair dans cette compétition</h2>${fr?.n ? `<div class="big3"><div><span class="lab">Pronostics notés</span><b>${fr.n}</b></div><div><span class="lab">Justes</span><b>${fr.justes}</b></div><div><span class="lab">Réussite</span><b>${pc(fr.taux)}</b></div></div>
          <p class="small muted">Favori 1/N/2 figé avant chaque match des 14 derniers jours. <a href="#/perf">Performance complète</a></p>` : '<p class="small muted">Pas encore de pronostic noté sur les 14 derniers jours.</p>'}</div>`;
    } else if (seg === "mercato") {
      const tr = L?.transferts || [];
      body = `${tr.length ? `<div class="trlist">${tr.map(transferCard).join("")}</div>` : '<div class="empty">Pas encore de transfert officiel récent pour cette compétition (mise à jour une fois par jour et par club).</div>'}
        <p class="center"><a class="btn ghost" href="#/mercato">Tout le mercato</a></p>`;
    } else {
      body = `<div class="card"><h2>📰 Dernières actus</h2>${headlinesList(L?.presse, 20)}</div>
        <div class="card"><h2>${FLAG(code)} Médias ${esc(name)}</h2><div class="links">${(PRESS[code] || []).map(([n, u]) => ext(n, u)).join("")}</div>
        <h3>Rechercher</h3><div class="presse">${ext("Google Actualités : " + name, gnews(name), "pbtn main")}${ext("Bing Actualités : " + name, bnews(name), "pbtn")}</div>
        <h3>International</h3><div class="links">${INTL.map(([n, u]) => ext(n, u)).join("")}</div></div>`;
    }
    F.main.innerHTML = `<p><a href="#/ligues" class="small">← Championnats</a></p>
      <div class="lhead"><span class="lflag big">${FLAG(code)}</span><div><h1>${esc(name)}</h1><span class="small muted">${esc(L?.pays === "Europe" ? "Coupe d'Europe" : L?.pays || "")} · saison ${esc(L?.saison || "")}</span></div></div>
      <div class="seg lseg" role="tablist">${segs.map(([k, l]) => `<button role="tab" type="button" data-lseg="${k}" aria-selected="${k === seg}" class="${k === seg ? "on" : ""}">${l}</button>`).join("")}</div>
      <div id="lgBody">${body}</div>`;
    F.main.querySelectorAll("[data-lseg]").forEach((b) => b.addEventListener("click", () => { store.set("lgSeg", b.dataset.lseg); viewLigue(code); }));
    F.main.querySelectorAll("[data-std]").forEach((b) => b.addEventListener("click", () => { store.set("stdMode", b.dataset.std); viewLigue(code, "classement"); }));
    F.main.querySelectorAll("[data-pl]").forEach((b) => b.addEventListener("click", () => { store.set("plSeg", b.dataset.pl); viewLigue(code, "joueurs"); }));
    F.main.querySelector(".seg .on")?.scrollIntoView({ inline: "center", block: "nearest" });
  }

  /* ---------- Page d'une équipe ---------- */
  const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\b(fc|cf|ac|as|sc|afc|ssc|club|de|the)\b/g, "").replace(/[^a-z0-9]/g, "");
  const same = (a, b) => { const x = norm(a), y = norm(b); return x && y && (x === y || x.includes(y) || y.includes(x)); };
  async function viewEquipe(code, team) {
    const [L, data, T] = await Promise.all([api(`ligue/${code}.json`).catch(() => null), api("matches.json"), api("transferts.json").catch(() => null)]);
    const ms = (data.matches || []).filter((m) => same(m.home, team) || same(m.away, team));
    const now = Date.now(), seen = store.get("seen", {});
    const up = ms.filter((m) => m.status !== "terminé" && new Date(m.utc_date).getTime() > now - 3 * 3600e3).sort((a, b) => a.utc_date.localeCompare(b.utc_date));
    const done = ms.filter((m) => m.status === "terminé").sort((a, b) => b.utc_date.localeCompare(a.utc_date));
    let st = null;
    for (const g of L?.classement?.groupes || []) { const r = g.lignes.find((x) => same(x.equipe, team)); if (r) { st = r; break; } }
    const crestUrl = st?.logo || (ms[0] ? (same(ms[0].home, team) ? ms[0].home_crest : ms[0].away_crest) : null);
    const tr = (T?.transferts || []).filter((t) => same(t.in_name, team) || same(t.out_name, team));
    const arrivals = tr.filter((t) => same(t.in_name, team)), departures = tr.filter((t) => same(t.out_name, team));
    const scorers = (L?.joueurs?.buteurs || []).filter((p) => same(p.equipe, team));
    const favs = store.get("favTeams", []); const isFav = favs.some((x) => same(x, team));
    F.main.innerHTML = `<p><a href="#/ligue/${esc(code)}" class="small">← ${esc(L?.nom || NAMES[code] || code)}</a></p>
      <div class="lhead">${crestUrl ? `<img src="${esc(crestUrl)}" alt="" width="48" height="48">` : `<span class="lflag big">${FLAG(code)}</span>`}<div><h1>${esc(team)}</h1>
        <span class="small muted">${st ? `${st.rang}${st.rang === 1 ? "er" : "e"} · ${st.pts} pts · ${st.g}V ${st.n}N ${st.p}D` : esc(L?.nom || "")}</span></div>
        <button class="chip" id="favTeam" type="button" aria-pressed="${isFav}">${isFav ? "★ Mon équipe" : "☆ Suivre"}</button></div>
      ${st ? `<div class="card"><h2>Bilan</h2><div class="big3"><div><span class="lab">Domicile</span><b>${st.dom?.g ?? "—"}-${st.dom?.n ?? "—"}-${st.dom?.p ?? "—"}</b><span class="lab">V-N-D</span></div>
        <div><span class="lab">Buts</span><b>${st.bp ?? "—"} / ${st.bc ?? "—"}</b><span class="lab">marqués / encaissés</span></div>
        <div><span class="lab">Extérieur</span><b>${st.ext?.g ?? "—"}-${st.ext?.n ?? "—"}-${st.ext?.p ?? "—"}</b><span class="lab">V-N-D</span></div></div>
        <p class="center">Forme : ${formIcons(st.forme)}</p></div>` : ""}
      <h2 class="gh">Prochains matchs</h2>${up.length ? `<div class="league">${up.map((m) => F.row(m, now, seen)).join("")}</div>` : '<p class="small muted">Aucun match dans les 7 prochains jours.</p>'}
      ${done.length ? `<h2 class="gh">Derniers résultats</h2><div class="league">${done.slice(0, 6).map((m) => F.row(m, now, seen)).join("")}</div>` : ""}
      ${scorers.length ? `<div class="card"><h2>⚽ Buteurs</h2>${playersTable(scorers, "buts", "Buts")}</div>` : ""}
      <div class="card"><h2>🔁 Mercato</h2>${tr.length ? `<h3>Arrivées (${arrivals.length})</h3><div class="trlist">${arrivals.slice(0, 15).map(transferCard).join("") || '<p class="small muted">Aucune.</p>'}</div>
        <h3>Départs (${departures.length})</h3><div class="trlist">${departures.slice(0, 15).map(transferCard).join("") || '<p class="small muted">Aucun.</p>'}</div>` : '<p class="small muted">Pas de transfert officiel récent connu.</p>'}</div>
      <div class="card"><h2>📰 Presse</h2><div class="presse">${ext("Google Actualités : " + team, gnews(team + " football"), "pbtn main")}${ext("Mercato " + team, gnews(team + " mercato transfert"), "pbtn")}${ext("Bing Actualités", bnews(team + " football"), "pbtn")}</div>
        <div class="links">${(PRESS[code] || []).map(([n, u]) => ext(n, u)).join("")}</div></div>`;
    $("#favTeam").addEventListener("click", () => {
      const f = store.get("favTeams", []).filter((x) => !same(x, team)); if (!isFav) f.push(team); store.set("favTeams", f); viewEquipe(code, team);
    });
  }

  /* ---------- Mercato ---------- */
  async function viewMercato(params) {
    const T = await api("transferts.json", { fresh: true }).catch(() => null);
    const seg = store.get("mcSeg", "off");
    const lg = store.get("mcLg", "all"), gen = store.get("mcGen", "all");
    const q = (params?.get("q") || "").toLowerCase();
    const segs = [["off", "✅ Officiels"], ["actus", "📰 Actus"], ["sites", "🔗 Sites"]];
    let body = "";
    if (!T) body = '<div class="empty">Le mercato arrive au prochain passage du robot (quelques minutes).</div>';
    else if (seg === "off") {
      const all = T.transferts || [];
      const list = all.filter((t) => (lg === "all" || (t.ligues || []).includes(lg)) && (gen === "all" || t.genre === gen)
        && (!q || `${t.joueur} ${t.in_name} ${t.out_name}`.toLowerCase().includes(q)));
      const lgs = [...new Set(all.flatMap((t) => t.ligues || []))];
      const byMonth = {}; list.slice(0, 150).forEach((t) => (byMonth[t.date.slice(0, 7)] ||= []).push(t));
      body = `<form class="search" role="search" id="mcForm"><input type="search" id="mcQ" placeholder="Joueur ou club…" value="${esc(q)}" aria-label="Chercher un transfert"></form>
        <div class="filters">${[["all", "Tous"], ...lgs.map((c) => [c, FLAG(c) + " " + (NAMES[c] || c)])].map(([k, l]) => `<button class="chip" type="button" data-mlg="${esc(k)}" aria-pressed="${k === lg}">${esc(l)}</button>`).join("")}</div>
        <div class="filters">${[["all", "Tous types"], ["transfert payant", "💶 Payants"], ["prêt", "🔄 Prêts"], ["libre", "🆓 Libres"], ["retour de prêt", "↩️ Retours"]].map(([k, l]) => `<button class="chip" type="button" data-mgen="${esc(k)}" aria-pressed="${k === gen}">${l}</button>`).join("")}</div>
        ${list.length ? Object.entries(byMonth).map(([mo, ts]) => `<h3 class="dayh">${new Date(mo + "-15").toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}</h3><div class="trlist">${ts.map(transferCard).join("")}</div>`).join("") : '<div class="empty">Aucun transfert ne correspond.</div>'}
        <p class="small muted">${esc(T.note || "")} Mis à jour ${F.fmtDate(T.generated_at)}.</p>`;
    } else if (seg === "actus") {
      body = `<div class="card"><h2>Les titres mercato de la presse</h2><p class="small muted">Rumeurs comprises : un titre n'est pas une confirmation. Touche un titre pour lire l'article sur le site du média.</p>${headlinesList(T.actus, 80)}</div>`;
    } else {
      body = `<div class="card"><h2>Suivre le mercato</h2><div class="links">${MERCATO_SITES.map(([n, u]) => ext(n, u)).join("")}</div>
        <h3>Recherche</h3><div class="presse">${ext("Google Actualités : mercato", gnews("mercato transfert football"), "pbtn main")}${ext("Bing Actualités : transferts", bnews("football transfer news"), "pbtn")}</div></div>`;
    }
    F.main.innerHTML = `<h1>Mercato</h1><div class="seg" role="tablist">${segs.map(([k, l]) => `<button role="tab" type="button" data-mseg="${k}" aria-selected="${k === seg}" class="${k === seg ? "on" : ""}">${l}</button>`).join("")}</div>${body}`;
    F.main.querySelectorAll("[data-mseg]").forEach((b) => b.addEventListener("click", () => { store.set("mcSeg", b.dataset.mseg); viewMercato(); }));
    F.main.querySelectorAll("[data-mlg]").forEach((b) => b.addEventListener("click", () => { store.set("mcLg", b.dataset.mlg); viewMercato(params); }));
    F.main.querySelectorAll("[data-mgen]").forEach((b) => b.addEventListener("click", () => { store.set("mcGen", b.dataset.mgen); viewMercato(params); }));
    const qi = $("#mcQ"); let tm;
    qi?.addEventListener("input", () => { clearTimeout(tm); tm = setTimeout(() => { const ps = new URLSearchParams(); if (qi.value.trim()) ps.set("q", qi.value.trim()); viewMercato(ps).then(() => { const n = $("#mcQ"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250); });
    $("#mcForm")?.addEventListener("submit", (e) => e.preventDefault());
  }

  /* ---------- Plus ---------- */
  function viewPlus() {
    const it = [["#/perf", "📈", "Performance", "Tous les pronostics notés, échecs compris"], ["#/bilan", "📋", "Bilan des tickets", "Chaque pari proposé vérifié le lendemain"],
      ["#/liens", "🔗", "Liens utiles", "Presse de nombreux pays, stats, opérateurs agréés"], ["#/robots", "🤖", "État des robots", "Fraîcheur des données, IA, sources"],
      ["#/infos", "ℹ️", "Comprendre Flair IA", "Méthode, confiance, jeu responsable, tes données"]];
    F.main.innerHTML = `<h1>Plus</h1><div class="lgrid">${it.map(([h, i, t, d]) => `<a class="lcard" href="${h}"><span class="lflag">${i}</span><span class="lname"><b>${t}</b><span class="small muted">${d}</span></span><span class="chev">›</span></a>`).join("")}</div>`;
  }

  window.FlairLigues = { viewLigues, viewLigue, viewEquipe, viewMercato, viewPlus, pressPanel, NAMES };
})();
