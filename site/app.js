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

/* ---------- Thème : automatique (téléphone), clair ou sombre ---------- */
const themeBtn = $("#themeBtn");
function applyTheme() {
  const t = store.get("theme", "auto");
  if (t === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.dataset.theme = t;
  if (themeBtn) { themeBtn.textContent = t === "dark" ? "🌙" : t === "light" ? "☀️" : "🌓"; themeBtn.title = `Thème : ${t === "auto" ? "automatique" : t === "dark" ? "sombre" : "clair"}`; }
}
themeBtn?.addEventListener("click", () => { const order = ["auto", "dark", "light"]; store.set("theme", order[(order.indexOf(store.get("theme", "auto")) + 1) % 3]); applyTheme(); });
applyTheme();

/* ---------- Liens officiels (applis de résultats, opérateurs agréés ANJ) ---------- */
const OFFICIAL_APPS = [["FlashScore", "https://www.flashscore.fr/"], ["SofaScore", "https://www.sofascore.com/fr/"], ["FotMob", "https://www.fotmob.com/fr"]];
// Opérateurs agréés par l'ANJ pour les paris sportifs (liste officielle : anj.fr/offre-de-jeu-et-marche/operateurs-agrees)
const ANJ_BOOKS = [["Betclic", "https://www.betclic.fr/"], ["Winamax", "https://www.winamax.fr/paris-sportifs"], ["Unibet", "https://www.unibet.fr/sport"],
  ["PMU", "https://paris-sportifs.pmu.fr/"], ["bet365", "https://www.bet365.fr/"], ["NetBet", "https://www.netbet.fr/"], ["Bwin", "https://sports.bwin.fr/"], ["Betsson", "https://www.betsson.fr/"]];
const RESPONSABLE = `<div class="responsable"><b>Jouer comporte des risques : endettement, isolement, dépendance.</b> Pour être aidé, appelle le <a href="tel:0974751313">09 74 75 13 13</a> (appel non surtaxé). Réservé aux 18 ans et plus. Ne mise jamais plus que ce que tu peux perdre. Flair IA ne touche aucune commission : ces liens ne sont pas des publicités.</div>`;
function linksBlock() {
  return `<h3>Suivre le match <a class="small" href="#/liens">· tous les liens</a></h3><div class="links">${OFFICIAL_APPS.map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener nofollow">${n} ↗</a>`).join("")}</div>
    <details class="sec"><summary>Opérateurs agréés ANJ (18+)</summary><div class="in"><div class="links">${ANJ_BOOKS.map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener nofollow noreferrer">${n} ↗</a>`).join("")}</div>
    <p class="small muted">Uniquement des opérateurs agréés par l'Autorité nationale des jeux. <a href="https://anj.fr/offre-de-jeu-et-marche/operateurs-agrees" target="_blank" rel="noopener">Liste officielle ANJ</a>.</p>${RESPONSABLE}</div></details>`;
}

/* ---------- Compte rendu (veille 18 h / après compos) ---------- */
const MEDIA_FLAG = [[/lequipe|rmcsport|footmercato|sofoot|livefoot/, "🇫🇷"], [/bbc|skysports|guardian|football365|fourfourtwo/, "🇬🇧"],
  [/dailyrecord/, "🏴󠁧󠁢󠁳󠁣󠁴󠁿"], [/marca|as\.com|mundodeportivo/, "🇪🇸"], [/gazzetta\.gr/, "🇬🇷"], [/gazzetta|corrieredellosport|tuttosport|football-italia|tuttomercatoweb/, "🇮🇹"],
  [/kicker|transfermarkt\.de/, "🇩🇪"], [/record\.pt|abola|maisfutebol/, "🇵🇹"], [/ad\.nl|vi\.nl/, "🇳🇱"], [/hln\.be|walfoot/, "🇧🇪"],
  [/sabah/, "🇹🇷"], [/globo/, "🇧🇷"], [/ole\.com\.ar/, "🇦🇷"], [/cbssports|nytimes/, "🇺🇸"], [/espn\.com\.au/, "🇦🇺"],
  [/africatopsports/, "🌍"], [/kingfut/, "🇪🇬"], [/espn|90min/, "🌐"]];
