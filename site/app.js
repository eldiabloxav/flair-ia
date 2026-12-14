/* Flair IA — application (PWA). Aucune dépendance, aucun suivi, aucune publicité. */
"use strict";
const CFG = window.FLAIR_CONFIG || { dataBase: "/data" };
const $ = (s, el = document) => el.querySelector(s);
const main = $("#main");

/* ---------- Petits outils ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem("flair." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("flair." + k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (p, d = 0) => (p == null ? "—" : (p * 100).toFixed(d).replace(".", ",") + " %");
const nf = (x, d = 2) => (x == null ? "—" : Number(x).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d }));
const NA = '<span class="unavailable">indisponible</span>';
const isNA = (v) => v == null || v === "indisponible" || (Array.isArray(v) && !v.length);
const fmtDate = (iso, opts) => new Date(iso).toLocaleString("fr-FR", opts || { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const fmtDay = (iso) => new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
const fmtTime = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const LAB = { H: "1", D: "N", A: "2" };
/** Combien de fois sur N un favori à p ne gagne pas : la règle « 85 % ≈ 1 match sur 7 ». */
function lossPhrase(p) {
  if (!p || p >= 0.999) return "";
  const n = Math.max(2, Math.round(1 / (1 - p)));
  return `Un favori à ${Math.round(p * 100)} % ne gagne pas environ 1 match sur ${n}.`;
}
const cache = new Map();
async function api(path, { fresh = false } = {}) {
  if (!fresh && cache.has(path)) return cache.get(path);
  const r = await fetch(`${CFG.dataBase}/${path}`, { cache: "no-cache" });
  if (!r.ok) throw new Error(`${path} : ${r.status}`);
  const j = await r.json();
  cache.set(path, j);
  return j;
}
function crest(url, name) { return url ? `<img src="${esc(url)}" alt="" loading="lazy" width="26" height="26">` : ""; }

/* ---------- Mode débutant / expert ---------- */
const modeBtn = $("#modeBtn");
function applyMode() {
  const expert = store.get("expert", false);
  document.body.classList.toggle("expert", expert);
  modeBtn.textContent = expert ? "Mode expert" : "Mode débutant";
  modeBtn.setAttribute("aria-pressed", String(expert));
}
modeBtn.addEventListener("click", () => { store.set("expert", !store.get("expert", false)); applyMode(); });
applyMode();

/* ---------- Composants ---------- */
function bar(p) {
  if (!p) return '<div class="note">Pas assez de données pour calculer ce match.</div>';
  const seg = (k) => `<div class="${k}" style="flex:${Math.max(p[k], 0.04)}" title="${LAB[k]} : ${pct(p[k])}">${p[k] >= 0.12 ? LAB[k] + " " + Math.round(p[k] * 100) + "%" : ""}</div>`;
  return `<div class="bar" role="img" aria-label="Victoire domicile ${pct(p.H)}, nul ${pct(p.D)}, victoire extérieur ${pct(p.A)}">${seg("H")}${seg("D")}${seg("A")}</div>
          <div class="barlegend"><span>1 = domicile</span><span>N = nul</span><span>2 = extérieur</span></div>`;
}
function confBadge(c) { return `<span class="badge c-${esc(c)}" title="Niveau de confiance du pronostic">Confiance ${esc(c)}</span>`; }
function riskBadge(r) {
  if (!r) return "";
  const cls = "r-" + r.level.replace(/\s+/g, "-");
  const icon = r.score > 60 ? "⚠️" : r.score >= 30 ? "👀" : "✓";
  return `<span class="badge ${cls}" title="Score de risque de surprise ${r.score}/100">${icon} Surprise ${r.score}/100 · ${esc(r.level)}</span>`;
}
function formDots(list) {
  return `<span class="form" aria-label="Forme">${(list || []).slice(0, 5).map((m) => `<i class="${m.result}" title="${esc(m.opponent)} ${m.gf}-${m.ga}">${m.result}</i>`).join("")}</span>`;
}
function teamsLine(m, score) {
  return `<div class="teams"><div class="t">${crest(m.home_crest)}<span>${esc(m.home)}</span></div>
    <div class="score">${score ?? "–"}</div><div class="t away"><span>${esc(m.away)}</span>${crest(m.away_crest)}</div></div>`;
}