const mediaFlag = (src) => (MEDIA_FLAG.find(([re]) => re.test(String(src || ""))) || [null, "📰"])[1];
function crBlock(cr, m, title, aiSummaries) {
  if (!cr) return "";
  const f = cr.forme || {}, ab = cr.absents || {}, h = cr.confrontations || {}, xg = cr.xg || {}, pr = cr.probabilites || {}, co = cr.cotes || {};
  const absList = (l) => (l && l.length ? l.map((a) => `${esc(a.joueur)} <span class="muted">(${esc(a.motif)})</span>`).join(", ") : '<span class="muted">aucun signalé</span>');
  const xgs = xg.saison || {}, xa = xg.attendus_modele;
  const best = co.meilleures || {};
  const sums = Object.entries(aiSummaries || cr.avis_ia || {}).filter(([, t]) => t);
  return `<div class="card cr"><h2>${esc(title)}</h2>
    ${cr.favori?.label ? `<p><b>${esc(cr.favori.label)}</b> : ${pct(cr.favori.prob)} · ${confBadge(cr.confiance)} ${cr.risque_surprise?.score != null ? riskBadge({ score: cr.risque_surprise.score, level: cr.risque_surprise.niveau }) : ""}</p>` : ""}
    <h3>Forme (5 derniers)</h3><div class="grid2"><div>${esc(m.home)}<br><span class="serie">${esc(f.home?.serie || "—")}</span> · ${f.home?.points_sur_15 ?? "?"}/15 pts</div><div>${esc(m.away)}<br><span class="serie">${esc(f.away?.serie || "—")}</span> · ${f.away?.points_sur_15 ?? "?"}/15 pts</div></div>
    ${cr.meteo ? `<h3>Météo au coup d'envoi</h3><p class="small">${cr.meteo.disponible ? `${wIcon(cr.meteo)} <b>${esc(cr.meteo.ciel)}</b>, ${Math.round(cr.meteo.temp_c)} °C · pluie ${cr.meteo.pluie_mm} mm · vent ${Math.round(cr.meteo.vent_kmh)} km/h<br>` : ""}<span class="${cr.meteo.niveau >= 2 ? "warn" : ""}">${esc(cr.meteo.effet)}</span></p>` : ""}
    <h3>Absents (blessés, suspendus) ${cr.compositions_officielles ? "· compos officielles connues ✅" : ""}</h3><p class="small">${esc(m.home)} : ${absList(ab.home)}<br>${esc(m.away)} : ${absList(ab.away)}</p>
    <h3>Confrontations</h3><p class="small">${h.n ? `${h.n} derniers : ${esc(m.home)} ${h.home_wins} V · ${h.draws} N · ${esc(m.away)} ${h.away_wins} V · ${h.goals_avg} buts/match` : NA}</p>
    <h3>xG</h3><p class="small">Buts attendus (modèle) : ${xa ? `${nf(xa.H, 2)} – ${nf(xa.A, 2)}` : NA}<br>Saison : ${esc(m.home)} ${nf(xgs.home?.pour)} pour / ${nf(xgs.home?.contre)} contre · ${esc(m.away)} ${nf(xgs.away?.pour)} pour / ${nf(xgs.away?.contre)} contre</p>
    <h3>Cotes</h3><p class="small">${best.H ? `Meilleures : 1 ${best.H.price} (${esc(best.H.book)}) · N ${best.D?.price ?? "—"} · 2 ${best.A?.price ?? "—"}` : "Pas de cote collectée pour ce match."}${co.marche_sans_marge ? `<br>Marché sans marge : 1 ${pct(co.marche_sans_marge.H)} · N ${pct(co.marche_sans_marge.D)} · 2 ${pct(co.marche_sans_marge.A)}` : ""}</p>
    <h3>Probabilités</h3>${bar(pr.final, m)}<p class="small">Plus de 2,5 buts : ${pct(pr.plus_de_2_5)} · Les deux marquent : ${pct(pr.les_deux_marquent)} · Score probable : ${esc(pr.score_probable || "—")}</p>
    <h3>Value bets</h3>${(cr.value_bets || []).length ? cr.value_bets.map((v) => `<div class="vb"><span>${esc(v.label)}<br><span class="small muted">proba ${pct(v.prob)} · cote juste ${v.fair_price}</span></span><span>cote <b>${v.best_price}</b><br><span class="small muted">${esc(v.bookmaker)} · +${v.edge_pct} %</span></span></div>`).join("") + '<p class="small muted">Un value bet est une cote d\'un opérateur agréé en France qui paraît trop généreuse selon nos calculs. Il perd souvent : ce n\'est pas un conseil de pari.</p>' : '<p class="small muted">Aucun : les cotes ne semblent pas trop généreuses (ou pas de cotes).</p>'}
    ${sums.length ? `<h3>L'avis des IA</h3>${sums.map(([k, t]) => `<p class="small"><b>${esc(k)}</b> : ${esc(t)}</p>`).join("")}` : ""}
  </div>`;
}
/* Jauge de risque 0-100 en trois zones, avec un repère */
function riskGauge(score) {
  const s = Math.max(0, Math.min(100, score || 0));
  return `<div class="gauge" role="img" aria-label="Risque de surprise ${s} sur 100">
    <div class="zones"><span class="z1"></span><span class="z2"></span><span class="z3"></span></div>
    <i class="mark" style="left:${s}%"><b>${s}</b></i>
    <div class="gl"><span>Normal</span><span>À surveiller</span><span>Piégeux</span></div></div>`;
}
/* Barres horizontales simples (une seule couleur), valeur écrite au bout */
function hbars(rows, max, unit = "") {
  const mx = max || Math.max(...rows.map((r) => r.v), 1);
  return `<div class="hbars">${rows.map((r) => `<div class="hb" title="${esc(r.label)} : ${r.v}${unit}"><span class="l">${esc(r.label)}</span>
    <span class="t"><i style="width:${Math.max(2, 100 * r.v / mx)}%"></i></span><span class="v">${r.v}${unit}</span></div>`).join("")}</div>`;
}
/* Duel domicile / extérieur, façon SofaScore : la plus grande valeur ressort */
function duelBar(label, a, b, opts = {}) {
  if (a == null && b == null) return "";
  const x = Number(a) || 0, y = Number(b) || 0, tot = x + y || 1;
  const better = opts.lowerIsBetter ? (x < y ? "H" : x > y ? "A" : "") : (x > y ? "H" : x < y ? "A" : "");
  const f = (v) => (v == null ? "—" : (Number.isInteger(+v) ? v : nf(v, opts.dec ?? 1)) + (opts.unit || ""));
  return `<div class="duel"><div class="dl"><b class="${better === "H" ? "win" : ""}">${f(a)}</b><span>${esc(label)}</span><b class="${better === "A" ? "win" : ""}">${f(b)}</b></div>
    <div class="dbar"><span class="h${better === "A" ? " lo" : ""}" style="width:${100 * x / tot}%"></span><span class="a${better === "H" ? " lo" : ""}" style="width:${100 * y / tot}%"></span></div></div>`;
}
function wIcon(w) {
  const c = (w.ciel || w.label || "").toLowerCase();
  return c.includes("orage") ? "⛈️" : c.includes("neige") || c.includes("grésil") ? "❄️" : c.includes("pluie") || c.includes("averse") || c.includes("bruine") ? "🌧️"
    : c.includes("brouillard") ? "🌫️" : c.includes("couvert") || c.includes("nuageux") ? "☁️" : "☀️";
}
function bar(p, m) {
  if (!p) return '<div class="note">Pas assez de données pour calculer ce match.</div>';
  if (m) {
    const seg = (k) => `<div class="${k}" style="flex:${Math.max(p[k], 0.04)}"></div>`;
    const lg = (k, name) => `<span><i class="sw ${k}"></i>${esc(name)} <b>${Math.round(p[k] * 100)} %</b></span>`;
    return `<div class="bar" role="img" aria-label="${esc(m.home)} ${pct(p.H)}, nul ${pct(p.D)}, ${esc(m.away)} ${pct(p.A)}">${seg("H")}${seg("D")}${seg("A")}</div>
      <div class="barlegend named">${lg("H", m.home)}${lg("D", "Nul")}${lg("A", m.away)}</div>`;
  }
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
function uniqAbs(l) {
  const seen = new Set();
  return l.filter((a) => { const k = a.team_side + "|" + (a.player_name || "").toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}
function formRow(name, list) {
  const l = (list || []).slice(0, 5).reverse();
  return `<div class="frow"><span class="fn">${esc(name)}</span><span class="fb">${l.map((x) => `<span class="fr"><i class="${x.result}">${x.result}</i><small>${x.gf}-${x.ga}</small></span>`).join("") || '<span class="muted small">—</span>'}</span></div>`;
}
function formDots(list) {
  return `<span class="form" aria-label="Forme">${(list || []).slice(0, 5).map((m) => `<i class="${m.result}" title="${esc(m.opponent)} ${m.gf}-${m.ga}">${m.result}</i>`).join("")}</span>`;
}
function teamsLine(m, score) {
  const mid = score ?? (m.utc_date ? fmtTime(m.utc_date) : "–");
  return `<div class="teams big"><div class="t col">${crest(m.home_crest)}<span>${esc(m.home)}</span></div>
    <div class="score">${esc(mid)}</div><div class="t col">${crest(m.away_crest)}<span>${esc(m.away)}</span></div></div>`;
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
  const p = m.probs; if (!p) return '<span class="pill muted soon">Cotes bientôt</span>';
  const fav = Object.keys(p).reduce((a, b) => (p[a] > p[b] ? a : b));
  return `<span class="pill p-${fav}" title="Issue la plus probable">${LAB[fav]} · ${Math.round(p[fav] * 100)}%</span>`;
}
function miniBar(p) {
  if (!p) return "";
  return `<div class="mini" aria-hidden="true"><i class="H" style="flex:${p.H}"></i><i class="D" style="flex:${p.D}"></i><i class="A" style="flex:${p.A}"></i></div>`;
}
function icons(m) {
  let s = "";
  if ((m.value_bets || []).length) s += '<span title="Value bet repéré (estimation)">💎</span>';
  if (m.ai_used) s += `<span title="Analysé par ${esc((m.ai_names || []).join(", ") || "les IA")}">🤖</span>`;
  if (m.risk && m.risk.score > 60) s += '<span title="Match piégeux">⚠️</span>';
  else if (m.risk && m.risk.score >= 30) s += '<span title="À surveiller">👀</span>';
  if ((store.get("votes", {}))[m.id]) s += '<span title="Tu as donné ton avis">🗳️</span>';
  return s;
}
const FLAGS = { PL: "🏴󠁧󠁢󠁥󠁮󠁧󠁿", PD: "🇪🇸", SA: "🇮🇹", BL1: "🇩🇪", FL1: "🇫🇷", CL: "🇪🇺", EL: "🇪🇺", ECL: "🇪🇺", PPL: "🇵🇹", DED: "🇳🇱" };
function probChips(m) {
  const p = m.probs; if (!p) return '<span class="pill muted">—</span>';
  const fav = Object.keys(p).reduce((a, b) => (p[a] > p[b] ? a : b));
  return `<span class="chips3" aria-label="1 ${Math.round(p.H * 100)} %, nul ${Math.round(p.D * 100)} %, 2 ${Math.round(p.A * 100)} %">${["H", "D", "A"].map((k) =>
    `<span class="c3${k === fav ? " fav p-" + k : ""}"><small>${LAB[k]}</small>${Math.round(p[k] * 100)}</span>`).join("")}</span>`;
}
/* ---------- Cotes cliquables (façon appli de paris) : 1 / N / 2 ajoutés au ticket d'un geste ---------- */
const inTicket = (id, key) => myTicket.get().some((x) => x.match_id === Number(id) && x.selection === key);
/* Cotes réelles (opérateurs agréés en France) ou cotes justes Flair, au choix */
const oddsMode = () => store.get("oddsMode", "reel");
const freshOdds = new Map();   // id du match -> { real, table, at } relus à la demande (/api/cotes)
function priceOf(m, key, markets) {
  const mk = (markets || m.markets || {})[key]; const fair = mk && mk.p ? Math.max(1.01, 1 / mk.p) : null;
  const real = (freshOdds.get(Number(m.id))?.real || m.real_odds || {})[key];
  if (oddsMode() === "reel" && real && real.price) return { price: real.price, book: real.book, real: true, fair, value: fair && real.price > fair * 1.05 };
  return { price: fair, real: false, fair, book: null, value: false };
}
function oddsToggle(cls = "") {
  return `<div class="otog ${cls}" role="group" aria-label="Type de cotes"><span>Cotes</span>${[["reel", "Réelles"], ["flair", "Flair"]].map(([k, l]) =>
    `<button type="button" data-omode="${k}" class="${oddsMode() === k ? "on" : ""}" aria-pressed="${oddsMode() === k}">${l}</button>`).join("")}</div>`;
}
document.addEventListener("click", (e) => { const b = e.target.closest("[data-omode]"); if (!b) return; store.set("oddsMode", b.dataset.omode); const y = scrollY; route().then(() => scrollTo(0, y)); });
function oddBtn(m, key, markets) {
  const mk = (markets || m.markets || {})[key]; if (!mk || !mk.p) return `<span class="odd off">${key === "1" || key === "N" || key === "2" ? key : ""}<b>—</b></span>`;
  const on = inTicket(m.id, key), pr = priceOf(m, key, markets);
  return `<button type="button" class="odd${on ? " on" : ""}${mk.p >= 0.8 ? " hot" : ""}${pr.real ? " real" : ""}${pr.value ? " val" : ""}" data-odd="${m.id}|${key}" aria-pressed="${on}" aria-label="${esc(mk.label)}, cote ${nf(pr.price, 2)}${pr.book ? " chez " + esc(pr.book) : ""}, Flair ${Math.round(mk.p * 100)} %">
    <small>${esc(key)}</small><b>${nf(pr.price, 2)}</b><i>${pr.value ? "💎" : ""}${Math.round(mk.p * 100)}%</i></button>`;
}
function nMarkets(m) { return Object.keys(m.markets || {}).length; }
function row(m, now, seen) {
  const started = new Date(m.utc_date).getTime() < now;
  const isNew = m.version && seen[m.id] && seen[m.id] !== m.version;
  const L = window.FlairLive?.get(m.id);
  const liveOn = L && (L.state === "live" || (L.state === "fini" && m.status !== "terminé"));
  const done = m.status === "terminé";
  const when = liveOn ? window.FlairLive.badge(L) : done ? `<span class="live end">Terminé</span>` : started ? `<span class="live">En cours</span>` : `<span>${fmtTime(m.utc_date)}</span>`;
  let right;
  if (liveOn) right = `<span class="evt-score live${L.state === "fini" ? " end" : ""}"><b>${L.home ?? 0}</b><b>${L.away ?? 0}</b></span>`;
  else if (done) {
    let res = "";
    if (m.official_palier && m.probs) res = m.pick === (m.fthg > m.ftag ? "H" : m.fthg === m.ftag ? "D" : "A") ? '<span class="pill ok">✓ Flair</span>' : '<span class="pill ko">✗ Flair</span>';
    right = `<span class="evt-score"><b>${m.fthg}</b><b>${m.ftag}</b></span>${res}`;
  } else if (started || !m.markets || !m.markets["1"]) right = probChips(m);
  else right = `<span class="odds3">${["1", "N", "2"].map((k) => oddBtn(m, k)).join("")}</span>`;
  const more = !liveOn && !done && !started && nMarkets(m) > 3 ? `<a class="evt-more" href="#/match/${m.id}" aria-label="Tous les paris">+${nMarkets(m) - 3}</a>` : "";
  return `<div class="evt${isNew ? " new" : ""}${done ? " done" : ""}${liveOn && L.state === "live" ? " islive" : ""}" data-mid="${m.id}">
    <a class="evt-info" href="#/match/${m.id}" aria-label="${esc(m.home)} contre ${esc(m.away)}">
      <span class="evt-meta">${when}<span class="ic">${isNew ? '<span class="dot" title="Mis à jour"></span>' : ""}${icons(m)}</span></span>
      <span class="evt-t">${crest(m.home_crest)}<span>${esc(m.home)}</span></span><span class="evt-t">${crest(m.away_crest)}<span>${esc(m.away)}</span></span></a>
    <span class="evt-r">${right}${more}</span></div>`;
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
  const flt = store.get("filter", "all");
  const favIds = store.get("favs", []);
  const pass = (m) => flt === "all" ? true : flt === "fav" ? (favIds.includes(m.id) || favTeams.includes(m.home) || favTeams.includes(m.away))
    : flt === "value" ? (m.value_bets || []).length > 0 : flt === "cr" ? (m.report_paliers || []).length > 0 : m.competition === flt;
  let list = all.filter((m) => dayKey(m.utc_date) === sel && pass(m));
  if (q) list = all.filter((m) => (m.home + " " + m.away).toLowerCase().includes(q));
  const followed = all.filter((m) => m.status !== "terminé" && (favTeams.includes(m.home) || favTeams.includes(m.away))).slice(0, 4);
  // Match à la une : le plus net parmi les prochains (repère rapide pour le grand public)
  const next = all.filter((m) => m.status !== "terminé" && new Date(m.utc_date).getTime() > now && m.probs);
  const star = next.sort((a, b) => Math.max(...Object.values(b.probs)) - Math.max(...Object.values(a.probs)))[0];
  const changed = all.filter((m) => m.version && seen[m.id] && seen[m.id] !== m.version);
  const comps = [...new Set(list.map((m) => m.competition))];
  // En-tête façon appli de paris : compétitions en carrousel, bannières, jours, recherche
  const compList = [...new Set(all.map((m) => m.competition))].sort();
  const cidOf = (c) => (all.find((m) => m.competition === c) || {}).competition_id;
  const nUp = (c) => all.filter((m) => m.competition === c && m.status !== "terminé" && new Date(m.utc_date).getTime() > now).length;
  let html = `<div class="comps" role="toolbar" aria-label="Compétitions">
      <button type="button" class="comp${flt === "all" ? " on" : ""}" data-flt="all"><span class="ci">⚽</span><span>Tout</span></button>
      <button type="button" class="comp${flt === "fav" ? " on" : ""}" data-flt="fav"><span class="ci">★</span><span>Favoris</span></button>
      ${compList.map((c) => `<button type="button" class="comp${flt === c ? " on" : ""}" data-flt="${esc(c)}"><span class="ci">${FLAGS[cidOf(c)] || "⚽"}</span><span>${esc(c)}</span>${nUp(c) ? `<em>${nUp(c)}</em>` : ""}</button>`).join("")}
      <button type="button" class="comp${flt === "value" ? " on" : ""}" data-flt="value"><span class="ci">💎</span><span>Value bets</span></button>
      <button type="button" class="comp${flt === "cr" ? " on" : ""}" data-flt="cr"><span class="ci">🤖</span><span>Analysés IA</span></button></div>`;
  { const a = ageMin(data.generated_at); if (a > 120) html += `<a class="note warn" href="#/robots">⏱ Données mises à jour il y a ${ageTxt(a)}. Voir l'état des robots.</a>`; }
  const promos = [];
  try { const sj = await api("selection.json"); const d0 = (sj.days || []).find((d) => d.picks.length);
    if (d0) promos.push(`<a class="promo p1" href="#/tickets" onclick="localStorage.setItem('flair.tkSeg','\"jour\"')"><span class="lab">🎯 Sélection du jour</span>
      <span class="hl">${d0.picks.length} pari(s) à 80 % et plus</span><span class="small">${esc(dayLabel(d0.day))} · validés par les IA</span><span class="cta">Voir ›</span></a>`); } catch { /* pas encore publiée */ }
  try { const dx = await api("dix_tickets.json"); const d1 = (dx.days || []).find((d) => (d.tickets || []).length);
    if (d1) promos.push(`<a class="promo p2" href="#/tickets" onclick="localStorage.setItem('flair.tkSeg','\"dix\"')"><span class="lab">🔟 10 tickets du jour</span>
      <span class="hl">Du plus sûr au plus osé</span><span class="small">${esc(dayLabel(d1.day))} · 10 formules prêtes</span><span class="cta">Jouer ›</span></a>`); } catch { /* pas encore publiés */ }
  if (star) promos.push(`<a class="promo p3" href="#/match/${star.id}"><span class="lab">⭐ À la une</span>
      <span class="hteams">${crest(star.home_crest)}<b>${esc(star.home)}</b><span class="vs">–</span><b>${esc(star.away)}</b>${crest(star.away_crest)}</span>
      <span class="small">${esc(headline(star))}</span><span class="cta">${fmtDate(star.utc_date)} ›</span></a>`);
  promos.push(`<a class="promo p4" href="#/jeu"><span class="lab">🏆 Jeu entre amis</span><span class="hl">Combinés virtuels</span><span class="small">3 000 crédits, zéro argent réel</span><span class="cta">Parier ›</span></a>`);
  if (!q) html += `<div class="promos">${promos.join("")}</div>`;
  html += `<div class="days" role="tablist" aria-label="Jour">${keys.map((k) => `<button role="tab" class="day${k === sel ? " on" : ""}" aria-selected="${k === sel}" data-day="${k}">${esc(dayLabel(k))}</button>`).join("")}</div>
    <div class="row spread"><form class="search grow" role="search"><input type="search" id="q" placeholder="Rechercher une équipe…" value="${esc(q)}" aria-label="Rechercher une équipe"></form>${oddsToggle()}</div>`;
  if (changed.length) html += `<div class="note">🔔 ${changed.length} pronostic(s) mis à jour depuis ta visite (compo, blessure, avis des IA…). Repère le point vert.</div>`;
  if (!q && followed.length) html += `<h2 class="gh">★ Mes équipes</h2><div class="league">${followed.map((m) => row(m, now, seen)).join("")}</div>`;
  if (q && !list.length) html += `<div class="empty">Aucun match trouvé pour « ${esc(q)} ».</div>`;
  if (!list.length && !q) html += `<div class="empty">${flt === "all" ? "Pas de match ce jour-là." : "Aucun match ne correspond à ce filtre ce jour-là."}</div>`;
  const groups = q ? [["Résultats de recherche", list]] : comps.map((c) => [c, list.filter((m) => m.competition === c)]);
  for (const [c, ms] of groups) {
    const cid = (ms[0] || {}).competition_id;
    html += `<details class="league" open><summary><span><span class="flag" aria-hidden="true">${FLAGS[cid] || "⚽"}</span>${esc(c)}</span><span class="small muted">${ms.length} match${ms.length > 1 ? "s" : ""}${q ? "" : ` · <a class="lglink" href="#/ligue/${esc(cid)}" onclick="event.stopPropagation()">Classement ›</a>`}</span></summary>${ms.map((m) => row(m, now, seen)).join("")}</details>`;
  }
  html += `<p class="legend small muted">Cotes justes Flair (1 ÷ probabilité, sans marge) et % estimés · touche une cote pour l'ajouter à ton ticket<br>🤖 analysé par les IA · 💎 value bet · 👀 à surveiller · ⚠️ piégeux · ● mis à jour<br>Mis à jour ${fmtDate(data.generated_at)} · ${lossPhrase(0.85)}</p>`;
  main.innerHTML = html;
  main.querySelector(".day.on")?.scrollIntoView({ inline: "center", block: "nearest" });
  main.querySelector(".comp.on")?.scrollIntoView({ inline: "center", block: "nearest" });
  main.querySelectorAll("[data-flt]").forEach((b) => b.addEventListener("click", () => { store.set("filter", b.dataset.flt); viewMatches(new URLSearchParams()); }));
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
  const fmH = od.historique?.forme?.home, fmA = od.historique?.forme?.away;
  let resume = `<div class="card pcard"><h2>Qui va gagner ?</h2>
    <div class="big3">${["H", "D", "A"].map((k) => `<div class="b-${k}${k === fav ? " fav" : ""}"><span class="lab">${k === "H" ? esc(m.home) : k === "D" ? "Nul" : esc(m.away)}</span><b>${p ? Math.round(p[k] * 100) + " %" : "—"}</b></div>`).join("")}</div>
    ${p ? `<div class="bar thin" role="img" aria-label="${esc(m.home)} ${pct(p.H)}, nul ${pct(p.D)}, ${esc(m.away)} ${pct(p.A)}">${["H", "D", "A"].map((k) => `<div class="${k}" style="flex:${Math.max(p[k], 0.04)}"></div>`).join("")}</div>` : bar(null)}
    <div class="badges">${confBadge(d.confidence)}${riskBadge(d.surprise_risk)}${d.model.likely_score ? `<span class="badge">Score probable ${esc(d.model.likely_score)}</span>` : ""}</div>
    ${p ? `<p class="small muted">${lossPhrase(p[fav])} Une probabilité n'est pas une promesse.</p>` : ""}</div>
    ${(() => { const w = d.official_data?.contexte?.meteo?.value; const ab = Array.isArray(d.official_data?.absences?.value) ? uniqAbs(d.official_data.absences.value) : null;
      const n = (side) => Array.isArray(ab) ? ab.filter((a) => a.team_side === side && ["Blessure", "Suspension"].includes(a.kind)).length : null;
      return `<div class="card"><h2>En bref</h2><div class="facts">
        <div class="fact"><span class="ic">${!isNA(w) && w.label ? wIcon(w) : "🌡️"}</span><span><b>Météo</b><br>${!isNA(w) && w.label ? `${esc(w.label)}, ${Math.round(w.temp_c)} °C · vent ${Math.round(w.wind_kmh)} km/h` : "Disponible quelques jours avant"}</span></div>
        <div class="fact"><span class="ic">🚑</span><span><b>Blessés et suspendus</b><br>${n("home") != null ? `${esc(m.home)} ${n("home")} · ${esc(m.away)} ${n("away")}` : "Pas d'information"}</span></div>
        <div class="fact"><span class="ic">⚽</span><span><b>Buts attendus</b><br>${d.model.expected_goals ? `${esc(m.home)} ${nf(d.model.expected_goals.H, 1)} · ${esc(m.away)} ${nf(d.model.expected_goals.A, 1)}` : "—"}</span></div>
      </div></div>`; })()}
    ${fmH || fmA ? `<div class="card"><h2>Forme (5 derniers matchs)</h2>${formRow(m.home, fmH)}${formRow(m.away, fmA)}<p class="small muted">V = victoire, N = nul, D = défaite. Le plus récent est à droite.</p></div>` : ""}
    ${(() => { const mk = d.markets_all || {}; const order = ["1N", "N2", "12", "+0.5", "+1.5", "-3.5", "-2.5", "+2.5", "BTTS_O", "BTTS_N", "DOM_MARQUE", "EXT_MARQUE", "1", "N", "2"];
      const rows = order.filter((k) => mk[k]).map((k) => ({ label: mk[k].label, v: Math.round(mk[k].p * 100) })).sort((a, b) => b.v - a.v).slice(0, 6);
      return rows.length ? `<div class="card"><h2>Les paris les plus probables</h2>${hbars(rows, 100, " %")}<p class="small muted">Chances estimées. Plus c'est probable, plus la cote est basse.</p></div>` : ""; })()}
    <div class="card"><h2>Pourquoi ce pronostic ?</h2><ul class="why">${(d.why || []).map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>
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
  const abs = isNA(od.absences.value) ? od.absences.value : uniqAbs(od.absences.value);
  const absIcon = (k) => (k === "Suspension" ? "🟥" : k === "Incertain" ? "❓" : k === "Sélection" ? "🏳️" : "🚑");
  const absCol = (side, name) => { const l = isNA(abs) ? [] : abs.filter((a) => a.team_side === side);
    return `<div class="abscol"><h3>${esc(name)} <span class="muted small">(${l.length})</span></h3>${l.length ? `<ul class="abslist">${l.map((a) => `<li><span>${absIcon(a.kind)}</span><span>${esc(a.player_name)}<br><small class="muted">${esc(a.kind)}${a.detail ? " · " + esc(a.detail) : ""}</small></span></li>`).join("")}</ul>` : '<p class="small muted">Aucun absent signalé</p>'}</div>`; };
  const absHtml = isNA(abs) ? `<p>Blessés / suspendus : ${NA}. <span class="small muted">Sans information, l'incertitude est plus grande.</span></p>`
    : `<div class="abs2">${absCol("home", m.home)}${absCol("away", m.away)}</div><p class="small muted">🚑 blessé · 🟥 suspendu · ❓ incertain. Source : API-Football, liste du dernier match connu.</p>`;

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
  const stats = `${formRow(m.home, od.historique.forme.home)}${formRow(m.away, od.historique.forme.away)}
    ${isNA(ts) ? "" : `<div class="duels"><div class="dhead"><span class="h">${esc(m.home)}</span><span>Moyenne par match</span><span class="a">${esc(m.away)}</span></div>
      ${duelBar("Points", ts.home?.points_per_game, ts.away?.points_per_game, { dec: 2 })}${duelBar("Buts marqués", ts.home?.goals_for, ts.away?.goals_for, { dec: 2 })}
      ${duelBar("Buts encaissés", ts.home?.goals_against, ts.away?.goals_against, { dec: 2, lowerIsBetter: true })}${duelBar("xG pour", ts.home?.xg_for, ts.away?.xg_for, { dec: 2 })}
      ${duelBar("xG contre", ts.home?.xg_against, ts.away?.xg_against, { dec: 2, lowerIsBetter: true })}${duelBar("Tirs cadrés", ts.home?.sot_for, ts.away?.sot_for)}
      ${duelBar("Corners", ts.home?.corners_for, ts.away?.corners_for)}${duelBar("Matchs sans encaisser", ts.home?.clean_sheet, ts.away?.clean_sheet, { unit: " %", dec: 0 })}
      ${duelBar("Plus de 2,5 buts", ts.home?.over25, ts.away?.over25, { unit: " %", dec: 0 })}</div>`}
    ${isNA(ts) ? NA : `<div class="scroll expert-only"><table><thead><tr><th>Moyenne par match (saison)</th><th class="num">${esc(m.home)}</th><th class="num">${esc(m.away)}</th></tr></thead><tbody>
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
      ${it.headlines?.length ? `<h3>La presse lue (${new Set(it.headlines.map((h) => h.source)).size} média(s))</h3><ul class="small">${it.headlines.map((h) => `<li>${mediaFlag(h.source || h.link)} <a href="${esc(h.link)}" target="_blank" rel="noopener nofollow">${esc(h.title)}</a> <span class="muted">— ${esc(h.source)}</span></li>`).join("")}</ul>` : ""}`;

  // Risques (module F)
  const rk = d.surprise_risk;
  const risques = `${riskGauge(rk.score)}<p class="small muted">Ce score ne peut que baisser la confiance, jamais l'augmenter.</p>
    ${rk.items.length ? `<h3>Ce qui fait monter le risque</h3><div class="risky">${hbars([...rk.items].sort((a, b) => b.points - a.points).map((i) => ({ label: i.text, v: i.points })), 20, " pts")}</div>` : "<p>Rien d'anormal repéré.</p>"}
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
  const pals = d.history?.paliers || [];
  const veille = pals.find((x) => x.palier === "VEILLE"), crCompos = pals.find((x) => x.palier === "COMPOS");
  const sumOf = (x) => Object.fromEntries(Object.entries(x?.ai?.per_ai || {}).map(([k, v]) => [k, v.summary]).filter(([, t]) => t));
  let comptes = "";
  if (crCompos) comptes += crBlock(crCompos.compte_rendu, m, `Ajustement après les compositions · ${fmtDate(crCompos.published_at)}`, sumOf(crCompos));
  if (veille) comptes += crBlock(veille.compte_rendu, m, `Compte rendu de la veille · ${fmtDate(veille.published_at)}`, sumOf(veille));
  if (!comptes && d.compte_rendu) comptes = crBlock(d.compte_rendu, m, "Compte rendu (provisoire)", null) +
    '<p class="small muted center">Le compte rendu des IA est publié la veille à 18 h, puis ajusté le jour J après l\'annonce des compositions.</p>';
  const allMk = d.markets_all || {};
  const card0 = ((cache.get("matches.json") || {}).matches || []).find((x) => x.id === Number(id)) || {};
  const mm = { ...m, id: Number(id), real_odds: (d.odds || {}).real || card0.real_odds || {} };
  oddCtx.set(Number(id), { m: mm, markets: allMk, aiMk: d.ai_markets || {} });
  const fo = freshOdds.get(Number(id));
  const table = fo?.table || (d.odds || {}).fr_table || {};
  const oddsAt = fo?.at || (d.odds || {}).last_fetch;
  if (card0.apif_id && (!fo || Date.now() - fo.t > 120e3) && m.status !== "terminé" && new Date(m.utc_date) > new Date()) {
    fetch(`/api/cotes?fixture=${card0.apif_id}`).then((r) => r.json()).then((j) => {
      if (!j.ok) { freshOdds.set(Number(id), { ...(fo || {}), t: Date.now() }); return; }
      freshOdds.set(Number(id), j.books ? { real: j.real, table: j.table, at: j.at, intl: j.intl, intlAt: j.update, t: Date.now() }
        : { ...(fo || {}), intl: j.intl, intlAt: j.update, t: Date.now() });
      if (location.hash === `#/match/${id}` && !dlg.open) { const y = scrollY; viewMatch(id).then(() => scrollTo(0, y)); }
    }).catch(() => {});
  }
  const MK_GROUPS = [["Résultat du match", ["1", "N", "2"], 3], ["Double chance", ["1N", "12", "N2"], 3], ["Nombre total de buts", ["+0.5", "-1.5", "+1.5", "-2.5", "+2.5", "-3.5", "+3.5", "-4.5"], 2],
    ["Les deux équipes marquent", ["BTTS_O", "BTTS_N"], 2], ["Équipe qui marque", ["DOM_MARQUE", "EXT_MARQUE"], 2]];
  const open = m.status !== "terminé" && new Date(m.utc_date) > new Date();
  const mkLine = (k, p) => { const pr = priceOf(mm, k, allMk);
    if (pr.real) return `<i class="mkp${pr.value ? " val" : ""}">${pr.value ? "💎 " : ""}${esc(pr.book)} · Flair ${nf(pr.fair, 2)}</i>`;
    const r = (freshOdds.get(Number(id))?.real || mm.real_odds || {})[k]; if (!r) return oddsMode() === "reel" ? '<i class="mkp">cote Flair (pas de cote réelle)</i>' : "";
    const val = r.price > (1 / p) * 1.05; return `<i class="mkp${val ? " val" : ""}">${val ? "💎 " : ""}${esc(r.book)} ${nf(r.price, 2)}</i>`; };
  const books = Object.keys(table).sort();
  const cmpKeys = ["1", "N", "2", "+1.5", "+2.5", "-2.5", "-3.5", "BTTS_O", "BTTS_N"].filter((k) => books.some((b) => table[b][k]));
  const intl = fo?.intl || {}, ib = Object.keys(intl).sort();
  const intlKeys = ["1", "N", "2", "+2.5", "-2.5", "BTTS_O"].filter((k) => ib.some((b) => intl[b][k]));
  const international = ib.length ? `<details class="mkt"><summary>Marché international (${ib.length} opérateurs, information)</summary><div class="scroll"><table class="std cmp"><thead><tr><th class="tl">Opérateur</th>${intlKeys.map((k) => `<th>${esc(k.replace("BTTS_O", "2 marq."))}</th>`).join("")}</tr></thead><tbody>
      ${ib.map((b) => `<tr><td class="tl">${esc(b)}</td>${intlKeys.map((k) => `<td>${intl[b][k] ? nf(intl[b][k], 2) : "—"}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
      <p class="small muted" style="padding:0 12px 10px">Cotes d'opérateurs étrangers, relues en direct (mise à jour du fournisseur : ${fo?.intlAt ? fmtDate(fo.intlAt) : "—"}). Elles ne sont pas jouables depuis la France : elles servent seulement à voir dans quel sens le marché bouge.</p></details>` : "";
  const comparateur = (books.length ? `<details class="mkt" open><summary>Comparateur des opérateurs agréés (${books.length})</summary><div class="scroll"><table class="std cmp"><thead><tr><th class="tl">Opérateur</th>${cmpKeys.map((k) => `<th>${esc(k.replace("BTTS_O", "2 marq.").replace("BTTS_N", "pas 2"))}</th>`).join("")}</tr></thead><tbody>
      ${books.map((b) => `<tr><td class="tl"><b>${esc(b)}</b></td>${cmpKeys.map((k) => { const v = table[b][k]; const best = v && Math.max(...books.map((x) => table[x][k] || 0)) === v; return `<td class="${best ? "best" : ""}">${v ? nf(v, 2) : "—"}</td>`; }).join("")}</tr>`).join("")}
      <tr class="flairrow"><td class="tl">Flair (juste)</td>${cmpKeys.map((k) => `<td>${allMk[k] ? nf(1 / allMk[k].p, 2) : "—"}</td>`).join("")}</tr></tbody></table></div>
      <p class="small muted" style="padding:0 12px 10px">En vert : la meilleure cote. Mise à jour ${oddsAt ? fmtDate(oddsAt) : "—"}${fo?.at ? " (relue à l'ouverture du match)" : ""}. Vérifie toujours la cote chez l'opérateur avant de jouer.</p></details>` : "") + international;
  const parisHtml = (open ? oddsToggle("big") : "") + (!Object.keys(allMk).length ? '<div class="empty">Pas encore de probabilités pour ce match.</div>' : MK_GROUPS.map(([t, ks, cols]) => {
    const kk = ks.filter((k) => allMk[k]); if (!kk.length) return "";
    return `<details class="mkt" open><summary>${t}</summary><div class="mkt-grid c${cols}">${kk.map((k) => {
      const mk = allMk[k]; const ai = Object.entries(d.ai_markets || {}).filter(([, v]) => k in v).map(([n, v]) => `${n} ${Math.round(v[k] * 100)}%`).join(" · ");
      const lab = mk.label.replace(m.home, "Dom.").replace(m.away, "Ext.");
      return open ? `<button type="button" class="odd wide${inTicket(id, k) ? " on" : ""}${mk.p >= 0.8 ? " hot" : ""}" data-odd="${Number(id)}|${k}" aria-pressed="${inTicket(id, k)}" title="${esc(mk.label)}${ai ? " — IA : " + esc(ai) : ""}">
        <small>${esc(k.length <= 2 ? k + " · " + lab : lab)}</small><b>${nf(priceOf(mm, k, allMk).price, 2)}</b><i>Flair ${Math.round(mk.p * 100)}%${ai ? " · 🤖" : ""}</i>${mkLine(k, mk.p)}</button>`
        : `<span class="odd wide off"><small>${esc(lab)}</small><b>${Math.round(mk.p * 100)}%</b></span>`; }).join("")}</div></details>`; }).join("")
    ) + comparateur + `<p class="small muted">Cotes réelles = meilleure cote chez un opérateur agréé en France. Cote Flair (juste) = 1 ÷ probabilité estimée par Flair, sans marge. 💎 quand la cote réelle dépasse nettement la cote Flair. Touche une cote pour l'ajouter à ton ticket ; un seul pari par match dans un combiné. 🤖 = avis des IA disponible (survole ou ouvre l'onglet Avis).</p>`;
  const tabs = [["paris", "Paris"], ["resume", "Aperçu"], ["cr", "Analyse"], ["avis", "Avis"], ["stats", "Stats"], ["presse", "Presse"], ["infos", "Infos"]];
  const panels = {
    paris: parisHtml,
    resume: resume + (!isNA(after) ? `<div class="note">Score final <b>${esc(after.score)}</b> (mi-temps ${esc(after.mi_temps)})</div>` : "") + `<h2>Le duel des avis</h2>` + duel + vote + sec("Risques et avocat du diable", risques, rk.score >= 30),
    cr: comptes + linksBlock(),
    avis: `<h2>Les IA</h2>` + ias + `<h2>Les humains</h2>` + humains,
    stats: sec("Statistiques", stats, true) + sec("Compos et absences", compos + absHtml) + sec("Contexte", contexte) + sec("Marché (information)", marche),
    presse: window.FlairLigues ? window.FlairLigues.pressPanel(m, m.competition_id, it?.headlines || []) : "",
    infos: sec("Journal des versions", journalHtml, true) + sec("Sources et données", sources) + linksBlock(),
  };
  const cur = store.get("matchTab", "paris");
  main.innerHTML = `<p><a href="#/" class="small">← Matchs</a></p>
    <div class="mhead"><div class="meta"><a href="#/ligue/${esc(m.competition_id)}">${esc(m.competition)} ›</a><span>${fmtDate(m.utc_date)}</span></div>
    ${teamsLine(m, m.score)}<div id="liveBox" data-id="${Number(id)}">${window.FlairLive ? window.FlairLive.box({ id }) : ""}</div><p class="hl center">${esc(headline({ ...m, probs: p }))}</p>
    ${m.status === "terminé" && !d.history?.official ? '<div class="note warn">Aucun pronostic n\'avait été figé avant ce match : chiffres recalculés après coup, non comptés dans la Performance.</div>' : ""}
    ${open && Object.keys(allMk).length ? `<div class="odds3 big">${["1", "N", "2"].map((k) => oddBtn(mm, k, allMk)).join("")}</div>` : ""}
    <div class="iconrow"><button class="ib" id="favBtn" type="button" aria-pressed="${isFav}"><span>${isFav ? "★" : "☆"}</span>${isFav ? "Suivi" : "Suivre"}</button>
      <button class="ib" id="teamBtn" type="button"><span>♥</span>Mes équipes</button>
      <a class="ib" href="#/jeu/parier/${m.id}"><span>🎯</span>Pari virtuel</a>
      <button class="ib" id="pressBtn" type="button"><span>📰</span>Presse</button>
      <button class="ib" id="shareBtn" type="button"><span>↗</span>Partager</button></div></div>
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
  $("#pressBtn")?.addEventListener("click", () => main.querySelector('[data-tab="presse"]')?.click());
  $("#addTkBtn")?.addEventListener("click", () => main.querySelector('[data-tab="paris"]')?.click());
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
  let html = `<h1>Performance de Flair IA</h1><p class="muted">Tous les résultats, y compris les échecs. ${esc(perf.rule)}</p>
    <a class="hero sel" href="#/bilan"><span class="lab">📋 Bilan des paris proposés</span><span class="hl">Chaque pari proposé par l'app, vérifié le lendemain : par type de pari, par rubrique, jour par jour.</span><span class="small">Voir le bilan →</span></a>`;
  if (!perf.n_matches) html += `<div class="card"><p>${esc(perf.message)}</p></div>`;
  else {
    html += `<div class="card"><h2>En conditions réelles (${perf.n_matches} matchs)</h2>${metricsTable(perf.metrics)}
      <h3>Comparaison équitable avec le marché (${perf.fair_comparison.n} matchs)</h3>${metricsTable({ "Flair IA": perf.fair_comparison["Flair IA"], "Marché": perf.fair_comparison["Marché"] })}</div>
      <div class="card"><h2>Calibration</h2>${calibrationSvg(perf.calibration)}</div>
      ${(perf.ai_history || []).length ? `<div class="card"><h2>Historique de réussite de chaque IA</h2><table><thead><tr><th>Qui</th><th class="num">Matchs</th><th class="num">Favori trouvé</th><th>10 derniers</th></tr></thead><tbody>
        ${perf.ai_history.map((h) => `<tr><td>${h.is_ai ? "🤖 " : ""}${esc(h.name)}</td><td class="num">${h.n ?? 0}</td><td class="num">${h.accuracy != null ? nf(h.accuracy, 1) + " %" : "—"}</td>
          <td><span class="dots10">${(h.last || []).map((x) => `<i class="${x.ok ? "ok" : "ko"}" title="${esc(x.match)}"></i>`).join("")}</span></td></tr>`).join("")}</tbody></table>
        <p class="small muted">Vert = favori trouvé, rouge = raté (du plus récent au plus ancien). Calculé uniquement sur les versions figées avant le match.</p></div>` : ""}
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
    <p>Flair IA est <b>gratuit</b>, <b>sans publicité</b> et <b>sans argent réel</b>. Les seuls liens vers des sites de paris mènent à des opérateurs agréés par l'ANJ, sans aucune commission. Le jeu entre amis utilise uniquement des crédits virtuels.</p>
    <p>Application réservée aux <b>18 ans et plus</b>. Si le jeu devient un problème pour toi ou un proche : <b>Joueurs Info Service</b> <a href="tel:0974751313">09 74 75 13 13</a> (appel non surtaxé). Tu peux aussi demander une interdiction volontaire de jeux sur le site de l'ANJ.</p></div>
  <div class="card"><h2>Tes données</h2><p>Sans compte, rien ne quitte ton appareil : tes matchs suivis et réglages restent dans ton navigateur. Aucun cookie publicitaire, aucun suivi. Les liens partagés ne contiennent aucune donnée personnelle.</p>
    <button class="btn ghost" id="resetBtn" type="button">Effacer mes données sur cet appareil</button></div>
  <div class="card"><h2>Alertes</h2><p>Dans cette version, les changements (compositions, blessures, cotes) sont signalés par un badge « Mis à jour » à ta prochaine visite. Les notifications push ne sont pas encore disponibles.</p></div>
  <div class="card"><h2>Liens utiles</h2><p>Presse sportive de plusieurs pays, statistiques, résultats en direct et opérateurs agréés.</p><a class="btn ghost" href="#/liens">Ouvrir les liens</a> <a class="btn ghost" href="#/robots">État des robots</a></div>
  <div class="card"><h2>Revoir la présentation</h2><button class="btn ghost" id="onbBtn" type="button">Revoir les 3 écrans d'accueil</button></div>
  <p class="small muted center">Flair IA · version 2.0 (décembre 2026) · <a href="#/perf">Performance publique</a></p>`;
  $("#resetBtn").addEventListener("click", () => { if (confirm("Effacer tes réglages, matchs suivis et paris virtuels solo sur cet appareil ?")) { try { Object.keys(localStorage).filter((k) => k.startsWith("flair.")).forEach((k) => localStorage.removeItem(k)); } catch { } location.reload(); } });
  $("#onbBtn").addEventListener("click", () => onboarding(true));
}

/* ---------- Écran : aide à mes tickets ---------- */
/* ---------- Mon ticket : n'importe quel match, n'importe quel pari ---------- */
/* Plusieurs tickets : chacun a un nom et ses paris ; les cotes touchées vont dans le ticket actif. */
const tks = {
  all() { let a = store.get("tickets", null);
    if (!Array.isArray(a) || !a.length) { a = [{ id: 1, name: "Ticket 1", picks: store.get("myTicket", []) }]; store.set("tickets", a); store.set("tkActive", 1); }
    return a; },
  save(a) { store.set("tickets", a); },
  activeId() { const a = this.all(); const id = store.get("tkActive", a[0].id); return a.some((t) => t.id === id) ? id : a[0].id; },
  active() { return this.all().find((t) => t.id === this.activeId()); },
  select(id) { store.set("tkActive", id); updateTicketBadge(); },
  create(name, picks = []) { const a = this.all(); const id = Math.max(0, ...a.map((t) => t.id)) + 1;
    a.push({ id, name: name || `Ticket ${id}`, picks }); this.save(a); this.select(id); return id; },
  remove(id) { let a = this.all().filter((t) => t.id !== id); if (!a.length) a = [{ id: 1, name: "Ticket 1", picks: [] }]; this.save(a); this.select(a[0].id); },
  rename(id, name) { const a = this.all(); const t = a.find((x) => x.id === id); if (t) { t.name = name.slice(0, 30); this.save(a); } },
};
const myTicket = { get: () => tks.active()?.picks || [], set: (v) => { const a = tks.all(); const t = a.find((x) => x.id === tks.activeId()); t.picks = v; if (t.analysis) t.analysis = null; tks.save(a); updateTicketBadge(); } };
function updateTicketBadge() {
  const a = document.querySelector('.tabs a[data-tab="tickets"]'); if (!a) return;
  let b = a.querySelector(".tbadge"); const n = myTicket.get().length;
  if (!b) { b = document.createElement("span"); b.className = "tbadge"; a.appendChild(b); }
  b.textContent = n; b.hidden = !n;
  slipBar();
}
function aiLine(ai) {
  const e = Object.entries(ai || {});
  if (!e.length) return '<span class="small muted">IA : avis attendu (veille 18 h / après compos)</span>';
  return `<span class="small">${e.map(([k, v]) => `<span class="aitag ${v >= 0.75 ? "ok" : v >= 0.6 ? "mid" : "ko"}">${esc(k)} ${Math.round(v * 100)} %</span>`).join(" ")}</span>`;
}
function pickFrom(m, key, markets, aiMk) {
  const mk = (markets || m.markets || {})[key];
  const ai = Object.fromEntries(Object.entries(aiMk || m.ai_markets || {}).filter(([, v]) => key in v).map(([n, v]) => [n, v[key]]));
  return { match_id: Number(m.id), match: `${m.home} - ${m.away}`, competition: m.competition, utc_date: m.utc_date, selection: key,
    label: mk.label, prob: mk.p, fair_odds: Math.round(priceOf(m, key, markets).price * 100) / 100, book: priceOf(m, key, markets).book || null,
    flair_odds: Math.round(100 / mk.p) / 100, ai };
}
/** Touche une cote : ajoutée au ticket, ou retirée si elle y était (un seul pari par match dans le combiné). */
function toggleOdd(m, key, markets, aiMk) {
  if (inTicket(m.id, key)) { myTicket.set(myTicket.get().filter((x) => !(x.match_id === Number(m.id) && x.selection === key))); return false; }
  addToTicket(pickFrom(m, key, markets, aiMk)); return true;
}
const oddCtx = new Map();   // matchs affichés (liste ou fiche) pour retrouver leurs marchés
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-odd]"); if (!b) return;
  e.preventDefault(); e.stopPropagation();
  const [id, key] = b.dataset.odd.split("|");
  let ctx = oddCtx.get(Number(id));
  if (!ctx) { try { const d = await api("matches.json"); const m = (d.matches || []).find((x) => x.id === Number(id)); if (m) ctx = { m }; } catch { /* hors ligne */ } }
  if (!ctx) return;
  const added = toggleOdd(ctx.m, key, ctx.markets, ctx.aiMk);
  if (added) b.animate?.([{ transform: "scale(1.12)" }, { transform: "scale(1)" }], { duration: 180 });
  document.querySelectorAll(`[data-odd^="${id}|"]`).forEach((x) => { const on = inTicket(id, x.dataset.odd.split("|")[1]); x.classList.toggle("on", on); x.setAttribute("aria-pressed", String(on)); });
});
function slipBar() {
  let bar = document.getElementById("slipBar");
  const t = myTicket.get();
  const hide = !t.length || /^#\/tickets/.test(location.hash) && store.get("tkSeg") === "mon";
  if (!bar) { bar = document.createElement("a"); bar.id = "slipBar"; bar.className = "slipbar"; bar.href = "#/tickets";
    bar.addEventListener("click", () => store.set("tkSeg", "mon")); document.body.appendChild(bar); }
  bar.hidden = hide;
  if (hide) return;
  const stake = store.get("tkStake", 10), tm = ticketMode(t, tks.active()), bm = betMath(t, tm.mode, tm.k, stake);
  const o = t.reduce((x, p) => x * p.fair_odds, 1), pr = bm.chance;
  bar.innerHTML = `<span class="sb-n">${t.length}</span><span class="sb-t"><b>${esc(tks.active().name)}</b><small>${tm.mode === "multi" ? `Multi ${tm.k}/${t.length}` : tm.mode === "simple" ? (t.length > 1 ? `${t.length} simples` : "Simple") : "Combiné"} · chances ${Math.max(1, Math.round(pr * 100))} %</small></span>
    <span class="sb-o"><small>${tm.mode === "combi" ? "Cote" : "Paris"}</small><b>${tm.mode === "combi" ? nf(o, 2) : bm.nBets}</b></span><span class="sb-g"><small>${nf(bm.total, 0)} € →</small><b>${nf(bm.gainMax, 2)} €</b></span>`;
}
window.addEventListener("hashchange", () => setTimeout(slipBar, 0));
function addToTicket(pick) {
  const t = myTicket.get().filter((x) => x.match_id !== pick.match_id);  // un pari par match (combiné)
  t.push(pick); myTicket.set(t);
}
function marketDialog(m, markets, aiMk, id) {
  const order = ["1", "N", "2", "1N", "N2", "12", "+0.5", "+1.5", "+2.5", "+3.5", "-1.5", "-2.5", "-3.5", "-4.5", "BTTS_O", "BTTS_N", "DOM_MARQUE", "EXT_MARQUE"];
  const rows = order.filter((k) => markets[k]).map((k) => {
    const ai = Object.fromEntries(Object.entries(aiMk || {}).filter(([, v]) => k in v).map(([n, v]) => [n, v[k]]));
    const p = markets[k].p;
    return `<button type="button" class="mkrow" data-mk="${k}"><span><b>${esc(markets[k].label)}</b><br>${aiLine(ai)}</span>
      <span class="p ${p >= 0.8 ? "hi" : ""}">${Math.round(p * 100)} %<br><span class="small muted">cote juste ${nf(1 / p, 2)}</span></span></button>`;
  }).join("");
  openDialog(`<div class="dlg"><h2 id="dlgTitle">➕ Ajouter à mon ticket</h2><p class="small muted">${esc(m.home)} - ${esc(m.away)} · touche un pari pour l'ajouter (un seul pari par match).</p>
    <div class="mklist">${rows || "<p>Pas encore de probabilités pour ce match.</p>"}</div><div class="row"><button class="btn ghost" type="button" data-close>Fermer</button></div></div>`);
  dlg.querySelectorAll("[data-mk]").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.mk;
    const ai = Object.fromEntries(Object.entries(aiMk || {}).filter(([, v]) => k in v).map(([n, v]) => [n, v[k]]));
    addToTicket({ match_id: Number(id), match: `${m.home} - ${m.away}`, competition: m.competition, utc_date: m.utc_date, selection: k,
      label: markets[k].label, prob: markets[k].p, fair_odds: Math.round(100 / markets[k].p) / 100, ai });
    dlg.close(); toast(`Ajouté à ton ticket : ${markets[k].label}`);
  }));
}
function toast(msg) {
  let t = $("#toast"); if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = msg; t.classList.add("on"); clearTimeout(toast.tm); toast.tm = setTimeout(() => t.classList.remove("on"), 2500);
}
function pickRow(p, removable) {
  return `<div class="pick"><a href="#/match/${p.match_id}" class="pl"><b>${esc(p.label)}</b><br><span class="small muted">${esc(p.match)} · ${esc(p.competition || "")} · ${fmtDate(p.utc_date)}</span><br>${aiLine(p.ai)}</a>
    <span class="p">${Math.round(p.prob * 100)} %<br><span class="small muted">cote juste ${p.fair_odds}</span>
    ${removable ? `<button class="x" type="button" data-rm="${p.match_id}" aria-label="Retirer ${esc(p.match)}">✕</button>` : `<button class="plus" type="button" data-add='${esc(JSON.stringify(p))}' aria-label="Ajouter à mon ticket">＋</button>`}</span></div>`;
}
function bindPickButtons(root, redraw) {
  root.querySelectorAll("[data-add]").forEach((b) => b.addEventListener("click", () => { addToTicket(JSON.parse(b.dataset.add)); toast("Ajouté à ton ticket"); redraw && redraw(); }));
  root.querySelectorAll("[data-rm]").forEach((b) => b.addEventListener("click", () => { myTicket.set(myTicket.get().filter((x) => x.match_id !== Number(b.dataset.rm))); redraw && redraw(); }));
}
function comboBox(picks, stake) {
  let p = 1, o = 1; for (const x of picks) { p *= x.prob; o *= x.fair_odds; }
  return `<div class="combo">${picks.length} pari(s) · chances estimées <b>${Math.round(p * 100)} %</b> (environ ${Math.max(1, Math.round(p * 10))} fois sur 10) · cote juste totale <b>${nf(o, 2)}</b>
    ${stake ? `<br>Mise ${nf(stake, 2)} € → gain possible <b>${nf(stake * o, 2)} €</b> si tout passe, perte de ${nf(stake, 2)} € sinon.` : ""}</div>`;
}
async function viewTickets() {
  const seg = store.get("tkSeg", "dix");
  const segs = [["dix", "🔟 10 tickets"], ["jour", "🎯 Sélection"], ["mon", `🧾 Mes tickets${tks.all().length > 1 ? ` (${tks.all().length})` : ""}`], ["joues", `📒 Joués${store.get("played", []).length ? ` (${store.get("played", []).length})` : ""}`], ["niveaux", "📊 Niveaux"], ["bilan", "📋 Bilan"]];
  const head = `<h1>Tickets</h1><div class="seg" role="tablist">${segs.map(([k, l]) => `<button role="tab" type="button" data-seg="${k}" aria-selected="${k === seg}" class="${k === seg ? "on" : ""}">${l}</button>`).join("")}</div><div id="segBody"></div>`;
  main.innerHTML = head;
  main.querySelectorAll("[data-seg]").forEach((b) => b.addEventListener("click", () => { store.set("tkSeg", b.dataset.seg); viewTickets(); }));
  const body = $("#segBody");
  if (seg === "jour") return viewSelection(body);
  if (seg === "mon") return viewMyTicket(body);
  if (seg === "bilan") return viewBilan(body);
  if (seg === "joues") return viewPlayed(body);
  if (seg === "dix") return viewDix(body);
  return viewLevels(body);
}
/* ---------- 10 tickets du jour ---------- */
async function viewDix(body) {
  const [x, b, retro] = await Promise.all([api("dix_tickets.json", { fresh: true }).catch(() => null), api("bilan.json").catch(() => null), api("retro.json").catch(() => null)]);
  const past = Object.fromEntries(((retro && retro.formules) || []).map((f) => [f.nom, f]));
  if (!x) { body.innerHTML = '<div class="empty">Les 10 tickets apparaîtront au prochain passage du robot.</div>'; return; }
  const formStats = Object.fromEntries((b?.formules || []).map((f) => [f.nom, f]));
  const lastDay = (b?.jours || []).find((d) => d.combos.some((c) => c.nom));
  const hier = lastDay ? lastDay.combos.filter((c) => c.nom).sort((a, c) => a.nom.localeCompare(c.nom, "fr", { numeric: true })) : [];
  const legRow = (l) => `<li><a href="#/match/${l.match_id}"><b>${esc(l.label)}</b><br><span class="small muted">${esc(l.match)} · ${fmtTime(l.utc_date)}</span></a>
      <span class="p">${Math.round(l.prob * 100)} %</span></li>`;
  const draw = () => {
    const st = store.get("dixStake", 2);
    body.innerHTML = `${hier.length ? `<div class="card"><h2>Résultats ${esc(dayLabel(lastDay.day).toLowerCase())} : ${hier.filter((c) => c.won).length}/${hier.length} tickets gagnants</h2>
        <ul class="tres">${hier.map((c) => `<li><span>${c.won ? "✅" : "❌"}</span><span><b>${esc(c.nom)}</b><br><small class="muted">${(c.detail || []).map((t, i) => `${c.legs_won?.[i] ? "✓" : "✗"} ${esc(t)}`).join(" · ")}</small></span></li>`).join("")}</ul>
        <a class="small" href="#/bilan">Tout le bilan →</a></div>` : ""}
      <div class="card row"><label>Mise par ticket (€) <input id="dixStake" type="number" min="1" step="1" value="${st}" inputmode="decimal" style="width:80px"></label>
        <span class="small muted">Total pour 10 tickets : ${nf(st * 10, 2)} €</span></div>
      ${x.days.map((d) => `<h2 class="dayh">${esc(dayLabel(d.day))} · ${d.tickets.length} tickets</h2>
        ${d.tickets.length ? d.tickets.map((t, i) => `<div class="card dix"><div class="dh"><div><h3>${esc(t.nom)}</h3><p class="small muted">${esc(t.idee)}</p>${past[t.nom] && !t.nom.startsWith("10.") ? `<span class="fbadge">Sur le passé : ${past[t.nom].rate} % gagnés (${past[t.nom].n} jours)</span> ` : ""}${formStats[t.nom] ? `<span class="fbadge ${formStats[t.nom].gain_pour_1_euro >= 0 ? "pos" : "neg"}">Cette formule : ${formStats[t.nom].ok}/${formStats[t.nom].n} gagnés (${formStats[t.nom].rate} %)</span>` : ""}</div>
            <div class="dp"><b>${Math.round(t.prob * 100)} %</b><small>cote juste ${t.fair_odds}</small></div></div>
          <ul class="legs">${t.legs.map(legRow).join("")}</ul>
          <p class="small">${esc(t.phrase)} Mise ${nf(st, 2)} € → gain possible <b>${nf(st * t.fair_odds, 2)} €</b> (à la cote juste).</p>
          <div class="row"><button class="btn ghost" type="button" data-dadd="${d.day}|${i}">➕ Mon ticket</button><button class="btn ghost" type="button" data-dbt="${d.day}|${i}">🏪 Bar-tabac</button></div></div>`).join("")
        : `<p class="small muted">${esc(d.note)}</p>`}`).join("")}
      <p class="small muted">${esc(x.days[0]?.note || "")} Plus un ticket a de matchs, plus il perd souvent. 18+ · 09 74 75 13 13.</p>`;
    $("#dixStake").addEventListener("change", (e) => { store.set("dixStake", Number(e.target.value) || 1); draw(); });
    const get = (v) => { const [day, i] = v.split("|"); return x.days.find((d) => d.day === day).tickets[Number(i)]; };
    body.querySelectorAll("[data-dadd]").forEach((bt) => bt.addEventListener("click", () => { get(bt.dataset.dadd).legs.forEach(addToTicket); toast("Ticket ajouté à « Mon ticket »"); }));
    body.querySelectorAll("[data-dbt]").forEach((bt) => bt.addEventListener("click", () => barTabac(get(bt.dataset.dbt).legs, store.get("dixStake", 2))));
  };
  draw();
}
/* ---------- Bilan : tout ce qui a été proposé, vérifié le lendemain ---------- */
function retroBlock(r) {
  if (!r || !r.available) return "";
  const sel = r.selection || {};
  const fmt = (n) => n.replace(/^\d+\.\s*/, "");
  return `<div class="card retro"><h2>🔁 Rétro-analyse : et si l'app avait joué avant ?</h2>
    <p class="small muted">${r.days} journées rejouées (${new Date(r.period[0]).toLocaleDateString("fr-FR", { month: "long", year: "numeric" })} → ${new Date(r.period[1]).toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}), ${r.matches} matchs. ${esc(r.method)}</p>
    ${sel.n ? `<h3>Sélection du jour (paris à 80 % et plus)</h3>
      <div class="cmp"><div class="ct"><b>Paris un par un</b><span class="small muted">${sel.ok}/${sel.n} gagnés</span></div>
      <div class="cb"><span class="lab">Réel</span><span class="t"><i class="real" style="width:${sel.rate}%"></i></span><b>${sel.rate} %</b></div>
      <div class="cb"><span class="lab">Annoncé</span><span class="t"><i class="ann" style="width:${sel.announced}%"></i></span><span>${sel.announced} %</span></div></div>
      <p class="small">Journées où <b>tous</b> les paris de la sélection passaient : <b>${sel.days_all_ok}/${sel.days}</b> (${Math.round(100 * sel.days_all_ok / sel.days)} %).</p>` : ""}
    <h3>Les 10 formules sur le passé</h3>
    <div class="scroll"><table class="ftab"><thead><tr><th>Formule</th><th class="num">Réussite</th><th class="num">Gain / 1 €</th></tr></thead><tbody>
    ${r.formules.map((f, i) => `<tr><td>${i === 0 && f.gain_pour_1_euro > 0 ? "🏆 " : ""}${esc(fmt(f.nom))}${f.nom.startsWith("10.") ? ' <small class="muted">(sans IA dans le passé)</small>' : ""}<br><small class="muted">${f.ok}/${f.n} · annoncé ${f.announced} %</small></td>
      <td class="num"><b>${f.rate} %</b></td><td class="num ${f.gain_pour_1_euro >= 0 ? "pos" : "neg"}">${f.gain_pour_1_euro >= 0 ? "+" : ""}${nf(f.gain_pour_1_euro, 2)} €</td></tr>`).join("")}</tbody></table></div>
    <p class="small muted">Gain simulé : 1 € par ticket, cote juste moins ${r.margin_pct} % de marge. Un gain négatif veut dire qu'à long terme, la formule fait perdre un peu d'argent même si elle passe souvent : les cotes des opérateurs sont calculées pour ça.</p>
    ${Object.keys(r.par_type || {}).length ? `<h3>Par type de pari (sélection)</h3>${Object.entries(r.par_type).filter(([, a]) => a.n >= 20).sort((x, y) => y[1].rate - x[1].rate).map(([k, a]) => `<div class="hb"><span class="l">${esc(k)} <small class="muted">(${a.n})</small></span><span class="t"><i style="width:${a.rate}%"></i></span><span class="v">${a.rate} %</span></div>`).join("")}` : ""}
  </div>`;
}
async function viewBilan(body) {
  const [b, retro] = await Promise.all([api("bilan.json", { fresh: true }).catch(() => null), api("retro.json").catch(() => null)]);
  const target = body || main;
  if (!body) main.innerHTML = "<h1>Bilan des paris</h1>";
  if (!b || !b.total) { target.insertAdjacentHTML("beforeend", '<div class="empty">Le bilan démarre : chaque pari proposé est noté avant le match puis vérifié le lendemain.</div>' + retroBlock(retro)); return; }
  const rate = (a) => (a && a.n ? `${a.rate} %` : "—");
  const done = (b.jours || []).filter((d) => d.n || d.combos?.length);
  const last = done[0];
  const rows = (obj) => Object.entries(obj || {}).sort((x, y) => y[1].n - x[1].n);
  const cmp = (name, a) => `<div class="cmp"><div class="ct"><b>${esc(name)}</b><span class="small muted">${a.ok}/${a.n} gagnés</span></div>
    <div class="cb"><span class="lab">Réel</span><span class="t"><i class="real" style="width:${a.rate}%"></i></span><b>${a.rate} %</b></div>
    <div class="cb"><span class="lab">Annoncé</span><span class="t"><i class="ann" style="width:${a.announced}%"></i></span><span>${a.announced} %</span></div></div>`;
  target.insertAdjacentHTML("beforeend", `
    <div class="card hero2"><span class="lab">${last ? esc(dayLabel(last.day)) : "Depuis le début"}</span>
      ${last && last.n ? `<b class="big">${last.ok}/${last.n}</b><span>paris gagnés (${Math.round(100 * last.ok / last.n)} %)${last.pending ? ` · ${last.pending} en attente` : ""}</span>` : '<span>Les premiers résultats arrivent après les matchs.</span>'}
      <span class="small muted">Au total : ${b.total.ok}/${b.total.n} gagnés (${rate(b.total)}) pour ${b.total.announced ?? "—"} % annoncés.</span></div>
    ${b.dix_tickets?.n ? `<div class="card"><h2>Les 10 tickets du jour</h2>${cmp("Tickets gagnants", b.dix_tickets)}</div>` : ""}
    ${(b.formules || []).length ? `<div class="card"><h2>Quelle formule marche le mieux ?</h2><p class="small muted">Classement après chaque journée. ${esc(b.formules_note)}</p>
      <div class="scroll"><table class="ftab"><thead><tr><th>Formule</th><th class="num">Réussite</th><th class="num">Gain / 1 €</th><th>10 derniers</th></tr></thead><tbody>
      ${b.formules.map((f, i) => `<tr><td>${i === 0 && f.gain_pour_1_euro > 0 ? "🏆 " : ""}${esc(f.nom.replace(/^\d+\.\s*/, ""))}<br><small class="muted">${f.ok}/${f.n} · annoncé ${f.announced} %</small></td>
        <td class="num"><b>${f.rate} %</b></td><td class="num ${f.gain_pour_1_euro >= 0 ? "pos" : "neg"}">${f.gain_pour_1_euro >= 0 ? "+" : ""}${nf(f.gain_pour_1_euro, 2)} €</td>
        <td><span class="serie2">${f.derniers.map((w) => `<i class="${w ? "w" : "l"}"></i>`).join("")}</span></td></tr>`).join("")}</tbody></table></div></div>` : ""}
    ${b.total.n ? `<div class="card"><h2>Par type de pari</h2><p class="small muted">Barre verte : réussite réelle. Barre grise : ce que l'app annonçait. Si le vert dépasse, l'app a été prudente.</p>${rows(b.par_type).map(([k, a]) => cmp(k, a)).join("")}</div>
    <div class="card"><h2>Par rubrique</h2>${rows(b.par_rubrique).map(([k, a]) => cmp(k, a)).join("")}</div>` : ""}
    <div class="card"><h2>Jour par jour</h2>${done.length ? done.slice(0, 30).map((d) => `<details class="dday"><summary><span>${esc(dayLabel(d.day))}</span>
        <span class="t"><i style="width:${d.n ? 100 * d.ok / d.n : 0}%"></i></span><b>${d.ok}/${d.n}</b></summary>
        ${d.combos.length ? `<p class="small">Combinés : ${d.combos.map((c) => `${c.won ? "✅" : "❌"} ${esc(c.nom || c.rubrique)} (${c.legs} match${c.legs > 1 ? "s" : ""})`).join(" · ")}</p>` : ""}
        <ul class="dlist">${d.details.map((x) => `<li><span>${x.won ? "✅" : "❌"}</span><span><b>${esc(x.label)}</b> · ${esc(x.match)} <span class="muted">${esc(x.score)}</span><br>
          <small class="muted">${esc(x.rubrique)} · ${esc(x.famille)} · annoncé ${Math.round(x.prob * 100)} %${x.price ? ` · cote ${x.price}` : ""}</small></span></li>`).join("")}</ul></details>`).join("")
        : '<p class="small muted">Pas encore de match terminé parmi les paris notés.</p>'}</div>
    ${retroBlock(retro)}
    <p class="small muted">${esc(b.note)} Un pari peut toujours perdre. 18+ · 09 74 75 13 13.</p>`);
}
async function viewSelection(body) {
  const s = await api("selection.json", { fresh: true }).catch(() => null);
  if (!s) { body.innerHTML = '<div class="empty">La sélection apparaîtra au prochain passage du robot.</div>'; return; }
  const tr = s.track_record || {};
  const draw = () => {
    body.innerHTML = s.days.map((d) => `<div class="card tk"><h2>${esc(dayLabel(d.day))} · ${d.picks.length} pari(s) à 80 % et plus</h2>
      <p class="small muted">${esc(d.note)}</p>${d.picks.map((p) => pickRow(p, false)).join("")}
      ${d.picks.length ? comboBox(d.picks, null) + `<div class="row"><button class="btn" type="button" data-allin="${d.day}">Tout ajouter à mon ticket</button>
        <button class="btn ghost" type="button" data-bt2="${d.day}">🏪 Bar-tabac</button></div>` : ""}</div>`).join("") +
      `<div class="card"><h2>Est-ce que ça marche vraiment ?</h2>${tr.n ? `<p>Sur <b>${tr.n}</b> paris de la sélection déjà joués : <b>${tr.rate} %</b> de réussite réelle (annoncé : ${tr.announced} %).</p>
        <p class="small">${tr.days.slice(0, 10).map((x) => `${x.all_ok ? "✅" : "❌"} ${esc(dayLabel(x.day))} ${x.ok}/${x.n}`).join(" · ")}</p>` :
        "<p>Le compteur démarre : chaque sélection est figée le jour même, puis comparée aux vrais résultats.</p>"}
      <p class="small muted">80 % estimé veut dire qu'environ 1 pari sur 5 perd, même bien choisi.</p></div>${RESPONSABLE}`;
    bindPickButtons(body, null);
    body.querySelectorAll("[data-allin]").forEach((b) => b.addEventListener("click", () => {
      s.days.find((d) => d.day === b.dataset.allin).picks.forEach(addToTicket); toast("Sélection ajoutée à ton ticket");
    }));
    body.querySelectorAll("[data-bt2]").forEach((b) => b.addEventListener("click", () => barTabac(s.days.find((d) => d.day === b.dataset.bt2).picks, null)));
  };
  draw();
}
/* ---------- Type de ticket : simples, combiné ou multi (système « k sur n ») ---------- */
function kSubsets(n, k) { const out = []; const rec = (st, acc) => { if (acc.length === k) { out.push(acc.slice()); return; } for (let i = st; i < n; i++) { acc.push(i); rec(i + 1, acc); acc.pop(); } }; rec(0, []); return out; }
/** Probabilité qu'au moins k paris sur n passent (paris indépendants). */
function atLeast(probs, k) { let dp = [1]; for (const p of probs) { const nx = new Array(dp.length + 1).fill(0); dp.forEach((v, j) => { nx[j] += v * (1 - p); nx[j + 1] += v * p; }); dp = nx; } return dp.slice(k).reduce((a, b) => a + b, 0); }
function ticketMode(cur, t) { const n = cur.length; let mode = (t && t.mode) || (n > 1 ? "combi" : "simple"); if (n < 2 && mode !== "simple") mode = "simple"; if (mode === "multi" && n < 3) mode = "combi";
  let k = (t && t.k) || Math.max(2, n - 1); if (k >= n) k = n - 1; if (k < 2) k = 2; return { mode, k }; }
function betMath(cur, mode, k, stake) {
  const o = cur.map((p) => p.fair_odds), pr = cur.map((p) => p.prob), n = cur.length;
  if (mode === "simple") return { nBets: n, total: stake * n, gainMax: o.reduce((a, x) => a + stake * x, 0), gainMin: stake * Math.min(...o), chance: 1 - pr.reduce((a, p) => a * (1 - p), 1), chanceTxt: "au moins un pari gagnant" };
  if (mode === "multi") { const sets = kSubsets(n, k); const so = [...o].sort((a, b) => a - b);
    return { nBets: sets.length, total: stake * sets.length, gainMax: sets.reduce((a, c) => a + stake * c.reduce((x, i) => x * o[i], 1), 0),
      gainMin: stake * so.slice(0, k).reduce((x, v) => x * v, 1), chance: atLeast(pr, k), chanceTxt: `au moins ${k} paris gagnants sur ${n}` }; }
  return { nBets: 1, total: stake, gainMax: stake * o.reduce((a, x) => a * x, 1), gainMin: null, chance: pr.reduce((a, p) => a * p, 1), chanceTxt: "tous les paris gagnants" };
}
/** Gain réel d'un ticket joué, une fois les résultats connus (paris annulés comptés à cote 1). */
function settledGain(t) {
  const legs = t.legs, mode = t.mode || "combi", odd = (l) => (l.void ? 1 : l.fair_odds), win = (l) => l.void || (l.res && l.ok);
  if (mode === "simple") return legs.reduce((a, l) => a + (win(l) ? t.stake * odd(l) : 0), 0);
  if (mode === "multi") return kSubsets(legs.length, t.k).reduce((a, c) => a + (c.every((i) => win(legs[i])) ? t.stake * c.reduce((x, i) => x * odd(legs[i]), 1) : 0), 0);
  return legs.every(win) ? t.stake * legs.reduce((x, l) => x * odd(l), 1) : 0;
}
function playedState(t) {
  const legs = t.legs, mode = t.mode || "combi", lost = legs.filter((l) => l.res && !l.ok).length, open = legs.filter((l) => !l.res && !l.void).length;
  if (mode === "simple") return open ? "en cours" : settledGain(t) > 0 ? "gagné" : "perdu";
  if (mode === "multi") { const need = t.k; const won = legs.length - lost - open; if (legs.length - lost < need) return "perdu"; if (!open) return won >= need ? "gagné" : "perdu"; return "en cours"; }
  return lost ? "perdu" : open ? "en cours" : "gagné";
}