/* ---------- Écran : liste des matchs (v2, inspirée FotMob / LiveScore / Opta) ---------- */
const dayKey = (iso) => new Date(iso).toLocaleDateString("fr-CA"); // AAAA-MM-JJ local
function dayLabel(key) {
  const today = dayKey(new Date().toISOString());
  const t = new Date(); t.setDate(t.getDate() + 1); const tomorrow = dayKey(t.toISOString());
  const y = new Date(); y.setDate(y.getDate() - 1); const yesterday = dayKey(y.toISOString());
  if (key === today) return "Aujourd'hui";
  if (key === tomorrow) return "Demain";
  if (key === yesterday) return "Hier";
  return new Date(key + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
}
/** Phrase simple à la manière d'Opta : qui est favori, et à quel point. */
function headline(m) {
  const p = m.probs; if (!p) return "";
  const fav = Object.keys(p).reduce((a, b) => (p[a] > p[b] ? a : b));
  const v = Math.round(p[fav] * 100);
  if (fav === "D") return `Match très serré : le nul est l'issue la plus probable (${v} %).`;
  const team = fav === "H" ? m.home : m.away;
  if (p[fav] < 0.45) return `${team} légèrement favori (${v} %), mais tout reste ouvert.`;
  return `${team} favori : il gagne dans ${v} % des cas selon Flair.`;
}
function favPill(m) {
  const p = m.probs; if (!p) return '<span class="pill muted">—</span>';
  const fav = Object.keys(p).reduce((a, b) => (p[a] > p[b] ? a : b));
  return `<span class="pill p-${fav}" title="Issue la plus probable">${LAB[fav]} · ${Math.round(p[fav] * 100)}%</span>`;
}
function miniBar(p) {
  if (!p) return "";
  return `<div class="mini" aria-hidden="true"><i class="H" style="flex:${p.H}"></i><i class="D" style="flex:${p.D}"></i><i class="A" style="flex:${p.A}"></i></div>`;
}
function icons(m) {
  let s = "";
  if (m.ai_used) s += '<span title="Analysé par Claude et Gemini">🤖</span>';
  if (m.risk && m.risk.score > 60) s += '<span title="Match piégeux">⚠️</span>';
  else if (m.risk && m.risk.score >= 30) s += '<span title="À surveiller">👀</span>';
  if ((store.get("votes", {}))[m.id]) s += '<span title="Tu as donné ton avis">🗳️</span>';
  return s;
}
function row(m, now, seen) {
  const started = new Date(m.utc_date).getTime() < now;
  const isNew = m.version && seen[m.id] && seen[m.id] !== m.version;
  const done = m.status === "terminé";
  const left = done ? `<b>${m.fthg}-${m.ftag}</b><small>Terminé</small>` : started ? `<b>…</b><small>En attente</small>` : `<b>${fmtTime(m.utc_date)}</b>`;
  let res = "";
  if (done && m.official_palier && m.probs) {
    const ok = m.pick === (m.fthg > m.ftag ? "H" : m.fthg === m.ftag ? "D" : "A");
    res = ok ? '<span class="pill ok">✓ trouvé</span>' : '<span class="pill ko">✗ raté</span>';
  }
  return `<a class="mrow${isNew ? " new" : ""}" href="#/match/${m.id}" aria-label="${esc(m.home)} contre ${esc(m.away)}">
    <span class="when">${left}</span>
    <span class="tt"><span>${crest(m.home_crest)}${esc(m.home)}</span><span>${crest(m.away_crest)}${esc(m.away)}</span>${miniBar(m.probs)}</span>
    <span class="right">${res || favPill(m)}<span class="ic">${isNew ? '<span class="dot" title="Mis à jour"></span>' : ""}${icons(m)}</span></span></a>`;
}
async function viewMatches(params) {
  const data = await api("matches.json", { fresh: true });
  const seen = store.get("seen", {});
  const favTeams = store.get("favTeams", []);
  const all = data.matches || [];
  const now = Date.now();
  // Bandeau des jours (comme FotMob) : le jour du match est toujours visible
  const keys = [...new Set(all.map((m) => dayKey(m.utc_date)))].sort();
  const todayKey = dayKey(new Date().toISOString());
  const defaultKey = keys.find((k) => k >= todayKey && all.some((m) => dayKey(m.utc_date) === k && m.status !== "terminé")) || keys[keys.length - 1];
  const sel = params.get("d") || store.get("day", null) && keys.includes(store.get("day")) && store.get("day") || defaultKey;
  const q = (params.get("q") || "").toLowerCase();
  let list = all.filter((m) => dayKey(m.utc_date) === sel);
  if (q) list = all.filter((m) => (m.home + " " + m.away).toLowerCase().includes(q));
  const followed = all.filter((m) => m.status !== "terminé" && (favTeams.includes(m.home) || favTeams.includes(m.away))).slice(0, 4);
  // Match à la une : le plus net parmi les prochains (repère rapide pour le grand public)
  const next = all.filter((m) => m.status !== "terminé" && new Date(m.utc_date).getTime() > now && m.probs);
  const star = next.sort((a, b) => Math.max(...Object.values(b.probs)) - Math.max(...Object.values(a.probs)))[0];
  const changed = all.filter((m) => m.version && seen[m.id] && seen[m.id] !== m.version);
  const comps = [...new Set(list.map((m) => m.competition))];
  let html = `<div class="days" role="tablist" aria-label="Jour">${keys.map((k) => `<button role="tab" class="day${k === sel ? " on" : ""}" aria-selected="${k === sel}" data-day="${k}">${esc(dayLabel(k))}</button>`).join("")}</div>
    <form class="search" role="search"><input type="search" id="q" placeholder="Rechercher une équipe…" value="${esc(q)}" aria-label="Rechercher une équipe"></form>`;
  { const a = ageMin(data.generated_at); if (a > 120) html += `<a class="note warn" href="#/robots">⏱ Données mises à jour il y a ${ageTxt(a)}. Voir l'état des robots.</a>`; }
  if (changed.length) html += `<div class="note">🔔 ${changed.length} pronostic(s) mis à jour depuis ta visite (compo, blessure, avis des IA…). Repère le point vert.</div>`;
  if (!q && star && sel === defaultKey) html += `<a class="hero" href="#/match/${star.id}"><span class="lab">À la une</span>
      <span class="hteams">${crest(star.home_crest)}<b>${esc(star.home)}</b><span class="vs">–</span><b>${esc(star.away)}</b>${crest(star.away_crest)}</span>
      <span class="hl">${esc(headline(star))}</span>${bar(star.probs)}<span class="small muted">${fmtDate(star.utc_date)} · confiance ${esc(star.confidence)}</span></a>`;
  if (!q && followed.length) html += `<h2 class="gh">★ Mes équipes</h2><div class="league">${followed.map((m) => row(m, now, seen)).join("")}</div>`;
  if (q && !list.length) html += `<div class="empty">Aucun match trouvé pour « ${esc(q)} ».</div>`;
  if (!list.length && !q) html += `<div class="empty">Pas de match ce jour-là.</div>`;
  const groups = q ? [["Résultats de recherche", list]] : comps.map((c) => [c, list.filter((m) => m.competition === c)]);
  for (const [c, ms] of groups) {
    html += `<details class="league" open><summary><span>${esc(c)}</span><span class="small muted">${ms.length} match${ms.length > 1 ? "s" : ""}</span></summary>${ms.map((m) => row(m, now, seen)).join("")}</details>`;
  }
  html += `<p class="legend small muted">🤖 analysé par Claude et Gemini · 👀 à surveiller · ⚠️ piégeux · ● mis à jour<br>Mis à jour ${fmtDate(data.generated_at)} · ${lossPhrase(0.85)}</p>`;
  main.innerHTML = html;
  main.querySelectorAll("[data-day]").forEach((b) => b.addEventListener("click", () => { store.set("day", b.dataset.day); viewMatches(new URLSearchParams()); }));
  const qi = $("#q"); let tmr;
  qi.addEventListener("input", () => { clearTimeout(tmr); tmr = setTimeout(() => { const ps = new URLSearchParams(); if (qi.value.trim()) ps.set("q", qi.value.trim()); viewMatches(ps).then(() => { const n = $("#q"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }); }, 250); });
  $(".search").addEventListener("submit", (e) => e.preventDefault());
}

/* ---------- Écran : dossier du match (module K) ---------- */
async function viewMatch(id) {
  let d;
  try { d = await api(`match/${id}.json`, { fresh: true }); }
  catch { main.innerHTML = `<div class="empty">Ce match n'est plus disponible.<br><a href="#/">Retour aux matchs</a></div>`; return; }
  const m = d.match, p = d.final_probs, od = d.official_data;
  const seen = store.get("seen", {}); const ver = (d.history?.paliers || []).slice(-1)[0]?.sha256?.slice(0, 10);
  if (ver) { seen[id] = ver; store.set("seen", seen); }
  const favs = store.get("favs", []); const isFav = favs.includes(Number(id));
  const fav = p ? Object.keys(p).reduce((a, b) => (p[a] > p[b] ? a : b)) : null;
  const sec = (title, body, open = false, extra = "") => `<details class="sec" ${open ? "open" : ""}><summary>${title}${extra}</summary><div class="in">${body}</div></details>`;

  // Résumé
  let resume = `<div class="big3">${["H", "D", "A"].map((k) => `<div><span class="lab">${k === "H" ? esc(m.home) : k === "D" ? "Match nul" : esc(m.away)}</span><b>${p ? Math.round(p[k] * 100) + "%" : "—"}</b></div>`).join("")}</div>
    ${bar(p)}<div class="badges">${confBadge(d.confidence)}${riskBadge(d.surprise_risk)}
    ${d.model.likely_score ? `<span class="badge">Score probable ${esc(d.model.likely_score)}</span>` : ""}</div>
    <h3>Pourquoi ?</h3><ul class="why">${(d.why || []).map((w) => `<li>${esc(w)}</li>`).join("")}</ul>
    ${p ? `<div class="note">${lossPhrase(p[fav])} Une probabilité n'est pas une promesse.</div>` : ""}
    ${d.unverified?.length ? `<div class="note warn">À confirmer : ${d.unverified.map(esc).join(", ")}. Confiance plafonnée.</div>` : ""}
    <div class="expert-only"><table><thead><tr><th>Source du chiffre</th><th class="num">1</th><th class="num">N</th><th class="num">2</th></tr></thead><tbody>
      ${row3("Flair IA (affiché)", p)}${row3("Modèle statistique (ancre)", d.model_probs)}${row3("Marché sans marge", d.market_consensus)}
      ${Object.entries(d.ai_probs || {}).map(([k, v]) => row3("IA " + k, v)).join("")}</tbody></table>
      <p class="small muted">Qualité des données : ${Math.round(d.data_quality * 100)} % · Version du modèle : ${esc(d.model.model_version)}</p></div>`;

  // Compositions
  const lu = od.compositions.value;
  const compos = isNA(lu) ? `<p>${NA} — les compositions officielles sont publiées environ 1 h avant le match (source : ${esc(od.compositions.source)}). Aucune source gratuite ne fournit les compositions probables.</p>`
    : lu.map((x) => `<h3>${x.side === "home" ? esc(m.home) : esc(m.away)} — ${esc(x.kind)} ${x.formation ? "(" + esc(x.formation) + ")" : ""}</h3>
      <p class="small">${x.starters.map((s) => esc(s.name)).join(", ")}</p>${x.bench?.length ? `<p class="small muted">Remplaçants : ${x.bench.map((s) => esc(s.name)).join(", ")}</p>` : ""}`).join("");
  const abs = od.absences.value;
  const absHtml = isNA(abs) ? `<p>Blessés / suspendus : ${NA}. <span class="small muted">Aucune source gratuite fiable en temps réel : sans information, l'incertitude est plus grande.</span></p>`
    : `<table><tbody>${abs.map((a) => `<tr><td>${a.team_side === "home" ? esc(m.home) : esc(m.away)}</td><td>${esc(a.player_name)}</td><td>${esc(a.kind)}</td></tr>`).join("")}</tbody></table>`;

  // Contexte
  const id0 = od.identite, ctx = od.contexte, rep = od.historique.repos_calendrier;
  const w = ctx.meteo.value;
  const contexte = `<dl class="kv">
    <dt>Compétition</dt><dd>${esc(id0.competition)}${id0.journee !== "indisponible" ? " · journée " + esc(id0.journee) : ""}</dd>
    <dt>Coup d'envoi</dt><dd>${fmtDate(id0.date_utc, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}${id0.horaire_a_confirmer ? ' <span class="warn">(horaire à confirmer)</span>' : ""}</dd>
    <dt>Stade</dt><dd>${isNA(id0.stade) ? NA : esc(id0.stade)}${!isNA(id0.ville) ? ", " + esc(id0.ville) : ""}</dd>
    <dt>Arbitre</dt><dd>${isNA(id0.arbitre) ? NA : esc(id0.arbitre)}</dd>
    <dt>Statut</dt><dd>${esc(id0.statut)}</dd>
    <dt>Météo</dt><dd>${isNA(w) ? NA : `${esc(w.label)}, ${Math.round(w.temp_c)} °C, pluie ${w.precip_mm} mm, vent ${Math.round(w.wind_kmh)} km/h`}</dd>
    <dt>Enjeu</dt><dd>${esc(m.home)} : ${esc(ctx.enjeu.home)}<br>${esc(m.away)} : ${esc(ctx.enjeu.away)}</dd>
    <dt>Repos</dt><dd>${esc(m.home)} : ${rep.home?.rest_days ?? "?"} j · ${esc(m.away)} : ${rep.away?.rest_days ?? "?"} j</dd>
    <dt>Derby</dt><dd>${ctx.derby ? "oui" : "non"}</dd>
    <dt>Pelouse, conférences</dt><dd>${NA}</dd></dl>`;

  // Statistiques
  const ts = od.stats_avancees.value, h2h = od.historique.confrontations;
  const st = (k, lab, unit = "") => `<tr><td>${lab}</td><td class="num">${ts.home?.[k] ?? "—"}${unit}</td><td class="num">${ts.away?.[k] ?? "—"}${unit}</td></tr>`;
  const stats = `<p>Forme (5 derniers) : ${esc(m.home)} ${formDots(od.historique.forme.home)} · ${esc(m.away)} ${formDots(od.historique.forme.away)}</p>
    ${isNA(ts) ? NA : `<div class="scroll"><table><thead><tr><th>Moyenne par match (saison)</th><th class="num">${esc(m.home)}</th><th class="num">${esc(m.away)}</th></tr></thead><tbody>
      ${st("points_per_game", "Points")}${st("goals_for", "Buts marqués")}${st("goals_against", "Buts encaissés")}${st("xg_for", "xG pour")}${st("xg_against", "xG contre")}
      ${st("shots_for", "Tirs")}${st("sot_for", "Tirs cadrés")}${st("corners_for", "Corners")}${st("yellow", "Cartons jaunes")}${st("clean_sheet", "Matchs sans encaisser", " %")}${st("btts", "Les deux marquent", " %")}${st("over25", "Plus de 2,5 buts", " %")}
    </tbody></table></div><p class="small muted">Possession et pressing : ${NA} (pas dans nos sources gratuites).</p>`}
    <h3>Confrontations directes (${h2h.summary.n})</h3>
    ${h2h.summary.n ? `<p>${esc(m.home)} ${h2h.summary.home_wins} victoire(s) · ${h2h.summary.draws} nul(s) · ${esc(m.away)} ${h2h.summary.away_wins} victoire(s) · ${h2h.summary.goals_avg} buts/match</p>
      <table><tbody>${h2h.matches.slice(0, 6).map((x) => `<tr><td>${new Date(x.date).toLocaleDateString("fr-FR")}</td><td>${esc(x.home)} – ${esc(x.away)}</td><td class="num">${x.fthg}-${x.ftag}</td></tr>`).join("")}</tbody></table>` : NA}`;

  // Marché
  const od2 = d.odds;
  let marche;
  if (!od2.available) marche = `<p class="grey">${NA} — ${esc(od2.reason || "")}</p>`;
  else {
    const cur = od2.current?.probs;
    marche = `<p class="small">Les cotes sont des <b>données d'information</b>, converties en probabilités sans la marge du bookmaker pour les comparer au modèle. Aucun lien, aucun pari.</p>
      <table><thead><tr><th></th><th class="num">1</th><th class="num">N</th><th class="num">2</th></tr></thead><tbody>
      ${row3("Ouverture", od2.opening?.probs)}${row3("Actuel", cur)}${row3("Clôture", od2.closing?.probs)}${row3("Modèle Flair", d.model_probs)}</tbody></table>
      ${cur && d.model_probs ? `<p class="small">Écart modèle / marché : ${["H", "D", "A"].map((k) => { const v = Math.round((d.model_probs[k] - cur[k]) * 100); return `${LAB[k]} : ${v > 0 ? "+" : ""}${v} pt${Math.abs(v) > 1 ? "s" : ""}`; }).join(" · ")}</p>` : ""}
      ${od2.anomalies?.length ? `<div class="note warn">Mouvement inhabituel : ${od2.anomalies.map((a) => `${esc(a.selection)} ${a.points > 0 ? "+" : ""}${a.points} pts`).join(", ")} (indice de contexte, pas une preuve).</div>` : ""}
      <div class="expert-only"><p class="small muted">Référence : ${esc(od2.current?.reference || "—")} · ${od2.current?.books || 0} bookmakers · marge moyenne ${pct(od2.current?.avg_margin, 1)} · méthode : ${esc(od2.method)}</p>
      ${Object.entries(od2.markets || {}).map(([k, v]) => marketTable(v)).join("")}
      ${od2.derived && Object.keys(od2.derived).length ? `<p class="small">Calculés depuis le 1/N/2 : ${Object.entries(od2.derived).map(([k, v]) => `${esc(k)} (${Object.entries(v).map(([a, b]) => `${esc(a)} ${pct(b)}`).join(", ")})`).join(" · ")}</p>` : ""}
      <p class="small muted">Marchés non couverts par nos sources gratuites : ${(od2.missing_markets || []).map(esc).join(", ") || "aucun"}.</p></div>`;
  }

  // Avis des IA (modules D, J)
  const ai = d.ai || {};
  let ias;
  if (!ai.enabled) ias = `<p class="grey">IA non branchées pour l'instant. Le pronostic affiché vient du modèle statistique seul. <span class="small">(Il suffit d'ajouter une clé API pour activer Claude et une autre IA : voir le guide.)</span></p>`;
  else if (!ai.ok) ias = `<p>${esc(ai.reason || "Pas encore consultées pour ce palier.")} Les IA font leur compte rendu la veille à 18 h, puis un ajustement le jour J après l'annonce des compositions.</p>`;
  else ias = `<table><thead><tr><th>IA</th><th class="num">1</th><th class="num">N</th><th class="num">2</th></tr></thead><tbody>
      ${Object.entries(ai.per_ai).map(([k, v]) => row3(k, v.probs)).join("")}${row3("Synthèse (bornée)", ai.synthesis)}${row3("Modèle (ancre)", d.model_probs)}</tbody></table>
      ${(ai.disagreements || []).map((x) => `<div class="note warn">${esc(x)}</div>`).join("")}
      ${Object.entries(ai.per_ai).map(([k, v]) => `<h3>${esc(k)}</h3><ul class="why">${v.arguments.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
        ${v.adjustments.length ? `<p class="small">Ajustements justifiés : ${v.adjustments.map((a) => `${esc(a.reason)} <span class="muted">[${esc(a.data_ref)}]</span>`).join(" · ")}</p>` : ""}
        ${v.rejected_adjustments.length ? `<p class="small muted">${v.rejected_adjustments.length} ajustement(s) rejeté(s) : aucune donnée citée.</p>` : ""}`).join("")}
      <p class="small muted">Écart maximal autorisé par rapport au modèle : ±${ai.max_shift_points} points.</p>`;
  const it = d.intuition_score;
  const intu = !it?.available ? `<p class="grey">Intuition humaine : ${NA} (${esc(it?.reason || "")})</p>`
    : `<h3>Score d'intuition humaine</h3><p>Score : ${esc(m.home)} ${it.score.home > 0 ? "+" : ""}${it.score.home} · ${esc(m.away)} ${it.score.away > 0 ? "+" : ""}${it.score.away} (échelle −100 / +100) · consensus ${esc(it.consensus)}</p>
      <p class="small muted">${esc(it.weight_note)}</p>
      ${it.headlines?.length ? `<ul class="small">${it.headlines.map((h) => `<li><a href="${esc(h.link)}" target="_blank" rel="noopener nofollow">${esc(h.title)}</a> <span class="muted">— ${esc(h.source)}</span></li>`).join("")}</ul>` : ""}`;

  // Risques (module F)
  const rk = d.surprise_risk;
  const risques = `<p>${riskBadge(rk)}</p><p class="small muted">Moins de 30 : normal · 30 à 60 : à surveiller · plus de 60 : match piégeux. Ce score ne peut que baisser la confiance.</p>
    ${rk.items.length ? `<ul>${rk.items.map((i) => `<li>${esc(i.text)} <span class="muted small">(+${i.points})</span></li>`).join("")}</ul>` : "<p>Rien d'anormal repéré.</p>"}
    <h3>L'avocat du diable</h3><ul>${(d.devils_advocate || []).map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
    <div class="expert-only"><h3>Check-list</h3><p class="small">${Object.entries(rk.checklist).map(([k, v]) => `${v ? "⚠️" : "✓"} ${esc(k)}`).join(" · ")}</p></div>`;

  // Journal (module G)
  const hist = d.history || {};
  const journalHtml = (hist.changelog || []).length ? `<ul class="timeline">${hist.changelog.map((c) => `<li><b>${esc(c.palier)}</b> <span class="muted small">${fmtDate(c.at)}</span><br>${c.changes.map(esc).join(" · ")}</li>`).join("")}</ul>
    <p class="small muted">Chaque version est figée et signée (empreinte SHA-256) avant le match : impossible de la modifier après coup sans que ça se voie. ${hist.official ? "Version notée : " + esc(hist.official) + "." : "Version notée : la dernière publiée avant le coup d'envoi."}</p>`
    : `<p>Pas encore de version figée : la première est publiée à J-3 (3 jours avant le match).</p>`;

  // Sources
  const sources = `<ul class="small">${d.sources.map((s) => `<li><b>${esc(s.name)}</b> — licence : ${esc(s.license)} · quota : ${esc(s.quota || "?")} · fiabilité : ${esc(s.reliability || "?")}</li>`).join("")}</ul>
    <p class="small">Collecté le ${fmtDate(d.fetched_at)}.</p>
    ${d.missing_fields.length ? `<p class="small muted">Données indisponibles : ${[...new Set(d.missing_fields)].map(esc).join(", ")}.</p>` : ""}`;

  const after = od.apres_match;
  // Le duel des avis : statistiques, IA, humains, marché — côte à côte (cœur de Flair IA)
  const voices = [["📊 Statistiques", d.model_probs, "modèle Dixon-Coles + Elo"]];
  for (const [k, v] of Object.entries(ai.per_ai || {})) voices.push([k === "Claude" ? "🟠 Claude" : k === "Gemini" ? "🔵 Gemini" : "🤖 " + k, v.probs, v.arguments?.[0] || ""]);
  if (it?.available && d.model_probs && it.applied_points_home) voices.push(["🧠 Humains", null, `l'actualité et les experts déplacent de ${it.applied_points_home > 0 ? "+" : ""}${it.applied_points_home} pt vers ${it.applied_points_home > 0 ? esc(m.home) : esc(m.away)}`]);
  if (d.market_consensus) voices.push(["💶 Marché", d.market_consensus, "cotes sans marge (information)"]);
  const duel = `<div class="duel">${voices.map(([who, pr, note]) => `<div class="voice"><span class="who">${who}</span>${pr ? `<span class="vals">${["H", "D", "A"].map((k) => `<b class="v-${k}">${Math.round(pr[k] * 100)}</b>`).join("")}</span>${miniBar(pr)}` : ""}${note ? `<span class="small muted">${esc(note)}</span>` : ""}</div>`).join("")}
    <div class="voice final"><span class="who">⭐ Flair IA</span><span class="vals">${p ? ["H", "D", "A"].map((k) => `<b class="v-${k}">${Math.round(p[k] * 100)}</b>`).join("") : "—"}</span>${miniBar(p)}<span class="small muted">synthèse affichée</span></div></div>
    ${!ai.ok ? `<p class="small muted">${ai.enabled ? "Les IA donneront leur avis la veille du match à 18 h, puis après les compositions." : "IA non branchées : le pronostic vient des statistiques seules."}</p>` : ai.from_palier ? `<p class="small muted">Avis des IA rendus au palier ${esc(ai.from_palier)}.</p>` : ""}`;
  const humains = !it?.available ? `<p class="grey">Pas encore d'avis humains collectés pour ce match.</p>` :
    `${it.live_search ? '<p class="small">🔎 Actualité lue en direct sur le web par Gemini.</p>' : ""}
     ${(it.key_facts || []).length ? `<h3>Ce que disent les infos</h3><ul class="why">${it.key_facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
     ${(it.experts || []).length ? `<h3>Avis d'experts</h3><ul class="why">${it.experts.map((e) => `<li><b>${esc(e.who)}</b> : ${e.pick === "home" ? esc(m.home) : e.pick === "away" ? esc(m.away) : "match nul"} — ${esc(e.why || "")}</li>`).join("")}</ul>` : ""}
     ${intu}`;
  const votes = store.get("votes", {}); const myVote = votes[id];
  const vote = m.status === "terminé" || new Date(m.utc_date) < new Date() ? "" :
    `<div class="card vote"><h2>Et toi, tu vois quoi ?</h2><div class="picks">${["H", "D", "A"].map((k) => `<button type="button" data-vote="${k}" aria-pressed="${myVote === k}"><b>${LAB[k]}</b><br><span class="small">${k === "H" ? esc(m.home) : k === "D" ? "Nul" : esc(m.away)}</span></button>`).join("")}</div>
     <p class="small muted">Ton avis reste sur ton appareil. Tu verras ensuite si tu as fait mieux que l'IA.</p></div>`;
  const tabs = [["resume", "Résumé"], ["avis", "Avis"], ["stats", "Stats"], ["infos", "Infos"]];
  const panels = {
    resume: resume + (!isNA(after) ? `<div class="note">Score final <b>${esc(after.score)}</b> (mi-temps ${esc(after.mi_temps)})</div>` : "") + `<h2>Le duel des avis</h2>` + duel + vote + sec("Risques et avocat du diable", risques, rk.score >= 30),
    avis: `<h2>Les IA</h2>` + ias + `<h2>Les humains</h2>` + humains,
    stats: sec("Statistiques", stats, true) + sec("Compos et absences", compos + absHtml) + sec("Contexte", contexte) + sec("Marché (information)", marche),
    infos: sec("Journal des versions", journalHtml, true) + sec("Sources et données", sources),
  };
  const cur = store.get("matchTab", "resume");
  main.innerHTML = `<p><a href="#/" class="small">← Matchs</a></p>
    <div class="mhead"><div class="meta"><span>${esc(m.competition)}</span><span>${fmtDate(m.utc_date)}</span></div>
    ${teamsLine(m, m.score)}<p class="hl center">${esc(headline({ ...m, probs: p }))}</p>
    ${m.status === "terminé" && !d.history?.official ? '<div class="note warn">Aucun pronostic n\'avait été figé avant ce match : chiffres recalculés après coup, non comptés dans la Performance.</div>' : ""}
    <div class="row center-row"><button class="btn ghost" id="shareBtn" type="button">↗ Partager</button>
      <button class="btn ghost" id="favBtn" type="button" aria-pressed="${isFav}">${isFav ? "★ Suivi" : "☆ Suivre"}</button>
      <button class="btn ghost" id="teamBtn" type="button">♥ Mes équipes</button>
      <a class="btn ghost" href="#/jeu/parier/${m.id}">🎯 Pari virtuel</a></div></div>
    <div class="mtabs" role="tablist">${tabs.map(([k, l]) => `<button role="tab" data-tab="${k}" aria-selected="${k === cur}" class="${k === cur ? "on" : ""}">${l}</button>`).join("")}</div>
    ${tabs.map(([k]) => `<section class="panel" data-panel="${k}" ${k === cur ? "" : "hidden"}>${panels[k]}</section>`).join("")}
    <p class="small muted center">Information, aucun résultat garanti. 18+. 09 74 75 13 13</p>`;
  main.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    store.set("matchTab", b.dataset.tab);
    main.querySelectorAll("[data-tab]").forEach((x) => { const on = x === b; x.classList.toggle("on", on); x.setAttribute("aria-selected", String(on)); });
    main.querySelectorAll("[data-panel]").forEach((s) => { s.hidden = s.dataset.panel !== b.dataset.tab; });
  }));
  main.querySelectorAll("[data-vote]").forEach((b) => b.addEventListener("click", () => {
    const v = store.get("votes", {}); v[id] = b.dataset.vote; store.set("votes", v);
    main.querySelectorAll("[data-vote]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
  }));
  $("#shareBtn").addEventListener("click", () => share(m, p, d.confidence));
  $("#favBtn").addEventListener("click", (e) => {
    const f = store.get("favs", []); const i = f.indexOf(Number(id));
    if (i >= 0) f.splice(i, 1); else f.push(Number(id));
    store.set("favs", f); e.target.textContent = i >= 0 ? "☆ Suivre" : "★ Suivi"; e.target.setAttribute("aria-pressed", String(i < 0));
  });
  $("#teamBtn").addEventListener("click", () => {
    const cur = store.get("favTeams", []);
    openDialog(`<div class="dlg"><h2 id="dlgTitle">Mes équipes</h2><p class="small">Tes équipes apparaissent en haut de la liste des matchs.</p>
      ${[m.home, m.away].map((t) => `<label class="check"><input type="checkbox" data-team="${esc(t)}" ${cur.includes(t) ? "checked" : ""}> ${esc(t)}</label>`).join("")}
      <div class="row"><button class="btn" type="button" data-close>OK</button></div></div>`);
    dlg.querySelectorAll("[data-team]").forEach((c) => c.addEventListener("change", () => {
      const f = new Set(store.get("favTeams", [])); if (c.checked) f.add(c.dataset.team); else f.delete(c.dataset.team); store.set("favTeams", [...f]);
    }));
  });
}
function row3(label, p) { return `<tr><td>${esc(label)}</td>${["H", "D", "A"].map((k) => `<td class="num">${p ? pct(p[k]) : "—"}</td>`).join("")}</tr>`; }
function marketTable(v) {
  const books = Object.entries(v.books || {});
  if (!books.length) return "";
  const cols = [...new Set(books.flatMap(([, o]) => Object.keys(o)))].slice(0, 6);
  return `<h3>${esc(v.label)}</h3><div class="scroll"><table><thead><tr><th>Bookmaker (nom informatif)</th>${cols.map((c) => `<th class="num">${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${books.slice(0, 12).map(([b, o]) => `<tr><td>${esc(b)}</td>${cols.map((c) => `<td class="num">${o[c] ?? "—"}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

/* ---------- Partage (module H) ---------- */
function shareUrl(path) { return location.origin + path; }
function qrSvg(text) {
  if (!window.qrcode) return "";
  const q = window.qrcode(0, "M"); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}
function shareDialog(title, text, url) {
  const full = `${text}\n${url}`;
  openDialog(`<div class="dlg"><h2 id="dlgTitle">${esc(title)}</h2><p class="small">${esc(text)}</p>
    <div class="qr" aria-label="QR code du lien">${qrSvg(url)}</div>
    <div class="row"><a class="btn" href="https://wa.me/?text=${encodeURIComponent(full)}" target="_blank" rel="noopener">WhatsApp</a>
      <a class="btn ghost" href="sms:?&body=${encodeURIComponent(full)}">SMS</a>
      <button class="btn ghost" type="button" id="copyBtn">Copier le lien</button>
      <button class="btn ghost" type="button" data-close>Fermer</button></div></div>`);
  $("#copyBtn").addEventListener("click", async (e) => {
    try { await navigator.clipboard.writeText(url); e.target.textContent = "Lien copié ✓"; }
    catch { prompt("Copie ce lien :", url); }
  });
}
async function share(m, p, conf) {
  const url = shareUrl(`/m/${m.id}`);
  const text = `${m.home} - ${m.away} : 1 ${pct(p?.H)} · N ${pct(p?.D)} · 2 ${pct(p?.A)} (confiance ${conf}). Pronostic informatif, aucun résultat garanti. 18+. 09 74 75 13 13`;
  if (navigator.share) { try { await navigator.share({ title: "Flair IA", text, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
  shareDialog("Partager ce pronostic", text, url);
}

/* ---------- Écran : Performance ---------- */
function calibrationSvg(cal) {
  if (!cal?.length) return "";
  const W = 300, H = 220, pad = 30, s = (v) => pad + (v / 100) * (W - 2 * pad), y = (v) => H - pad - (v / 100) * (H - 2 * pad);
  const pts = cal.filter((c) => c.n >= 10);
  return `<svg class="cal" viewBox="0 0 ${W} ${H}" role="img" aria-label="Courbe de calibration : probabilité annoncée contre fréquence observée">
    <line x1="${s(0)}" y1="${y(0)}" x2="${s(100)}" y2="${y(100)}" stroke="currentColor" stroke-dasharray="4 4" opacity=".35"/>
    <line x1="${s(0)}" y1="${y(0)}" x2="${s(100)}" y2="${y(0)}" stroke="currentColor" opacity=".3"/><line x1="${s(0)}" y1="${y(0)}" x2="${s(0)}" y2="${y(100)}" stroke="currentColor" opacity=".3"/>
    <polyline fill="none" stroke="var(--brand)" stroke-width="2.5" points="${pts.map((c) => `${s(c.annonce)},${y(c.observe)}`).join(" ")}"/>
    ${pts.map((c) => `<circle cx="${s(c.annonce)}" cy="${y(c.observe)}" r="${Math.min(7, 2 + Math.sqrt(c.n) / 4)}" fill="var(--brand)"><title>Annoncé ${c.annonce} % → observé ${c.observe} % (${c.n} cas)</title></circle>`).join("")}
    <text x="${s(50)}" y="${H - 6}" text-anchor="middle">probabilité annoncée</text><text x="10" y="${y(50)}" transform="rotate(-90 10 ${y(50)})" text-anchor="middle">fréquence observée</text>
    ${[0, 50, 100].map((v) => `<text x="${s(v)}" y="${y(0) + 12}" text-anchor="middle">${v}</text>`).join("")}</svg>
    <p class="small muted center">Sur la diagonale pointillée = probabilités justes. Points de 10 cas ou plus.</p>`;
}
function metricsTable(obj) {
  const rows = Object.entries(obj || {}).filter(([, v]) => v);
  if (!rows.length) return NA;
  return `<div class="scroll"><table><thead><tr><th></th><th class="num">Matchs</th><th class="num">Favori trouvé</th><th class="num">Log-loss</th><th class="num">Brier</th></tr></thead>
    <tbody>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="num">${v.n}</td><td class="num">${nf(v.accuracy, 1)} %</td><td class="num">${nf(v.logloss, 3)}</td><td class="num">${nf(v.brier, 3)}</td></tr>`).join("")}</tbody></table></div>
    <p class="small muted">Log-loss et Brier : plus c'est bas, plus les probabilités étaient justes.</p>`;
}
async function viewPerf() {
  const [perf, bt, st] = await Promise.all([api("performance.json", { fresh: true }), api("backtest.json").catch(() => null), api("status.json").catch(() => null)]);
  let html = `<h1>Performance de Flair IA</h1><p class="muted">Tous les résultats, y compris les échecs. ${esc(perf.rule)}</p>`;
  if (!perf.n_matches) html += `<div class="card"><p>${esc(perf.message)}</p></div>`;
  else {
    html += `<div class="card"><h2>En conditions réelles (${perf.n_matches} matchs)</h2>${metricsTable(perf.metrics)}
      <h3>Comparaison équitable avec le marché (${perf.fair_comparison.n} matchs)</h3>${metricsTable({ "Flair IA": perf.fair_comparison["Flair IA"], "Marché": perf.fair_comparison["Marché"] })}</div>
      <div class="card"><h2>Calibration</h2>${calibrationSvg(perf.calibration)}</div>
      <div class="card"><h2>Classement des IA</h2>${perf.leaderboard.length ? `<ol class="lb">${perf.leaderboard.map((b, i) => `<li><b>${i + 1}</b><span>${esc(b.name)} <span class="muted small">(${b.n} matchs)</span></span><span class="small">log-loss ${b.logloss}</span></li>`).join("")}</ol>` : NA}
        <p class="small muted">${esc(perf.meta_model.note)}</p></div>
      <div class="card"><h2>Le score de risque sert-il à quelque chose ?</h2><p>AUC : <b>${perf.risk_score.auc ?? "pas assez de données"}</b> · alertes « piégeux » : ${perf.risk_score.alerts} dont ${perf.risk_score.false_alerts} fausse(s) alerte(s).</p><p class="small muted">${esc(perf.risk_score.note)}</p></div>
      <div class="card"><h2>Intuition : test A/B</h2>${metricsTable({ "Calcul seul": perf.intuition_ab.calcul_seul, "Calcul + intuition": perf.intuition_ab.calcul_plus_intuition })}<p class="small muted">Décision : ${esc(perf.intuition_ab.decision)}</p></div>
      <div class="card"><h2>Post-mortem des grosses erreurs (favori à plus de 70 %)</h2>${perf.post_mortems.length ? perf.post_mortems.map((x) => `<p><b>${esc(x.match)}</b> ${esc(x.score)} — favori à ${pct(x.favourite_prob)}<br><span class="small">${esc(x.cause)}. ${esc(x.lesson)}</span></p>`).join("") : "<p>Aucune pour l'instant.</p>"}</div>
      <div class="card"><h2>Derniers matchs notés</h2><table><tbody>${perf.recent.map((r) => `<tr><td><a href="#/match/${r.match_id}">${esc(r.match)}</a><br><span class="small muted">${new Date(r.date).toLocaleDateString("fr-FR")} · version ${esc(r.palier)}</span></td><td class="num">${esc(r.score)}</td><td>${r.ok ? '<span class="badge ok">trouvé</span>' : '<span class="badge ko">raté</span>'}</td></tr>`).join("")}</tbody></table></div>`;
  }
  if (bt?.available) {
    html += `<div class="card"><h2>Backtest : simulation sur le passé</h2><p class="small">${esc(bt.method)}. Saisons ${bt.seasons.map(esc).join(", ")} · ${bt.n} matchs (${bt.competitions.map(esc).join(", ")}).</p>
      ${metricsTable(bt.overall)}<div class="note">${esc(bt.verdict)}</div>${calibrationSvg(bt.calibration)}
      <details class="expert-only"><summary class="small">Par saison</summary>${Object.entries(bt.by_season).map(([s, v]) => `<h3>${esc(s)}</h3>${metricsTable(v)}`).join("")}</details></div>`;
  }
  if (st) {
    html += `<div class="card expert-only"><h2>État technique</h2><p class="small">Dernière mise à jour du robot : ${fmtDate(st.generated_at)} (${st.duration_s} s).</p>
      <table><tbody>${(st.sources || []).map((s) => `<tr><td>${esc(s.source)}</td><td>${esc(s.status)}</td><td class="small muted">${esc((s.message || "").slice(0, 80))}</td></tr>`).join("")}</tbody></table>
      <p class="small">IA : ${st.ai.providers_configured.length ? st.ai.providers_configured.map(esc).join(", ") : "aucune configurée"} · dépensé ce mois-ci ${st.ai.spent_eur} € sur un plafond de ${st.ai.budget_eur} €.</p></div>`;
  }
  main.innerHTML = html;
}

/* ---------- Écran : Infos ---------- */
async function viewInfos() {
  main.innerHTML = `<h1>Comprendre Flair IA</h1>
  <div class="card"><h2>En 30 secondes</h2>
    <p>Pour chaque match, Flair IA calcule trois probabilités : victoire de l'équipe à domicile (1), match nul (N), victoire de l'équipe à l'extérieur (2).</p>
    <p><b>Une probabilité n'est pas une promesse.</b> ${lossPhrase(0.85)} Même un excellent modèle se trompe souvent : c'est normal, c'est le football.</p></div>
  <div class="card"><h2>Comment c'est calculé</h2><ul>
    <li><b>L'ancre statistique</b> : un modèle Dixon-Coles (forces d'attaque et de défense, buts et xG) et un classement Elo, calculés sur 3 saisons.</li>
    <li><b>Les cotes</b> servent seulement de comparaison : elles n'entrent pas dans le calcul.</li>
    <li><b>Les IA</b> (quand elles sont branchées) donnent un avis avec les mêmes données. Elles ne peuvent pas s'écarter du modèle de plus de quelques points, et chaque écart doit citer une donnée.</li>
    <li><b>L'étude sur 3 jours</b> : une version est figée à J-3, J-2, J-1, H-3 et H-1. Seule la dernière avant le match est notée.</li>
    <li><b>Le risque de surprise</b> (0 à 100) signale ce que le modèle voit mal : fatigue, enjeu, derby, météo, désaccord avec le marché…</li></ul></div>
  <div class="card"><h2>Confiance</h2><p><span class="badge c-élevé">élevé</span> favori net et données complètes · <span class="badge c-moyen">moyen</span> · <span class="badge c-faible">faible</span> match ouvert, données manquantes ou contexte piégeux.</p></div>
  <div class="card"><h2>Jeu responsable</h2>
    <p>Flair IA est <b>gratuit</b>, <b>sans publicité</b>, <b>sans argent réel</b>, sans lien vers un site de paris. Le jeu entre amis utilise uniquement des crédits virtuels.</p>
    <p>Application réservée aux <b>18 ans et plus</b>. Si le jeu devient un problème pour toi ou un proche : <b>Joueurs Info Service</b> <a href="tel:0974751313">09 74 75 13 13</a> (appel non surtaxé). Tu peux aussi demander une interdiction volontaire de jeux sur le site de l'ANJ.</p></div>
  <div class="card"><h2>Tes données</h2><p>Sans compte, rien ne quitte ton appareil : tes matchs suivis et réglages restent dans ton navigateur. Aucun cookie publicitaire, aucun suivi. Les liens partagés ne contiennent aucune donnée personnelle.</p>
    <button class="btn ghost" id="resetBtn" type="button">Effacer mes données sur cet appareil</button></div>
  <div class="card"><h2>Alertes</h2><p>Dans cette version, les changements (compositions, blessures, cotes) sont signalés par un badge « Mis à jour » à ta prochaine visite. Les notifications push ne sont pas encore disponibles.</p></div>
  <div class="card"><h2>Revoir la présentation</h2><button class="btn ghost" id="onbBtn" type="button">Revoir les 3 écrans d'accueil</button></div>
  <p class="small muted center">Flair IA · version 1.0 · <a href="#/perf">Performance publique</a></p>`;
  $("#resetBtn").addEventListener("click", () => { if (confirm("Effacer tes réglages, matchs suivis et paris virtuels solo sur cet appareil ?")) { try { Object.keys(localStorage).filter((k) => k.startsWith("flair.")).forEach((k) => localStorage.removeItem(k)); } catch { } location.reload(); } });
  $("#onbBtn").addEventListener("click", () => onboarding(true));
}

/* ---------- Écran : état des robots ---------- */
const ageMin = (iso) => Math.round((Date.now() - new Date(iso).getTime()) / 60000);
const ageTxt = (m) => (m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${Math.round(m / 1440)} jours`);
async function updateBotDot() {
  const dot = $("#botDot"); if (!dot) return;
  try {
    const st = await api("status.json", { fresh: true });
    const a = ageMin(st.generated_at);
    const aiKo = (st.ai_check || []).some((c) => !c.ok);
    const lvl = a > 180 ? "bad" : (a > 75 || aiKo) ? "warn" : "ok";
    dot.className = "botdot " + lvl;
    dot.title = `Robots : données d'il y a ${ageTxt(a)}${aiKo ? " · une IA ne répond pas" : ""}`;
    dot.setAttribute("aria-label", dot.title);
  } catch { dot.className = "botdot bad"; dot.title = "Robots : état inconnu"; }
}
async function viewRobots() {
  const st = await api("status.json", { fresh: true });
  const a = ageMin(st.generated_at);
  const lvl = a > 180 ? "bad" : a > 75 ? "warn" : "ok";
  const icon = (ok) => (ok === "ok" || ok === true ? "🟢" : ok === "ignoré" ? "⚪" : ok === "warn" ? "🟠" : "🔴");
  const prov = Object.fromEntries((st.ai?.by_provider || []).map((p) => [p.provider, p]));
  let html = `<h1>État des robots</h1>
  <div class="card"><h2>${icon(lvl)} Robot de collecte</h2>
    <p>Dernière publication : <b>${fmtDate(st.generated_at)}</b> (il y a ${ageTxt(a)}) · durée ${st.duration_s} s</p>
    <p class="small muted">Passage prévu toutes les 30 minutes. Un second robot (le veilleur) le relance si les données ont plus de 75 minutes et ouvre une alerte au-delà de 3 heures.</p>
    ${lvl !== "ok" ? `<div class="note warn">Les données ne sont pas fraîches : le veilleur va relancer le robot. Si ça dure, regarde les alertes sur GitHub.</div>` : ""}
    ${st.run?.url ? `<p class="small"><a href="${esc(st.run.url)}" target="_blank" rel="noopener">Voir le journal du dernier passage</a> (${esc(st.run.event || "")})</p>` : ""}</div>
  <div class="card"><h2>Les IA</h2>${(st.ai_check || []).length ? `<table><tbody>${st.ai_check.map((c) => {
      const p = prov[c.provider] || {};
      return `<tr><td>${icon(c.ok)} <b>${esc(c.provider)}</b><br><span class="small muted">${esc(c.model || "")}</span></td>
        <td class="small">${esc(c.message)}${p.last24h ? `<br><span class="muted">24 h : ${p.last24h.ok}/${p.last24h.calls} appels réussis${p.last_ok ? " · dernier succès " + fmtDate(p.last_ok) : ""}</span>` : ""}
        ${(p.last_errors || []).length ? `<details><summary class="small">Dernières erreurs</summary><ul class="small">${p.last_errors.map((e) => `<li>${fmtDate(e.at)} (${esc(e.role)}) : ${esc(e.error)}</li>`).join("")}</ul></details>` : ""}</td></tr>`;
    }).join("")}</tbody></table>` : `<p class="small muted">Test de connexion pas encore disponible (il apparaît au prochain passage du robot).</p>`}
    <p class="small">Budget IA du mois : ${st.ai?.spent_eur ?? 0} € dépensés sur ${st.ai?.budget_eur ?? "?"} €.</p></div>
  <div class="card"><h2>Sources de données</h2><table><tbody>${(st.sources || []).map((s) => `<tr><td>${icon(s.status)} ${esc(s.source)}</td><td class="small">${esc(s.status)}<br><span class="muted">${esc((s.message || "").slice(0, 160))}</span></td><td class="small muted">${s.at ? fmtDate(s.at) : ""}</td></tr>`).join("")}</tbody></table></div>
  ${(st.errors || []).length ? `<div class="card"><h2>Matchs en erreur (${st.errors.length})</h2><ul class="small">${st.errors.slice(0, 20).map((e) => `<li>Match ${esc(e.match_id)} : ${esc(e.error)}</li>`).join("")}</ul></div>` : ""}
  <p class="center"><button class="btn ghost" id="refreshBots" type="button">↻ Actualiser</button></p>`;
  main.innerHTML = html;
  $("#refreshBots").addEventListener("click", () => { cache.clear(); viewRobots(); updateBotDot(); });
}

/* ---------- Dialogue & accueil ---------- */
const dlg = $("#dlg");
function openDialog(html) {
  dlg.innerHTML = html;
  dlg.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => dlg.close()));
  if (!dlg.open) dlg.showModal();
}
function onboarding(force = false) {
  if (!force && store.get("onboarded", false)) return;
  const slides = [
    ["Bienvenue sur Flair IA", "Des pronostics football calculés par un modèle statistique et, en option, par plusieurs IA. Gratuit, sans pub, sans argent réel."],
    ["Des probabilités, pas des promesses", `Chaque match affiche 1 / N / 2 en pourcentage, un niveau de confiance et un risque de surprise. ${lossPhrase(0.85)}`],
    ["Transparent, même quand on se trompe", "Chaque pronostic est figé avant le match. La page Performance montre tous les résultats, échecs compris."],
  ];
  let i = 0;
  const draw = () => {
    const last = i === slides.length - 1;
    openDialog(`<div class="dlg"><h2 id="dlgTitle">${esc(slides[i][0])}</h2><p>${slides[i][1]}</p>
      <div class="dots">${slides.map((_, k) => `<i class="${k === i ? "on" : ""}"></i>`).join("")}</div>
      ${last ? `<label class="check"><input type="checkbox" id="age"> J'ai 18 ans ou plus et je comprends que Flair IA donne des informations, sans aucun résultat garanti.</label>` : ""}
      <div class="row spread">${i ? '<button class="btn ghost" id="prev" type="button">Retour</button>' : "<span></span>"}
      <button class="btn" id="next" type="button" ${last ? "disabled" : ""}>${last ? "Commencer" : "Suivant"}</button></div>
      ${last ? '<p class="small muted">Besoin d\'aide avec le jeu ? Joueurs Info Service : 09 74 75 13 13</p>' : ""}</div>`);
    $("#prev")?.addEventListener("click", () => { i--; draw(); });
    $("#age")?.addEventListener("change", (e) => { $("#next").disabled = !e.target.checked; });
    $("#next").addEventListener("click", () => { if (last) { store.set("onboarded", true); store.set("age18", new Date().toISOString()); dlg.close(); } else { i++; draw(); } });
  };
  dlg.addEventListener("cancel", (e) => { if (!store.get("onboarded", false)) e.preventDefault(); });
  draw();
}

/* ---------- Routeur ---------- */
async function route() {
  const hash = location.hash.replace(/^#/, "") || "/";
  const [path, qs] = hash.split("?");
  const params = new URLSearchParams(qs || "");
  const parts = path.split("/").filter(Boolean);
  const tab = parts[0] === "perf" ? "perf" : parts[0] === "jeu" ? "jeu" : parts[0] === "infos" ? "infos" : "matchs";
  document.querySelectorAll(".tabs a").forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  main.innerHTML = '<p class="loading">Chargement…</p>';
  try {
    if (parts[0] === "match" && parts[1]) await viewMatch(parts[1]);
    else if (tab === "perf") await viewPerf();
    else if (tab === "infos") await viewInfos();
    else if (parts[0] === "robots") await viewRobots();
    else if (tab === "jeu") await (window.FlairGame ? window.FlairGame.render(parts.slice(1), params) : Promise.resolve());
    else await viewMatches(params);
  } catch (e) {
    main.innerHTML = `<div class="empty"><p>Impossible de charger les données.</p><p class="small">${esc(e.message)}</p>
      <p class="small">Si tu es hors ligne, les dernières données consultées restent disponibles. Sinon, une source peut être momentanément indisponible.</p>
      <button class="btn" id="retry" type="button">Réessayer</button></div>`;
    $("#retry")?.addEventListener("click", () => location.reload());
  }
  window.scrollTo(0, 0);
  main.focus({ preventScroll: true });
}
updateBotDot(); setInterval(updateBotDot, 10 * 60 * 1000);
window.Flair = { api, esc, pct, store, bar, confBadge, riskBadge, teamsLine, fmtDate, fmtDay, fmtTime, openDialog, shareDialog, qrSvg, lossPhrase, NA, route, main, dlg, LAB };
/* ---------- Verrou de la période de test (accès privé) ---------- */
async function sha256(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
async function unlocked() {
  if (!CFG.accessCodeHash) return true;
  if (store.get("access", "") === CFG.accessCodeHash) return true;
  return new Promise((resolve) => {
    main.innerHTML = `<div class="card" style="max-width:420px;margin:40px auto"><h1>Accès privé</h1>
      <p class="muted">Flair IA est en période de test. Entre ton code d'accès.</p>
      <form id="lock" class="row"><input type="text" id="code" autocomplete="off" autocapitalize="characters" aria-label="Code d'accès" style="flex:1">
      <button class="btn" type="submit">Entrer</button></form><p id="lockMsg" class="small warn" role="alert"></p></div>`;
    $("#lock").addEventListener("submit", async (e) => {
      e.preventDefault();
      const h = await sha256("flair:" + $("#code").value.trim().toUpperCase());
      if (h === CFG.accessCodeHash) { store.set("access", h); resolve(true); } else { $("#lockMsg").textContent = "Code incorrect."; }
    });
  });
}
window.addEventListener("hashchange", async () => { if (await unlocked()) route(); });
window.addEventListener("load", async () => { if (await unlocked()) { route(); onboarding(); } });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