/* ---------- Analyse d'un ticket : tout de suite par Flair, puis sur demande par Claude et Mistral ---------- */
const SAFER = { "1": ["1N", "12"], "2": ["N2", "12"], "N": ["1N", "N2"], "+3.5": ["+2.5", "+1.5"], "+2.5": ["+1.5", "+0.5"], "+1.5": ["+0.5"],
  "-1.5": ["-2.5", "-3.5"], "-2.5": ["-3.5", "-4.5"], "-3.5": ["-4.5"], "BTTS_O": ["+1.5"], "BTTS_N": ["-3.5"], "DOM_MARQUE": ["+0.5"], "EXT_MARQUE": ["+0.5"] };
const legsKey = (cur) => { const m2 = ticketMode(cur, tks.active()); return cur.map((p) => `${p.match_id}:${p.selection}`).sort().join("|") + `#${m2.mode}${m2.k}`; };
function analysisBlock(cur, byId, act) {
  if (!cur.length) return "";
  const pr = cur.reduce((x, p) => x * p.prob, 1);
  const weak = [...cur].sort((a, b) => a.prob - b.prob)[0];
  const verdict = pr >= 0.5 ? ["solide", "🟢"] : pr >= 0.25 ? ["correct", "🟠"] : ["risqué", "🔴"];
  const aiNames = [...new Set(cur.flatMap((p) => Object.keys(p.ai || {})))];
  const perAi = aiNames.map((n) => { const ok = cur.every((p) => p.ai && p.ai[n] != null); return ok ? [n, cur.reduce((x, p) => x * p.ai[n], 1)] : null; }).filter(Boolean);
  const alts = cur.flatMap((p) => { const mk = byId[p.match_id]?.markets || {};
    return (SAFER[p.selection] || []).filter((k) => mk[k] && mk[k].p > p.prob + 0.05).slice(0, 1).map((k) => ({ p, k, mk: mk[k] })); })
    .sort((a, b) => a.p.prob - b.p.prob).slice(0, 3);
  const a = act.analysis && act.analysis.key === legsKey(cur) ? act.analysis.data : null;
  const vb = (v) => (/solide/i.test(v) ? "🟢" : /risq/i.test(v) ? "🔴" : "🟠");
  const avisIc = (v) => (/ok/i.test(v) ? "✅" : /vit/i.test(v) ? "⛔" : "⚠️");
  const altBtn = (mid, key, why) => { const m = byId[mid]; const mk = m?.markets?.[key]; if (!mk) return "";
    return `<button type="button" class="altb" data-alt="${mid}|${key}"><span><b>${esc(mk.label)}</b><br><span class="small muted">${esc(m.home)} - ${esc(m.away)}${why ? " · " + esc(why) : ""}</span></span><span class="p">${Math.round(mk.p * 100)} %<br><small>Remplacer</small></span></button>`; };
  const aiCard = ([name, r]) => r.error ? `<div class="aicard ko"><b>${esc(name)}</b><p class="small muted">${esc(r.error)}</p></div>` :
    `<div class="aicard"><div class="row spread"><b>${name === "Claude" ? "🟠" : "🔵"} ${esc(name)}</b><span class="verd">${vb(r.verdict)} ${esc(r.verdict || "")}${r.proba_ticket != null ? ` · ${Math.round(r.proba_ticket * 100)} %` : ""}</span></div>
      ${r.resume ? `<p>${esc(r.resume)}</p>` : ""}
      <ul class="aileg">${(r.legs || []).map((l) => { const p = cur.find((x) => x.match_id === Number(l.match_id)); return `<li>${avisIc(l.avis)} <b>${esc(p ? p.label : l.selection)}</b>${l.proba != null ? ` · ${Math.round(l.proba * 100)} %` : ""}<br><span class="small muted">${esc(l.raison || "")}</span></li>`; }).join("")}</ul>
      ${r.conseil ? `<p class="small"><b>Conseil :</b> ${esc(r.conseil)}</p>` : ""}
      ${(r.alternatives || []).length ? `<div class="alts">${r.alternatives.map((x) => altBtn(Number(x.match_id), x.selection, x.pourquoi)).join("")}</div>` : ""}</div>`;
  return `<div class="card ana"><h2>🤖 Analyse du ticket</h2>
    <div class="ana-top"><span class="verd big">${verdict[1]} ${verdict[0]}</span><span>Flair : <b>${Math.max(1, Math.round(pr * 100))} %</b> de chances que tout passe</span></div>
    ${perAi.length ? `<p class="small">Selon les IA (avis rendus la veille et après les compos) : ${perAi.map(([n, v]) => `<b>${esc(n)} ${Math.max(1, Math.round(v * 100))} %</b>`).join(" · ")}</p>` : ""}
    ${cur.length > 1 ? `<p class="small">Maillon faible : <b>${esc(weak.label)}</b> (${esc(weak.match)}, ${Math.round(weak.prob * 100)} %).</p>` : ""}
    ${alts.length ? `<h3>Pour sécuriser</h3><div class="alts">${alts.map((x) => altBtn(x.p.match_id, x.k, `au lieu de « ${x.p.label} »`)).join("")}</div>` : ""}
    <div id="aiAna">${a ? `<div class="aigrid">${Object.entries(a.ia || {}).map(aiCard).join("")}</div><p class="small muted">Analyse du ${fmtDate(a.at)}${a.cache ? " (déjà demandée il y a peu)" : ""}.</p>`
      : `<button class="btn wide" type="button" id="askAi">🤖 Demander l'avis de Claude et Mistral</button><p class="small muted">Les IA relisent chaque match (probabilités, risque, absents, forme, météo) et jugent ton ticket. Environ 10 secondes.</p>`}</div></div>`;
}
function bindAnalysis(body, cur, byId, redraw) {
  body.querySelectorAll("[data-alt]").forEach((b) => b.addEventListener("click", () => {
    const [mid, key] = b.dataset.alt.split("|"); const m = byId[Number(mid)]; if (!m?.markets?.[key]) return;
    const t = myTicket.get().filter((x) => x.match_id !== Number(mid)); t.push(pickFrom(m, key)); myTicket.set(t);
    toast(`Remplacé par : ${m.markets[key].label}`); redraw(); slipBar();
  }));
  $("#askAi", body)?.addEventListener("click", async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = "⏳ Les IA analysent ton ticket…";
    try {
      const r = await fetch("/api/analyse", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(() => { const m2 = ticketMode(cur, tks.active()); return { mode: m2.mode, k: m2.k }; })(), legs: cur.map((p) => ({ match_id: p.match_id, selection: p.selection, label: p.label, match: p.match, prob: p.prob })) }) });
      const j = await r.json();
      if (!j.ok && !j.ia) throw new Error(j.error || "analyse impossible");
      const a = tks.all(); const t = a.find((x) => x.id === tks.activeId()); t.analysis = { key: legsKey(cur), data: j }; tks.save(a);
      redraw();
    } catch (err) { btn.disabled = false; btn.textContent = "🤖 Réessayer"; toast("Analyse impossible : " + err.message); }
  });
}
async function viewMyTicket(body) {
  const data = await api("matches.json", { fresh: true });
  const byId = Object.fromEntries((data.matches || []).map((m) => [m.id, m]));
  // mise à jour des probabilités et des avis IA, et retrait des matchs commencés
  let t = myTicket.get().map((p) => { const c = byId[p.match_id]; const mk = c?.markets?.[p.selection];
    const pr = mk ? priceOf(c, p.selection) : null;
    return mk ? { ...p, prob: mk.p, fair_odds: Math.round(pr.price * 100) / 100, book: pr.book || null, flair_odds: Math.round(100 / mk.p) / 100, ai: Object.fromEntries(Object.entries(c.ai_markets || {}).filter(([, v]) => p.selection in v).map(([n, v]) => [n, v[p.selection]])) } : p; });
  const started = t.filter((p) => new Date(p.utc_date) <= new Date());
  t = t.filter((p) => new Date(p.utc_date) > new Date());
  { const a = tks.all(); for (const x of a) if (x.id !== tks.activeId()) x.picks = (x.picks || []).filter((p) => new Date(p.utc_date) > new Date()); tks.save(a); }
  if (t.length !== myTicket.get().length) myTicket.set(t);
  const keepAnalysis = tks.active().analysis; { const a = tks.all(); a.find((x) => x.id === tks.activeId()).picks = t; a.find((x) => x.id === tks.activeId()).analysis = keepAnalysis; tks.save(a); }
  const draw = () => {
    const cur = myTicket.get(), stake = store.get("tkStake", 10);
    const o = cur.reduce((x, p) => x * p.fair_odds, 1), pr = cur.reduce((x, p) => x * p.prob, 1);
    const aiTxt = (ai) => { const e = Object.entries(ai || {}); return e.length ? `<span class="aiv">${e.map(([k, v]) => `<span class="aitag ${v >= 0.75 ? "ok" : v >= 0.6 ? "mid" : "ko"}">${esc(k)} ${Math.round(v * 100)}%</span>`).join("")}</span>` : ""; };
    const all = tks.all(), act = tks.active();
    const ana = analysisBlock(cur, byId, act);
    const tm = ticketMode(cur, act), bm = betMath(cur, tm.mode, tm.k, stake);
    body.innerHTML = `<div class="tkchips" role="tablist" aria-label="Mes tickets">${all.map((x) => `<button type="button" role="tab" class="tkc${x.id === act.id ? " on" : ""}" data-tk="${x.id}" aria-selected="${x.id === act.id}">${esc(x.name)} <em>${(x.picks || []).length}</em></button>`).join("")}
        <button type="button" class="tkc add" id="tkNew">＋ Nouveau ticket</button></div>
      <div class="card bslip"><div class="bs-head"><h2>🧾 ${esc(act.name)}</h2><span class="row">${cur.length ? `<span class="bs-type">${(() => { const m2 = ticketMode(cur, act); return m2.mode === "multi" ? `Multi ${m2.k}/${cur.length}` : m2.mode === "simple" ? (cur.length > 1 ? `${cur.length} simples` : "Simple") : `Combiné · ${cur.length}`; })()}</span>` : ""}
        <button class="bs-menu" type="button" id="tkMenu" aria-label="Options du ticket">⋯</button></span></div>
      ${started.length ? `<p class="small muted">${started.length} match(s) commencé(s) retiré(s) automatiquement.</p>` : ""}
      ${cur.length ? cur.map((p) => `<div class="bs-leg"><button class="bs-x" type="button" data-rm="${p.match_id}" aria-label="Retirer ${esc(p.match)}">✕</button>
          <a class="bs-l" href="#/match/${p.match_id}"><b>${esc(p.label)}</b><span class="small muted">${esc(p.match)} · ${fmtDate(p.utc_date)}</span>${aiTxt(p.ai)}</a>
          <span class="bs-o"><b>${nf(p.fair_odds, 2)}</b><small>${p.book ? esc(p.book) + " · " : ""}${Math.round(p.prob * 100)} %</small></span></div>`).join("")
        : '<div class="empty">Ton ticket est vide.<br><span class="small">Touche une cote dans la liste des matchs ou dans une fiche match : elle s\'ajoute ici.</span><br><a class="btn" href="#/">Voir les matchs</a></div>'}
      ${cur.length ? `<div class="seg segmini tkmode" role="tablist" aria-label="Type de pari">${[["simple", `Simple${cur.length > 1 ? "s" : ""}`], ["combi", "Combiné"], ["multi", "Multi"]].map(([k2, l]) =>
          `<button type="button" role="tab" data-mode="${k2}" class="${k2 === tm.mode ? "on" : ""}" aria-selected="${k2 === tm.mode}" ${(k2 === "combi" && cur.length < 2) || (k2 === "multi" && cur.length < 3) ? 'disabled title="' + (k2 === "multi" ? "3 paris minimum" : "2 paris minimum") + '"' : ""}>${l}</button>`).join("")}</div>
        ${tm.mode === "multi" ? `<div class="sysk"><span>Gagner si au moins</span>${Array.from({ length: cur.length - 2 }, (_, i) => i + 2).map((k2) => `<button type="button" data-k="${k2}" class="${k2 === tm.k ? "on" : ""}">${k2} sur ${cur.length}</button>`).join("")}</div>
          <p class="small muted">Multi ${tm.k}/${cur.length} = ${bm.nBets} combinés de ${tm.k} paris joués en même temps : tu gagnes dès que ${tm.k} paris passent, même si les autres ratent.</p>` : ""}
        ${tm.mode === "simple" && cur.length > 1 ? `<p class="small muted">${cur.length} paris séparés : chacun rapporte s'il passe, indépendamment des autres.</p>` : ""}
        ${tm.mode === "combi" ? `<div class="bs-sum"><span>Cote totale</span><b>${nf(o, 2)}</b></div>` : ""}
        <div class="bs-sum"><span>Chances (${bm.chanceTxt})</span><b>${Math.max(1, Math.round(bm.chance * 100))} %</b></div>
        <div class="stakes" role="group" aria-label="Mise">${[2, 5, 10, 20, 50].map((v) => `<button type="button" data-st="${v}" class="${v === stake ? "on" : ""}">${v} €</button>`).join("")}
          <label class="bs-in">Autre <input id="mtStake" type="number" min="1" step="1" value="${stake}" inputmode="decimal"> €</label></div>
        ${bm.nBets > 1 ? `<div class="bs-sum"><span>Mise totale (${bm.nBets} paris × ${nf(stake, 2)} €)</span><b>${nf(bm.total, 2)} €</b></div>` : ""}
        <div id="mtCombo" class="bs-gain"><span>${bm.nBets > 1 ? "Gain si tout passe" : "Gain potentiel"}</span><b>${nf(bm.gainMax, 2)} €</b></div>
        ${bm.gainMin != null && bm.nBets > 1 ? `<p class="small center">Gain minimum ${tm.mode === "multi" ? `si seulement ${tm.k} passent` : "si un seul passe"} : <b>${nf(bm.gainMin, 2)} €</b></p>` : ""}
        <button class="btn wide big" type="button" id="mtBar">🏪 Préparer pour le bar-tabac</button>
        <button class="btn wide ghost" type="button" id="mtPlayed">✅ J'ai joué ce ticket : suivre ses résultats</button>
        <div class="row spread"><button class="btn ghost" type="button" id="mtClear">Vider le ticket</button><a class="small" href="#/liens">Opérateurs agréés ›</a></div>
        <p class="small muted">Sur 10 tickets comme celui-ci, environ ${Math.round(bm.chance * 10)} seraient gagnants selon Flair${bm.chance < 0.05 ? " (moins de 1 sur 20)" : ""}. Information seulement : Flair ne prend aucun pari.</p>` : ""}</div>
      ${ana}
      <div class="card"><h2>Ajouter un match à « ${esc(act.name)} »</h2><input type="search" id="mtQ" placeholder="Équipe…" aria-label="Chercher un match à ajouter"><div id="mtRes"></div></div>${RESPONSABLE}`;
    body.querySelectorAll("[data-st]").forEach((b) => b.addEventListener("click", () => { store.set("tkStake", Number(b.dataset.st)); draw(); }));
    body.querySelectorAll("[data-tk]").forEach((b) => b.addEventListener("click", () => { tks.select(Number(b.dataset.tk)); draw(); slipBar(); }));
    $("#tkNew")?.addEventListener("click", () => { tks.create(); draw(); slipBar(); toast("Nouveau ticket : touche des cotes pour le remplir"); });
    $("#tkMenu")?.addEventListener("click", () => {
      openDialog(`<div class="dlg"><h2 id="dlgTitle">${esc(act.name)}</h2><div class="mklist">
        <button type="button" class="mkrow" data-op="ren"><span>✏️ Renommer</span></button>
        <button type="button" class="mkrow" data-op="dup"><span>📄 Dupliquer (pour tester une variante)</span></button>
        <button type="button" class="mkrow" data-op="del"><span>🗑️ Supprimer ce ticket</span></button></div>
        <div class="row"><button class="btn ghost" type="button" data-close>Fermer</button></div></div>`);
      dlg.querySelectorAll("[data-op]").forEach((b) => b.addEventListener("click", () => {
        const op = b.dataset.op; dlg.close();
        if (op === "ren") { const n = prompt("Nom du ticket", act.name); if (n && n.trim()) tks.rename(act.id, n.trim()); }
        if (op === "dup") tks.create(`${act.name} (copie)`, JSON.parse(JSON.stringify(myTicket.get())));
        if (op === "del" && confirm(`Supprimer « ${act.name} » ?`)) tks.remove(act.id);
        draw(); slipBar();
      }));
    });
    bindAnalysis(body, cur, byId, draw);
    const setT = (patch) => { const a = tks.all(); Object.assign(a.find((x) => x.id === tks.activeId()), patch); tks.save(a); draw(); slipBar(); };
    body.querySelectorAll("[data-mode]").forEach((b) => b.addEventListener("click", () => setT({ mode: b.dataset.mode })));
    body.querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => setT({ k: Number(b.dataset.k) })));
    bindPickButtons(body, draw);
    $("#mtStake")?.addEventListener("input", (e) => { const v = Number(e.target.value) || 0; store.set("tkStake", v); $("#mtCombo b").textContent = nf(betMath(myTicket.get(), tm.mode, tm.k, v).gainMax, 2) + " €";
      body.querySelectorAll("[data-st]").forEach((x) => x.classList.toggle("on", Number(x.dataset.st) === v)); slipBar(); });
    $("#mtBar")?.addEventListener("click", () => barTabac(myTicket.get(), store.get("tkStake", 10)));
    $("#mtClear")?.addEventListener("click", () => { myTicket.set([]); draw(); slipBar(); });
    $("#mtPlayed")?.addEventListener("click", () => {
      const t = myTicket.get(); if (!t.length) return;
      const v = Number(prompt(tm.mode === "combi" ? "Mise jouée (€) ?" : `Mise par pari (€) ? (${betMath(t, tm.mode, tm.k, 1).nBets} paris)`, String(store.get("tkStake", 10))));
      if (!v || v <= 0) return;
      const pl = store.get("played", []);
      pl.unshift({ id: Date.now(), at: new Date().toISOString(), stake: v, odds: Math.round(t.reduce((x, p) => x * p.fair_odds, 1) * 100) / 100, mode: tm.mode, k: tm.k,
        legs: t.map((p) => ({ match_id: p.match_id, match: p.match, utc_date: p.utc_date, selection: p.selection, label: p.label, fair_odds: p.fair_odds, prob: p.prob })) });
      store.set("played", pl.slice(0, 200)); myTicket.set([]); store.set("tkSeg", "joues"); toast("Ticket enregistré : ses résultats s'afficheront tout seuls"); viewTickets();
    });
    const up = (data.matches || []).filter((m) => m.status !== "terminé" && new Date(m.utc_date) > new Date() && m.markets && Object.keys(m.markets).length);
    const list = (q) => { const r = up.filter((m) => !q || (m.home + " " + m.away).toLowerCase().includes(q.toLowerCase())).slice(0, 12);
      $("#mtRes").innerHTML = r.map((m) => `<button type="button" class="mkrow" data-pickm="${m.id}"><span><b>${esc(m.home)} - ${esc(m.away)}</b><br><span class="small muted">${esc(m.competition)} · ${fmtDate(m.utc_date)}</span></span><span class="p">＋</span></button>`).join("") || '<p class="small muted">Aucun match à venir trouvé.</p>';
      $("#mtRes").querySelectorAll("[data-pickm]").forEach((b) => b.addEventListener("click", () => { const m = byId[b.dataset.pickm]; marketDialog(m, m.markets, m.ai_markets, m.id); dlg.addEventListener("close", draw, { once: true }); })); };
    $("#mtQ").addEventListener("input", (e) => list(e.target.value)); list("");
  };
  draw();
}
/* ---------- Mes tickets joués : suivi automatique des résultats ---------- */
async function viewPlayed(body) {
  const legWins = window.FlairGame?._test?.legWins;
  const data = await api("matches.json", { fresh: true }).catch(() => ({ matches: [] }));
  const byId = new Map((data.matches || []).map((m) => [m.id, m]));
  const pl = store.get("played", []);
  for (const t of pl) for (const l of t.legs) {
    if (l.res || l.void) continue;
    const LS = window.FlairLive?.legState(l.match_id, l.selection);
    if (LS && LS.final) { const [h, a] = LS.score.split("-").map(Number); l.res = [h, a]; l.ok = LS.ok; continue; }
    let m = byId.get(l.match_id);
    if (!m || m.status !== "terminé") { try { const d = await api(`match/${l.match_id}.json`); const sc = d.official_data?.apres_match?.score;
      if (sc) m = { status: "terminé", fthg: +sc.split("-")[0], ftag: +sc.split("-")[1] }; else if (["annulé", "reporté"].includes(d.match.status)) l.void = true; } catch { /* plus publié */ } }
    if (m && m.status === "terminé" && m.fthg != null && legWins) { l.res = [m.fthg, m.ftag]; l.ok = legWins(l.selection, m.fthg, m.ftag); }
  }
  store.set("played", pl);
  const stOf = (t) => playedState(t);
  const gainOf = (t) => (stOf(t) === "en cours" ? 0 : settledGain(t));
  const totalOf = (t) => t.stake * betMath(t.legs.map((l) => ({ fair_odds: l.fair_odds, prob: l.prob || 0.5 })), t.mode || "combi", t.k, 1).nBets;
  const done = pl.filter((t) => stOf(t) !== "en cours"), mise = done.reduce((x, t) => x + totalOf(t), 0), gains = done.reduce((x, t) => x + gainOf(t), 0);
  const ic = (l) => (l.void ? "↩️" : !l.res ? "⏳" : l.ok ? "✅" : "❌");
  body.innerHTML = `<div class="card"><h2>📒 Mes tickets joués</h2>
    ${pl.length ? `<div class="big3"><div><span class="lab">Tickets réglés</span><b>${done.length}</b><span class="lab">${done.filter((t) => stOf(t) === "gagné").length} gagné(s)</span></div>
      <div><span class="lab">Misé</span><b>${nf(mise, 0)} €</b></div><div><span class="lab">Bilan</span><b class="${gains - mise >= 0 ? "pos" : "neg"}">${gains - mise >= 0 ? "+" : ""}${nf(gains - mise, 0)} €</b><span class="lab">aux cotes justes</span></div></div>`
      : '<p>Aucun ticket enregistré. Après avoir joué un ticket, touche « ✅ J\'ai joué ce ticket » dans <b>Mon ticket</b> : ses résultats s\'afficheront ici tout seuls.</p>'}
    <p class="small muted">Gains calculés aux cotes justes Flair : ceux de ton opérateur peuvent être un peu différents. Tout reste sur ton appareil.</p></div>
    ${pl.map((t) => `<div class="bet st-${stOf(t)}"><div class="row spread"><b>${t.mode === "multi" ? `Multi ${t.k}/${t.legs.length}` : t.mode === "simple" ? `${t.legs.length} simple(s)` : t.legs.length > 1 ? `Combiné ${t.legs.length}` : "Simple"} · ${nf(totalOf(t), 2)} €</b><span>${stOf(t) === "gagné" ? "✅ +" + nf(gainOf(t), 2) + " €" : stOf(t) === "perdu" ? "❌ perdu" : "⏳ en cours"}</span></div>
      ${t.legs.map((l) => `<div class="leg"><span>${ic(l)} <b>${esc(l.label)}</b><br><span class="small muted">${esc(l.match)}${l.res ? " · " + l.res.join("-") : " · " + fmtDate(l.utc_date)}</span>${!l.res && window.FlairLive ? window.FlairLive.legBadge(l.match_id, l.selection) : ""}</span><span class="num">${nf(l.fair_odds, 2)}</span></div>`).join("")}
      <div class="row spread small muted"><span>Joué le ${fmtDate(t.at)} · cote ${nf(t.odds, 2)}</span><button class="btn ghost small" type="button" data-delp="${t.id}">Supprimer</button></div></div>`).join("")}
    ${RESPONSABLE}`;
  body.querySelectorAll("[data-delp]").forEach((b) => b.addEventListener("click", () => { if (confirm("Supprimer ce ticket de ton suivi ?")) { store.set("played", store.get("played", []).filter((t) => t.id !== Number(b.dataset.delp))); viewTickets(); } }));
}
async function viewLevels(body) {
  const t = await api("tickets.json", { fresh: true });
  const lvl = (k, cls) => {
    const L = t.levels[k];
    return `<div class="card tk ${cls}"><h2>${k === "sur" ? "🟢" : k === "moyen" ? "🟠" : "🔴"} ${esc(L.titre)}</h2><p class="small muted">${esc(L.note)}</p>
      ${L.picks.length ? L.picks.map((p) => `<a class="pick" href="#/match/${p.match_id}"><span><b>${esc(p.label)}</b><br><span class="small muted">${esc(p.match)} · ${esc(p.competition)} · ${fmtDate(p.utc_date)}</span><br><span class="small">${esc(p.why)}</span></span>
        <span class="p">${Math.round(p.prob * 100)} %<br><span class="small muted">cote juste ${p.fair_odds}${p.best_price ? ` · vue à ${p.best_price}` : ""}</span></span></a>`).join("") : '<p class="small">Rien dans cette catégorie pour les 48 prochaines heures.</p>'}
      ${L.combo ? `<div class="combo">Combiné des 3 premiers : <b>${Math.round(L.combo.prob * 100)} %</b> de chances (cote juste ${L.combo.fair_odds}). ${esc(L.combo.phrase)}</div>` : ""}
      ${L.picks.length ? `<div class="row"><button class="btn ghost" type="button" data-bt="${k}">🏪 Bar-tabac (${Math.min(3, L.picks.length)} premiers)</button></div>` : ""}</div>`;
  };
  // Candidats du ticket « meilleure chance » : la sélection la plus probable de chaque match (une seule par match)
  const byMatch = new Map();
  for (const k of ["sur", "moyen", "risque"]) for (const p of t.levels[k].picks) {
    const o = byMatch.get(p.match_id); if (!o || p.prob > o.prob) byMatch.set(p.match_id, p);
  }
  const cands = [...byMatch.values()].sort((a, b) => b.prob - a.prob);
  const builder = `<div class="card tk"><h2>🎯 Ticket « meilleure chance »</h2>
    <p class="small muted">Choisis ton montant et la cote totale visée : Flair IA assemble le combiné qui a le plus de chances de passer pour atteindre cette cote.</p>
    <div class="row"><label>Montant (€) <input id="tkStake" type="number" min="1" step="1" value="${store.get("tkStake", 10)}" inputmode="decimal" style="width:90px"></label>
    <label>Cote visée <input id="tkTarget" type="number" min="1.1" step="0.1" value="${store.get("tkTarget", 2)}" inputmode="decimal" style="width:90px"></label></div>
    <div id="tkOut"></div></div>`;
  body.innerHTML = `<p class="muted">Matchs des ${t.horizon_hours} prochaines heures, classés par niveau de risque. Mis à jour ${fmtDate(t.generated_at)}.</p>
    ${builder}
    ${lvl("sur", "sur")}${lvl("moyen", "moyen")}${lvl("risque", "risque")}
    <p class="small">La « cote juste » est la cote qui correspondrait exactement à notre probabilité : si un opérateur propose moins, le pari est défavorable sur la durée.</p>
    ${RESPONSABLE}<p class="small muted center">${esc(t.warning)}</p>`;
  const draw = () => {
    const stake = Math.max(0, Number($("#tkStake").value) || 0), target = Math.max(1.1, Number($("#tkTarget").value) || 2);
    store.set("tkStake", stake); store.set("tkTarget", target);
    // Recherche exhaustive : parmi les 14 sélections les plus probables, la combinaison qui atteint la cote visée
    // avec la plus forte probabilité (à égalité : la cote la plus proche de la cible, puis le moins de matchs)
    const pool = cands.filter((c) => (c.best_price || c.fair_odds) >= 1.05).slice(0, 14);
    let bestSet = null, bestP = -1, bestO = Infinity;
    for (let mask = 1; mask < (1 << pool.length); mask++) {
      let o = 1, p = 1;
      for (let i = 0; i < pool.length; i++) if (mask & (1 << i)) { o *= pool[i].best_price || pool[i].fair_odds; p *= pool[i].prob; }
      if (o < target) continue;
      if (p > bestP + 1e-9 || (Math.abs(p - bestP) < 1e-9 && o < bestO)) { bestSet = mask; bestP = p; bestO = o; }
    }
    let sel = [], odds = 1, prob = 1;
    if (bestSet === null) { sel = pool; } else sel = pool.filter((_, i) => bestSet & (1 << i));
    for (const c of sel) { odds *= c.best_price || c.fair_odds; prob *= c.prob; }
    const out = $("#tkOut");
    if (!sel.length) { out.innerHTML = '<p class="small">Pas assez de matchs dans les 48 prochaines heures.</p>'; return; }
    const reached = odds >= target;
    out.innerHTML = `${sel.map((c) => `<a class="pick" href="#/match/${c.match_id}"><span><b>${esc(c.label)}</b><br><span class="small muted">${esc(c.match)} · ${fmtDate(c.utc_date)}</span></span>
        <span class="p">${Math.round(c.prob * 100)} %<br><span class="small muted">cote ${c.best_price ? c.best_price + " (" + esc(c.bookmaker || "") + ")" : c.fair_odds + " (juste)"}</span></span></a>`).join("")}
      <div class="combo">Cote totale <b>${nf(odds, 2)}</b> · chances estimées <b>${Math.round(prob * 100)} %</b> (environ ${Math.max(1, Math.round(prob * 10))} fois sur 10)<br>
      Mise ${nf(stake, 2)} € → gain possible <b>${nf(stake * odds, 2)} €</b> (dont ${nf(stake * odds - stake, 2)} € de bénéfice) · perte de ${nf(stake, 2)} € s'il ne passe pas.
      ${reached ? "" : "<br>⚠️ Cote visée non atteinte avec les matchs disponibles."}
      <br><span class="small muted">Les cotes « juste » sont nos estimations : la cote réelle chez l'opérateur peut être plus basse.</span></div>
      <div class="row"><button class="btn" type="button" id="btBest">🏪 Jouer ce ticket au bar-tabac</button></div>`;
    $("#btBest").addEventListener("click", () => barTabac(sel, stake));
  };
  body.querySelectorAll("[data-bt]").forEach((b) => b.addEventListener("click", () => barTabac(t.levels[b.dataset.bt].picks.slice(0, 3), null)));
  $("#tkStake").addEventListener("input", draw); $("#tkTarget").addEventListener("input", draw); draw();
}

/* ---------- Bar-tabac : préparer le ticket pour l'app officielle Parions Sport Point de Vente (FDJ) ---------- */
const FDJ_PDV = "https://www.pointdevente.parionssport.fdj.fr/";
function barTabac(picks, stake) {
  if (!picks.length) return;
  const lib = (p) => ({ H: "1", D: "N", A: "2", HD: "1N (double chance)", DA: "N2 (double chance)" })[p.selection] || p.selection;
  const lines = picks.map((p, i) => `${i + 1}. ${p.match} (${p.competition}, ${fmtDate(p.utc_date)}) : ${lib(p)} — ${p.label}`);
  const text = `Mon ticket Flair IA${stake ? ` (mise prévue ${nf(stake, 2)} €)` : ""}\n${lines.join("\n")}\nÀ préparer dans Parions Sport Point de Vente, puis à faire scanner au bar-tabac. 18+. 09 74 75 13 13`;
  openDialog(`<div class="dlg"><h2 id="dlgTitle">🏪 Jouer au bar-tabac</h2>
    <ol class="bt">${picks.map((p) => `<li><b>${esc(p.match)}</b><br><span class="small muted">${esc(p.competition)} · ${fmtDate(p.utc_date)}</span><br>Pari 1N2 : <b>${esc(lib(p))}</b> <span class="small">(${esc(p.label)})</span></li>`).join("")}</ol>
    <p class="small"><b>Comment faire :</b> 1) ouvre l'app officielle <b>Parions Sport Point de Vente</b> (FDJ, sans inscription) ; 2) ajoute ces paris au panier ; 3) elle génère <b>le QR code</b> ; 4) le buraliste le scanne et tu règles en espèces ou par carte.</p>
    <div class="row"><button class="btn" type="button" id="btCopy">Copier la liste</button>
      <a class="btn ghost" href="${FDJ_PDV}" target="_blank" rel="noopener">Site Parions Sport PDV ↗</a></div>
    <div class="row"><a class="btn ghost" href="https://apps.apple.com/fr/app/parions-sport/id496184783" target="_blank" rel="noopener">App iPhone ↗</a>
      <a class="btn ghost" href="https://play.google.com/store/search?q=parions%20sport%20point%20de%20vente&c=apps" target="_blank" rel="noopener">App Android ↗</a></div>
    <p class="small muted">Sur ordinateur ? Scanne ce code avec ton téléphone pour ouvrir le site Parions Sport Point de Vente :</p>
    <div class="qr" aria-label="QR code vers le site Parions Sport Point de Vente">${qrSvg(FDJ_PDV)}</div>
    <div class="note warn small">Ce QR code ouvre le site de la FDJ : ce n'est pas ton ticket. Seule l'app FDJ crée le QR code que le buraliste scanne. Les cotes en bar-tabac sont différentes de celles affichées ici et tous les matchs ou combinés n'y sont pas forcément proposés : chances et gains Flair IA sont indicatifs.</div>
    ${RESPONSABLE}<div class="row"><button class="btn ghost" type="button" data-close>Fermer</button></div></div>`);
  $("#btCopy").addEventListener("click", async (e) => { try { await navigator.clipboard.writeText(text); e.target.textContent = "Liste copiée ✓"; } catch { prompt("Copie cette liste :", text); } });
}

/* ---------- Écran : liens utiles (info sportive, journalisme, stats, résultats) ---------- */
const LINKS = [
  ["Résultats en direct", [["FlashScore", "https://www.flashscore.fr/"], ["SofaScore", "https://www.sofascore.com/fr/"], ["FotMob", "https://www.fotmob.com/fr"], ["LiveScore", "https://www.livescore.com/fr/"]]],
  ["France", [["L'Équipe", "https://www.lequipe.fr/Football/"], ["RMC Sport", "https://rmcsport.bfmtv.com/football/"], ["So Foot", "https://www.sofoot.com/"], ["Foot Mercato", "https://www.footmercato.net/"], ["France Football", "https://www.francefootball.fr/"]]],
  ["Angleterre", [["BBC Sport", "https://www.bbc.com/sport/football"], ["Sky Sports", "https://www.skysports.com/football"], ["The Guardian", "https://www.theguardian.com/football"]]],
  ["Espagne", [["Marca", "https://www.marca.com/futbol.html"], ["AS", "https://as.com/futbol/"], ["Mundo Deportivo", "https://www.mundodeportivo.com/futbol"]]],
  ["Italie", [["La Gazzetta dello Sport", "https://www.gazzetta.it/Calcio/"], ["Corriere dello Sport", "https://www.corrieredellosport.it/calcio"]]],
  ["Allemagne", [["Kicker", "https://www.kicker.de/"], ["Sport1", "https://www.sport1.de/fussball"]]],
  ["Portugal", [["A Bola", "https://www.abola.pt/"], ["Record", "https://www.record.pt/"]]],
  ["International", [["ESPN", "https://www.espn.com/soccer/"], ["Goal", "https://www.goal.com/fr"], ["UEFA", "https://fr.uefa.com/"]]],
  ["Statistiques et données", [["Transfermarkt", "https://www.transfermarkt.fr/"], ["FBref", "https://fbref.com/fr/"], ["Understat (xG)", "https://understat.com/"], ["WhoScored", "https://www.whoscored.com/"], ["ClubElo", "http://clubelo.com/"]]],
];
async function viewLiens() {
  main.innerHTML = `<h1>Liens utiles</h1><p class="muted">Pour aller plus loin : presse sportive de plusieurs pays, statistiques et résultats en direct. Liens directs, sans publicité ni commission.</p>
    ${LINKS.map(([t, l]) => `<div class="card"><h2>${esc(t)}</h2><div class="links">${l.map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener nofollow">${esc(n)} ↗</a>`).join("")}</div></div>`).join("")}
    <div class="card"><h2>Paris sportifs (France, 18+)</h2><div class="links">${ANJ_BOOKS.map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener nofollow noreferrer">${n} ↗</a>`).join("")}</div>
      <p class="small muted">Uniquement des opérateurs agréés par l'ANJ (<a href="https://anj.fr/offre-de-jeu-et-marche/operateurs-agrees" target="_blank" rel="noopener">liste officielle</a>). Hors de France, ne joue que sur des sites autorisés par le régulateur de ton pays.</p>${RESPONSABLE}</div>`;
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
        <td class="small">${esc(c.message)}${p.budget_eur != null ? `<br><span class="muted">Ce mois : ${p.spent_eur ?? 0} € sur ${p.budget_eur} €</span>` : ""}${p.last24h ? `<br><span class="muted">24 h : ${p.last24h.ok}/${p.last24h.calls} appels réussis${p.last_ok ? " · dernier succès " + fmtDate(p.last_ok) : ""}</span>` : ""}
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
    ["Comme une appli de paris, sans argent", "Touche une cote (1, N, 2, buts…) pour l'ajouter à ton ticket : cote totale, chances estimées et gain s'affichent en bas. Tu peux ensuite le préparer pour le bar-tabac. Flair ne prend aucun pari."],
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
const SKELETON = `<div class="sk"><div class="sk-row w60"></div><div class="sk-card">${'<div class="sk-line"><span></span><span class="o"></span><span class="o"></span><span class="o"></span></div>'.repeat(6)}</div></div>`;
let lastRoute = Date.now();
const jeuTabs = (cur) => `<div class="jeutabs">${[["duel", "🏆 Concurrence IA"], ["jeu", "🎮 Jeu virtuel"]].map(([k, l]) => `<button type="button" data-jt="${k}" class="${k === cur ? "on" : ""}">${l}</button>`).join("")}</div>`;
document.addEventListener("click", (e) => { const b = e.target.closest("[data-jt]"); if (!b) return; store.set("jeuTab", b.dataset.jt); route(); });
async function route() {
  lastRoute = Date.now();
  const hash = location.hash.replace(/^#/, "") || "/";
  const [path, qs] = hash.split("?");
  const params = new URLSearchParams(qs || "");
  const parts = path.split("/").filter(Boolean);
  const tab = parts[0] === "tickets" ? "tickets" : ["perf", "infos", "liens", "robots", "plus", "bilan"].includes(parts[0]) ? "plus"
    : parts[0] === "jeu" ? "jeu" : ["ligues", "ligue", "equipe"].includes(parts[0]) ? "ligues" : parts[0] === "mercato" ? "mercato" : "matchs";
  document.querySelectorAll(".tabs a").forEach((a) => {
    if (a.dataset.tab === tab) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  main.innerHTML = SKELETON;
  try {
    const FL = window.FlairLigues;
    if (parts[0] === "match" && parts[1]) await viewMatch(parts[1]);
    else if (parts[0] === "perf") await viewPerf();
    else if (parts[0] === "infos") await viewInfos();
    else if (parts[0] === "plus") FL.viewPlus();
    else if (parts[0] === "ligues") await FL.viewLigues();
    else if (parts[0] === "ligue" && parts[1]) await FL.viewLigue(parts[1], parts[2]);
    else if (parts[0] === "equipe" && parts[2]) await FL.viewEquipe(parts[1], decodeURIComponent(parts.slice(2).join("/")));
    else if (parts[0] === "mercato") await FL.viewMercato(params);
    else if (parts[0] === "robots") await viewRobots();
    else if (parts[0] === "bilan") await viewBilan(null);
    else if (tab === "tickets") await viewTickets();
    else if (parts[0] === "liens") await viewLiens();
    else if (tab === "jeu") {
      const jt = parts[1] ? "jeu" : store.get("jeuTab", "duel");
      if (jt === "duel" && window.FlairDuel) await window.FlairDuel.render();
      else if (window.FlairGame) await window.FlairGame.render(parts.slice(1), params);
      if (!parts[1] && jt === "jeu") main.insertAdjacentHTML("afterbegin", jeuTabs("jeu"));
    }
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
/* Données toujours fraîches : au retour sur l'appli (après 5 min) et toutes les 10 min sur la liste des matchs */
const refreshable = () => { const h = location.hash.replace(/^#/, "") || "/"; return h === "/" || h.startsWith("/?") || h.startsWith("/ligue") || h.startsWith("/match/"); };
const typing = () => ["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName) || dlg.open;
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && Date.now() - lastRoute > 5 * 60e3 && refreshable() && !typing()) { const y = scrollY; route().then(() => scrollTo(0, y)); } });
setInterval(() => { if (document.visibilityState === "visible" && refreshable() && !typing() && Date.now() - lastRoute > 10 * 60e3) { const y = scrollY; route().then(() => scrollTo(0, y)); } }, 60e3);
updateTicketBadge();
window.Flair = { api, esc, pct, store, bar, confBadge, riskBadge, teamsLine, fmtDate, fmtDay, fmtTime, openDialog, shareDialog, qrSvg, lossPhrase, NA, route, main, dlg, LAB,
  row, dayKey, dayLabel, crest, toast, nf, RESPONSABLE, jeuTabs };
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
