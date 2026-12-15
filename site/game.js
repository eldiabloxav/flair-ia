/* Flair IA — module I : paris 100 % VIRTUELS entre amis.
   Aucun argent réel, aucun lot, aucun lien vers un opérateur. Trophées virtuels seulement.
   - Mode solo (par défaut) : tout reste sur l'appareil, « Toi vs l'IA ».
   - Mode groupes : si Supabase est configuré dans config.js (comptes anonymes avec pseudonyme). */
"use strict";
(function () {
  const F = window.Flair, CFG = window.FLAIR_CONFIG || {};
  const { esc, store } = F;
  const q = (s, el = document) => el.querySelector(s);
  const ONLINE = Boolean(CFG.supabaseUrl && CFG.supabaseAnonKey);
  const START = CFG.seasonCredits || 3000, MIN = CFG.minStake || 10, MAXPCT = CFG.maxStakePct || 10;
  const OUT = (m) => (m.fthg > m.ftag ? "H" : m.fthg === m.ftag ? "D" : "A");

  function seasonOf(d = new Date()) { const y = d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${String(y + 1).slice(2)}`; }
  function maxStake(balance) { return Math.max(0, Math.floor((balance * MAXPCT) / 100)); }

  /* ---------- Mode solo (stockage local) ---------- */
  function loadSolo() {
    let g = store.get("game", null);
    if (!g || g.season !== seasonOf()) {
      g = { season: seasonOf(), balance: START, bets: [], pauseUntil: null, dailyLimit: 10, pseudo: g?.pseudo || "", trophies: g?.trophies || [] };
      store.set("game", g);
    }
    return g;
  }
  function saveSolo(g) { store.set("game", g); }
  /* ---------- Marchés et coupon (plusieurs matchs, tous les paris) ---------- */
  const LEGACY = { H: "1", D: "N", A: "2" };
  const ORDER = [["Résultat", ["1", "N", "2"]], ["Double chance", ["1N", "N2", "12"]], ["Nombre de buts", ["+0.5", "+1.5", "+2.5", "+3.5", "-1.5", "-2.5", "-3.5", "-4.5"]],
    ["Les deux équipes marquent", ["BTTS_O", "BTTS_N"]], ["Équipe qui marque", ["DOM_MARQUE", "EXT_MARQUE"]]];
  function legWins(key, h, a) {
    const t = h + a;
    switch (key) {
      case "1": return h > a; case "N": return h === a; case "2": return h < a;
      case "1N": return h >= a; case "N2": return h <= a; case "12": return h !== a;
      case "BTTS_O": return h > 0 && a > 0; case "BTTS_N": return h === 0 || a === 0;
      case "DOM_MARQUE": return h > 0; case "EXT_MARQUE": return a > 0;
      default: { const m = /^([+-])(\d+(?:\.\d+)?)$/.exec(key); if (m) return m[1] === "+" ? t > +m[2] : t < +m[2]; return false; }
    }
  }
  function labelOf(c, key) {
    const mk = c.markets?.[key]; if (mk?.label) return mk.label;
    return key === "1" ? `Victoire ${c.home}` : key === "N" ? "Match nul" : key === "2" ? `Victoire ${c.away}` : key;
  }
  function oddsOf(c, key) {
    const go = c.game_odds || {};
    if (key === "1" && go.H) return go.H; if (key === "N" && go.D) return go.D; if (key === "2" && go.A) return go.A;
    const p = c.markets?.[key]?.p; if (!p) return null;
    return Math.min(50, Math.max(1.03, Math.round(100 / p) / 100));
  }
  function normBet(b) {  // anciens paris (un seul match, 1/N/2) → format coupon
    if (b.legs) return b;
    const key = LEGACY[b.sel || b.selection] || b.sel;
    return { ...b, type: "simple", legs: [{ match_id: b.match_id, match: b.label, key, pick: key, odds: b.odds, status: b.status === "en cours" ? "en cours" : b.status }],
             ai_legs: b.ai_pick ? [{ match_id: b.match_id, key: LEGACY[b.ai_pick], odds: b.ai_odds || b.odds }] : [] };
  }
  async function resultOf(id, byId) {
    let m = byId.get(id);
    if (!m || (m.status !== "terminé" && m.status !== "annulé" && m.status !== "reporté")) {
      try { const d = await F.api(`match/${id}.json`); const sc = d.official_data?.apres_match?.score;
        if (sc || ["annulé", "reporté"].includes(d.match.status)) m = { status: d.match.status, fthg: sc ? +sc.split("-")[0] : null, ftag: sc ? +sc.split("-")[1] : null }; } catch { /* plus publié */ }
    }
    return m;
  }
  async function settleSolo(g, cards) {
    const byId = new Map(cards.map((c) => [c.id, c]));
    let changed = false;
    g.bets = g.bets.map(normBet);
    for (const b of g.bets.filter((x) => x.status === "en cours")) {
      for (const l of b.legs.filter((x) => x.status === "en cours")) {
        const m = await resultOf(l.match_id, byId);
        if (!m) continue;
        if (m.status === "annulé" || m.status === "reporté") { l.status = "annulé"; changed = true; }
        else if (m.status === "terminé" && m.fthg != null) { l.status = legWins(l.key, m.fthg, m.ftag) ? "gagné" : "perdu"; l.score = `${m.fthg}-${m.ftag}`; l.res = [m.fthg, m.ftag]; changed = true; }
      }
      const st = b.legs.map((l) => l.status);
      if (st.includes("perdu") || !st.includes("en cours")) {
        const alive = b.legs.filter((l) => l.status === "gagné");
        if (st.includes("perdu")) { b.status = "perdu"; b.payout = 0; }
        else if (!alive.length) { b.status = "remboursé"; b.payout = b.stake; }
        else { b.status = "gagné"; b.payout = Math.round(b.stake * alive.reduce((x, l) => x * l.odds, 1)); }
        g.balance += b.payout;
        const done = b.legs.filter((l) => l.res);
        b.ai_win = (b.ai_legs || []).length > 0 && (b.ai_legs || []).every((al) => { const l = done.find((x) => x.match_id === al.match_id); return l && legWins(al.key, l.res[0], l.res[1]); });
        b.ai_odds = (b.ai_legs || []).filter((al) => !b.legs.some((l) => l.match_id === al.match_id && l.status === "annulé")).reduce((x, l) => x * l.odds, 1);
        b.settled_at = new Date().toISOString(); changed = true;
      }
    }
    if (changed) { awardTrophies(g); saveSolo(g); }
    return changed;
  }
  const slip = { get: () => store.get("slip", []), set: (v) => store.set("slip", v) };
  function toggleLeg(c, key) {
    let s = slip.get(); const i = s.findIndex((l) => l.match_id === c.id && l.key === key);
    if (i >= 0) { s.splice(i, 1); slip.set(s); return false; }
    const odds = oddsOf(c, key); if (!odds) return false;
    s = s.filter((l) => !(l.match_id === c.id && conflict(l.key, key)));
    s.push({ match_id: c.id, match: `${c.home} - ${c.away}`, competition: c.competition, utc_date: c.utc_date, key, pick: labelOf(c, key), odds,
             p: c.markets?.[key]?.p ?? null, ai_key: c.pick ? LEGACY[c.pick] : null, ai_odds: c.pick ? oddsOf(c, LEGACY[c.pick]) : null });
    slip.set(s); return true;
  }
  /** Deux paris contradictoires sur le même match (1 et 2, plus et moins de 2,5…) : le nouveau remplace l'ancien. */
  function conflict(a, b) {
    const grp = (k) => (["1", "N", "2", "1N", "N2", "12"].includes(k) ? "res" : k.startsWith("BTTS") ? "btts" : /^[+-]/.test(k) ? "ou" + k.slice(1) : k);
    return grp(a) === grp(b);
  }
  function stats(bets) {
    const settled = bets.filter((b) => b.status === "gagné" || b.status === "perdu");
    const won = settled.filter((b) => b.status === "gagné").length;
    let best = 0, cur = 0;
    for (const b of settled.sort((a, c) => (a.settled_at || "").localeCompare(c.settled_at || ""))) { cur = b.status === "gagné" ? cur + 1 : 0; best = Math.max(best, cur); }
    const since = (days) => settled.filter((b) => Date.now() - new Date(b.settled_at || b.placed_at).getTime() < days * 864e5).reduce((s, b) => s + (b.payout - b.stake), 0);
    const aiProfit = settled.reduce((s, b) => s + (b.ai_win ? Math.round(b.stake * (b.ai_odds || b.odds)) - b.stake : -b.stake), 0);
    const aiWon = settled.filter((b) => b.ai_win).length;
    return { n: settled.length, won, precision: settled.length >= 10 ? Math.round((100 * won) / settled.length) : null, best, week: since(7), month: since(30),
             profit: settled.reduce((s, b) => s + (b.payout - b.stake), 0), aiProfit, aiPrecision: settled.length >= 10 ? Math.round((100 * aiWon) / settled.length) : null };
  }
  function awardTrophies(g) {
    const s = stats(g.bets), t = new Set(g.trophies);
    if (s.n >= 1) t.add("Premier pari virtuel");
    if (s.best >= 3) t.add("Série de 3");
    if (s.best >= 5) t.add("Série de 5");
    if (s.n >= 10 && s.profit > s.aiProfit) t.add("Plus fort que l'IA (10 paris)");
    g.trophies = [...t];
  }

  /* ---------- Mode groupes (Supabase) ---------- */
  const sb = {
    session() { return store.get("sb.session", null); },
    async auth() {
      let s = this.session();
      if (s && s.expires_at * 1000 > Date.now() + 60e3) return s;
      const base = CFG.supabaseUrl.replace(/\/$/, "");
      const headers = { apikey: CFG.supabaseAnonKey, "Content-Type": "application/json" };
      let r;
      if (s?.refresh_token) r = await fetch(`${base}/auth/v1/token?grant_type=refresh_token`, { method: "POST", headers, body: JSON.stringify({ refresh_token: s.refresh_token }) });
      if (!r || !r.ok) r = await fetch(`${base}/auth/v1/signup`, { method: "POST", headers, body: JSON.stringify({}) }); // connexion anonyme
      if (!r.ok) throw new Error("Connexion au jeu entre amis impossible pour l'instant.");
      s = await r.json(); s.expires_at = s.expires_at || Math.floor(Date.now() / 1000) + (s.expires_in || 3600);
      store.set("sb.session", s); return s;
    },
    async rpc(name, args = {}) {
      const s = await this.auth();
      const r = await fetch(`${CFG.supabaseUrl.replace(/\/$/, "")}/rest/v1/rpc/${name}`, { method: "POST",
        headers: { apikey: CFG.supabaseAnonKey, Authorization: `Bearer ${s.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(args) });
      const txt = await r.text(); const j = txt ? JSON.parse(txt) : null;
      if (!r.ok) throw new Error(j?.message || "Erreur du serveur de jeu");
      return j;
    },
  };

  /* ---------- Rendu ---------- */
  async function render(parts, params) {
    const main = F.main;
    const data = await F.api("matches.json", { fresh: true });
    const cards = data.matches || [];
    if (parts[0] === "rejoindre" && parts[1]) return joinFlow(parts[1]);
    if (parts[0] === "parier" && parts[1]) return betFlow(cards.find((c) => c.id === Number(parts[1])));
    let st, me, groups = [];
    if (ONLINE) {
      try { me = await sb.rpc("my_state"); groups = await sb.rpc("my_groups"); }
      catch (e) { main.innerHTML = `<div class="empty">${esc(e.message)}<br><span class="small">Le mode solo reste disponible si le serveur est indisponible.</span></div>`; return; }
      st = { balance: me.balance, pauseUntil: me.pause_until, bets: me.bets || [], pseudo: me.pseudo, trophies: me.trophies || [], dailyLimit: me.daily_limit || 10 };
    } else { st = loadSolo(); await settleSolo(st, cards); }
    const s = stats(st.bets);
    const paused = st.pauseUntil && new Date(st.pauseUntil) > new Date();
    const open = cards.filter((c) => new Date(c.utc_date) > new Date() && c.game_odds).sort((a, b) => a.utc_date.localeCompare(b.utc_date));
    st.bets = (st.bets || []).map(normBet);
    const pending = st.bets.filter((b) => b.status === "en cours");
    main.innerHTML = `<h1>Jeu entre amis</h1>
      <p class="muted small">100 % virtuel : ${START} crédits par saison, aucun argent réel, aucun lot. Juste pour le plaisir de comparer.</p>
      ${!st.pseudo ? `<div class="card"><h2>Choisis un pseudonyme</h2><div class="row"><input type="text" id="pseudo" maxlength="20" placeholder="Ex. : Flairdu75" aria-label="Pseudonyme"><button class="btn" id="savePseudo" type="button">OK</button></div><p class="small muted">Jamais ton vrai nom : un pseudonyme suffit.</p></div>` : ""}
      <div class="card"><div class="row spread"><div><span class="muted small">Solde ${esc(st.pseudo || "")}</span><br><b style="font-size:28px">${st.balance.toLocaleString("fr-FR")}</b> crédits</div>
        <div class="small" style="text-align:right">Saison ${esc(seasonOf())}<br>Mise : ${MIN} à ${maxStake(st.balance)} crédits</div></div>
        ${paused ? `<div class="note">⏸️ Pause active jusqu'au ${F.fmtDate(st.pauseUntil)}. Les paris sont bloqués.</div>` : ""}</div>
      <div class="card"><h2>Toi vs l'IA</h2>
        <div class="big3"><div><span class="lab">Toi</span><b>${s.profit >= 0 ? "+" : ""}${s.profit}</b><span class="lab">${s.precision != null ? s.precision + " % justes" : s.n + " paris réglés"}</span></div>
          <div><span class="lab">Meilleure série</span><b>${s.best}</b><span class="lab">victoires d'affilée</span></div>
          <div><span class="lab">L'IA</span><b>${s.aiProfit >= 0 ? "+" : ""}${s.aiProfit}</b><span class="lab">${s.aiPrecision != null ? s.aiPrecision + " % justes" : "mêmes matchs"}</span></div></div>
        <p class="small muted">L'IA « mise » la même somme que toi, sur son favori, à la même cote. Précision affichée à partir de 10 paris réglés. Semaine : ${s.week >= 0 ? "+" : ""}${s.week} · mois : ${s.month >= 0 ? "+" : ""}${s.month}.</p>
        ${st.trophies?.length ? `<p>${st.trophies.map((t) => `<span class="badge">🏆 ${esc(t)}</span>`).join(" ")}</p>` : ""}</div>
      ${ONLINE ? groupsHtml(groups) : `<div class="card"><h2>Groupes d'amis</h2><p class="small">Les groupes ne sont pas encore activés sur cette installation (il faut un petit serveur gratuit, voir le guide). En attendant, tu joues en solo contre l'IA.</p></div>`}
      <div id="slipBox"></div>
      ${pending.length ? `<h2>Paris en cours (${pending.length})</h2>${betsTable(pending)}` : ""}
      ${st.bets.length > pending.length ? `<details class="sec"><summary>Historique</summary><div class="in">${betsTable(st.bets.filter((b) => b.status !== "en cours").slice(-30).reverse())}</div></details>` : ""}
      <h2>Parier (virtuel)</h2>
      ${paused ? "" : `<p class="small muted">Touche 1, N ou 2 pour l'ajouter à ton coupon, ou « + paris » pour les buts, la double chance, les deux marquent… Tu peux mélanger autant de matchs que tu veux.</p>
        <form class="search" role="search" id="gForm"><input type="search" id="gQ" placeholder="Rechercher une équipe…" aria-label="Rechercher un match"></form>
        <div class="filters" id="gComp">${["Tous", ...new Set(open.map((c) => c.competition))].map((c, i) => `<button class="chip" type="button" data-gc="${esc(c)}" aria-pressed="${i === 0}">${esc(c)}</button>`).join("")}</div>
        <div id="gList"></div>`}
      <div class="card"><h2>Jeu responsable</h2>
        <div class="row"><button class="btn ghost" id="pause" type="button" ${paused ? "disabled" : ""}>Faire une pause de 24 h</button>
        <label class="small">Paris max par jour <input type="number" id="dlimit" min="1" max="50" value="${st.dailyLimit || 10}" style="width:80px"></label></div>
        ${ONLINE ? '<p><button class="btn danger" id="delAcc" type="button">Supprimer mon compte de jeu</button></p>' : '<p><button class="btn danger" id="resetSolo" type="button">Remettre à zéro mon jeu solo</button></p>'}
        <p class="small muted">Pas de notifications insistantes, pas de bonus de connexion. Besoin d'aide ? 09 74 75 13 13.</p></div>`;
    q("#savePseudo")?.addEventListener("click", async () => {
      const v = q("#pseudo").value.trim().slice(0, 20); if (!v) return;
      if (ONLINE) { try { await sb.rpc("set_pseudo", { p: v }); } catch (e) { alert(e.message); return; } } else { const g = loadSolo(); g.pseudo = v; saveSolo(g); }
      render([], params);
    });
    q("#pause")?.addEventListener("click", async () => {
      if (!confirm("Bloquer les paris virtuels pendant 24 heures ?")) return;
      if (ONLINE) await sb.rpc("pause_me"); else { const g = loadSolo(); g.pauseUntil = new Date(Date.now() + 864e5).toISOString(); saveSolo(g); }
      render([], params);
    });
    q("#dlimit")?.addEventListener("change", async (e) => {
      const v = Math.max(1, Math.min(50, Number(e.target.value) || 10));
      if (ONLINE) await sb.rpc("set_daily_limit", { n: v }); else { const g = loadSolo(); g.dailyLimit = v; saveSolo(g); }
    });
    q("#resetSolo")?.addEventListener("click", () => { if (confirm("Effacer ton jeu solo (solde, paris, trophées) ?")) { store.set("game", null); render([], params); } });
    q("#delAcc")?.addEventListener("click", async () => {
      if (!confirm("Supprimer ton compte de jeu ? Ton pseudonyme et tes paris seront effacés ou rendus anonymes. C'est définitif.")) return;
      try { await sb.rpc("delete_me"); store.set("sb.session", null); alert("Compte supprimé."); render([], params); } catch (e) { alert(e.message); }
    });
    q("#newGroup")?.addEventListener("click", createGroup);
    if (!paused) { drawList(open, ""); bindList(open); }
    drawSlip(st, () => render([], params));
    main.querySelectorAll("[data-group]").forEach((b) => b.addEventListener("click", () => leaderboard(b.dataset.group, b.dataset.name, b.dataset.code)));
  }
  function betsTable(list) {
    const ic = (st) => (st === "gagné" ? "✅" : st === "perdu" ? "❌" : st === "annulé" || st === "remboursé" ? "↩️" : "⏳");
    return `<div class="bets">${list.map((b) => { const tot = b.legs.reduce((x, l) => x * l.odds, 1);
      return `<div class="bet st-${esc(b.status)}"><div class="row spread"><b>${b.legs.length > 1 ? `Combiné ${b.legs.length} matchs` : "Simple"}</b><span>${ic(b.status)} ${esc(b.status)}${b.payout ? ` · +${b.payout}` : ""}</span></div>
        ${b.legs.map((l) => `<div class="leg"><span>${ic(l.status)} <b>${esc(l.pick || l.key)}</b><br><span class="small muted">${esc(l.match)}${l.score ? " · " + esc(l.score) : ""}</span></span><span class="num">${F.nf(l.odds, 2)}</span></div>`).join("")}
        <div class="small muted">Mise ${b.stake} · cote ${F.nf(tot, 2)} · gain possible ${Math.round(b.stake * tot)} · ${F.fmtDate(b.placed_at)}</div></div>`; }).join("")}</div>`;
  }
  function drawList(open, filter, comp) {
    const box = q("#gList"); if (!box) return;
    const s = slip.get(); const inSlip = (id, k) => s.some((l) => l.match_id === id && l.key === k);
    const list = open.filter((c) => (!comp || comp === "Tous" || c.competition === comp) && (!filter || `${c.home} ${c.away}`.toLowerCase().includes(filter.toLowerCase())));
    const groups = {}; list.forEach((c) => (groups[c.competition] ||= []).push(c));
    box.innerHTML = Object.entries(groups).map(([comp2, cs]) => `<details class="league" open><summary><span>${esc(comp2)}</span><span class="small muted">${cs.length}</span></summary>
      ${cs.map((c) => `<div class="gm"><a href="#/match/${c.id}" class="gmt"><span class="small muted">${F.fmtDate(c.utc_date)}</span><b>${esc(c.home)}</b><b>${esc(c.away)}</b></a>
        <span class="gpk">${["1", "N", "2"].map((k) => `<button type="button" class="ob${inSlip(c.id, k) ? " on" : ""}" data-leg="${c.id}|${k}" aria-pressed="${inSlip(c.id, k)}"><small>${k}</small>${F.nf(oddsOf(c, k), 2)}</button>`).join("")}
        <a class="ob more" href="#/jeu/parier/${c.id}">+ paris</a></span></div>`).join("")}</details>`).join("") || '<p class="empty">Aucun match ouvert ne correspond.</p>';
  }
  function bindList(open) {
    let filter = "", comp = "Tous";
    const box = q("#gList"); if (!box) return;
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-leg]"); if (!b) return;
      const [id, k] = b.dataset.leg.split("|"); const c = open.find((x) => x.id === Number(id));
      const added = toggleLeg(c, k); F.toast(added ? `Ajouté au coupon : ${labelOf(c, k)}` : "Retiré du coupon");
      drawList(open, filter, comp); drawSlip();
    });
    q("#gQ")?.addEventListener("input", (e) => { filter = e.target.value; drawList(open, filter, comp); });
    q("#gForm")?.addEventListener("submit", (e) => e.preventDefault());
    document.querySelectorAll("[data-gc]").forEach((b) => b.addEventListener("click", () => {
      comp = b.dataset.gc; document.querySelectorAll("[data-gc]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); drawList(open, filter, comp);
    }));
  }
  let slipCtx = null;
  function drawSlip(st, done) {
    if (st) slipCtx = { st, done };
    const box = q("#slipBox"); if (!box || !slipCtx) return;
    const g = slipCtx.st;
    let legs = slip.get().filter((l) => new Date(l.utc_date) > new Date());
    slip.set(legs);
    if (!legs.length) { box.innerHTML = `<div class="card slip empty-slip"><h2>🧾 Mon coupon virtuel</h2><p class="small muted">Vide. Ajoute autant de matchs que tu veux ci-dessous : un combiné (tout doit passer) ou plusieurs paris simples.</p></div>`; return; }
    const mode = store.get("slipMode", legs.length > 1 ? "combine" : "simple");
    const matches = new Set(legs.map((l) => l.match_id)).size;
    const canCombine = matches === legs.length;   // pas deux paris sur le même match dans un combiné
    const m = canCombine ? mode : "simple";
    const mx = maxStake(g.balance), stake = Math.min(store.get("slipStake", 50), mx);
    const tot = legs.reduce((x, l) => x * l.odds, 1), pAll = legs.every((l) => l.p) ? legs.reduce((x, l) => x * l.p, 1) : null;
    box.innerHTML = `<div class="card slip"><div class="row spread"><h2>🧾 Mon coupon virtuel (${legs.length})</h2><button class="btn ghost small" type="button" id="slipClear">Vider</button></div>
      ${legs.map((l, i) => `<div class="leg"><span><b>${esc(l.pick)}</b><br><span class="small muted">${esc(l.match)} · ${F.fmtDate(l.utc_date)}${l.p ? ` · Flair ${Math.round(l.p * 100)} %` : ""}</span></span>
        <span class="num">${F.nf(l.odds, 2)} <button class="x" type="button" data-rmleg="${i}" aria-label="Retirer">✕</button></span></div>`).join("")}
      <div class="seg segmini">${[["combine", `Combiné (cote ${F.nf(tot, 2)})`], ["simple", `${legs.length} simple(s)`]].map(([k, lab]) => `<button type="button" data-smode="${k}" class="${k === m ? "on" : ""}" ${k === "combine" && !canCombine ? "disabled title=\"Deux paris sur le même match : joue-les en simples\"" : ""}>${lab}</button>`).join("")}</div>
      ${!canCombine ? '<p class="small muted">Plusieurs paris sur un même match : ils se jouent en simples.</p>' : ""}
      <label>Mise ${m === "simple" && legs.length > 1 ? "par pari " : ""}(crédits) <input type="number" id="slipStake" min="${MIN}" max="${mx}" step="10" value="${stake}" style="width:110px"></label>
      <p id="slipGain" class="small"></p>
      <button class="btn wide" id="slipGo" type="button">Valider ${m === "combine" ? "le combiné" : legs.length > 1 ? `les ${legs.length} paris` : "le pari"}</button>
      <p class="small muted">Entre ${MIN} et ${mx} crédits par pari (${MAXPCT} % de ton solde). Cotes virtuelles figées à la validation. Match annulé = pari remboursé (ou retiré du combiné).</p></div>`;
    const upd = () => {
      const v = Math.floor(Number(q("#slipStake").value) || 0); store.set("slipStake", v);
      const total = m === "combine" ? v : v * legs.length;
      const ok = v >= MIN && v <= mx && total <= g.balance;
      q("#slipGo").disabled = !ok;
      q("#slipGain").innerHTML = !ok ? `<span class="warn">Mise hors limites (solde ${g.balance}).</span>` : m === "combine"
        ? `Si tout passe : <b>${Math.round(v * tot)}</b> crédits${pAll ? ` · chances estimées par Flair <b>${Math.max(1, Math.round(pAll * 100))} %</b>` : ""}.`
        : `Mise totale ${total} crédits · gain max <b>${legs.reduce((x, l) => x + Math.round(v * l.odds), 0)}</b> si tout passe.`;
    };
    q("#slipStake").addEventListener("input", upd); upd();
    box.querySelectorAll("[data-rmleg]").forEach((b) => b.addEventListener("click", () => { const s = slip.get(); s.splice(Number(b.dataset.rmleg), 1); slip.set(s); slipCtx.done(); }));
    box.querySelectorAll("[data-smode]").forEach((b) => b.addEventListener("click", () => { store.set("slipMode", b.dataset.smode); drawSlip(); }));
    q("#slipClear").addEventListener("click", () => { slip.set([]); slipCtx.done(); });
    q("#slipGo").addEventListener("click", () => placeSlip(legs, m, Math.floor(Number(q("#slipStake").value))));
  }
  async function placeSlip(legs, mode, stake) {
    const today = new Date().toISOString().slice(0, 10);
    if (ONLINE) {
      if (mode === "combine" || legs.some((l) => !["1", "N", "2"].includes(l.key))) { alert("En mode groupes, seuls les paris simples 1/N/2 sont possibles pour l'instant."); return; }
      try { for (const l of legs) await sb.rpc("place_bet", { p_match_id: l.match_id, p_selection: { 1: "H", N: "D", 2: "A" }[l.key], p_stake: stake }); } catch (e) { alert(e.message); return; }
      slip.set([]); slipCtx.done(); return;
    }
    const g = loadSolo();
    const nToday = g.bets.filter((b) => (b.placed_at || "").slice(0, 10) === today).length;
    const nNew = mode === "combine" ? 1 : legs.length;
    if (nToday + nNew > (g.dailyLimit || 10)) { alert(`Limite de ${g.dailyLimit || 10} paris par jour atteinte (tu peux la changer plus bas).`); return; }
    if (g.pauseUntil && new Date(g.pauseUntil) > new Date()) { alert("Pause active."); return; }
    const total = mode === "combine" ? stake : stake * legs.length;
    if (stake < MIN || stake > maxStake(g.balance) || total > g.balance) { alert("Mise hors limites."); return; }
    const now = new Date().toISOString();
    const mk = (ls) => ({ id: Date.now() + Math.random(), type: ls.length > 1 ? "combine" : "simple", stake, placed_at: now, odds_at: now, status: "en cours",
      odds: Math.round(ls.reduce((x, l) => x * l.odds, 1) * 100) / 100,
      legs: ls.map((l) => ({ match_id: l.match_id, match: l.match, key: l.key, pick: l.pick, odds: l.odds, status: "en cours" })),
      ai_legs: ls.filter((l) => l.ai_key).map((l) => ({ match_id: l.match_id, key: l.ai_key, odds: l.ai_odds || l.odds })) });
    const nb = mode === "combine" ? [mk(legs)] : legs.map((l) => mk([l]));
    g.balance -= total; g.bets.push(...nb); saveSolo(g);
    slip.set([]); F.toast(mode === "combine" ? `Combiné de ${legs.length} matchs validé` : `${nb.length} pari(s) validé(s)`);
    slipCtx.done();
  }

  async function betFlow(c) {
    const main = F.main;
    if (!c || !c.game_odds || new Date(c.utc_date) <= new Date()) { main.innerHTML = `<div class="empty">Ce match n'est plus ouvert aux paris virtuels.<br><a href="#/jeu">Retour au jeu</a></div>`; return; }
    const draw = () => {
      const s = slip.get(); const inSlip = (k) => s.some((l) => l.match_id === c.id && l.key === k);
      main.innerHTML = `<p><a href="#/jeu" class="small">← Jeu</a></p><h1>Pari virtuel</h1>
        <div class="card">${F.teamsLine(c)}${F.bar(c.probs)}<p class="small muted">Pronostic Flair : ${c.pick ? F.LAB[c.pick] : "—"} · confiance ${esc(c.confidence || "—")}. ${c.probs ? F.lossPhrase(Math.max(...Object.values(c.probs))) : ""}</p></div>
        ${ORDER.map(([title, keys]) => { const ks = keys.filter((k) => oddsOf(c, k)); return ks.length ? `<div class="card"><h2>${title}</h2><div class="mkgrid">${ks.map((k) =>
          `<button type="button" class="mkb${inSlip(k) ? " on" : ""}" data-k="${k}" aria-pressed="${inSlip(k)}"><span>${esc(labelOf(c, k))}</span><b>${F.nf(oddsOf(c, k), 2)}</b>${c.markets?.[k]?.p ? `<small>Flair ${Math.round(c.markets[k].p * 100)} %</small>` : ""}</button>`).join("")}</div></div>` : ""; }).join("")}
        <div class="stickybar"><a class="btn wide" href="#/jeu">🧾 Voir mon coupon (${s.length})</a></div>
        <p class="small muted">Cotes virtuelles calculées le ${F.fmtDate(c.game_odds.at)} (${esc(c.game_odds.from)}), sans marge. Un pari contradictoire sur le même match remplace le précédent.</p>`;
      main.querySelectorAll("[data-k]").forEach((b) => b.addEventListener("click", () => { const add = toggleLeg(c, b.dataset.k); F.toast(add ? "Ajouté au coupon" : "Retiré du coupon"); draw(); }));
    };
    draw();
  }

  function groupsHtml(groups) {
    return `<div class="card"><h2>Mes groupes</h2>${groups.length ? groups.map((g) => `<p><button class="btn ghost" type="button" data-group="${g.id}" data-name="${esc(g.name)}" data-code="${esc(g.code)}">👥 ${esc(g.name)} (${g.members})</button></p>`).join("") : "<p class='small'>Aucun groupe pour l'instant.</p>"}
      <button class="btn" id="newGroup" type="button">Créer un groupe</button></div>`;
  }
  async function createGroup() {
    const name = prompt("Nom du groupe (ex. : Les potes du foot)");
    if (!name) return;
    try { const g = await sb.rpc("create_group", { p_name: name.slice(0, 40) }); invite(g.name, g.code); } catch (e) { alert(e.message); }
  }
  function invite(name, code) {
    const url = `${location.origin}/#/jeu/rejoindre/${code}`;
    F.shareDialog(`Inviter dans « ${name} »`, `Rejoins mon groupe « ${name} » sur Flair IA : pronostics foot entre amis, 100 % virtuel, sans argent. 18+.`, url);
  }
  async function joinFlow(code) {
    try { const g = await sb.rpc("join_group", { p_code: code }); alert(`Tu as rejoint « ${g.name} ».`); } catch (e) { alert(e.message); }
    location.hash = "#/jeu";
  }
  async function leaderboard(id, name, code) {
    const periods = [["season", "Saison (solde)"], ["week", "Semaine"], ["month", "Mois"], ["precision", "Précision"], ["streak", "Meilleure série"]];
    const draw = async (period) => {
      const rows = await sb.rpc("group_leaderboard", { p_group: id, p_period: period });
      const meIdx = rows.findIndex((r) => r.is_me);
      const window = rows.length <= 9 ? rows : [...rows.slice(0, 3), ...rows.slice(Math.max(3, meIdx - 2), meIdx + 3)];
      F.openDialog(`<div class="dlg"><h2 id="dlgTitle">${esc(name)}</h2>
        <div class="filters">${periods.map(([k, l]) => `<button class="chip" data-p="${k}" aria-pressed="${k === period}">${l}</button>`).join("")}</div>
        <ol class="lb">${window.map((r) => `<li class="${r.is_me ? "me" : ""}"><b>${r.rank}</b><span>${esc(r.pseudo)}</span><span class="num">${esc(r.value)}</span></li>`).join("")}</ol>
        <p class="small muted">Égalité : départage par le nombre de paris gagnés, puis par l'ancienneté dans le groupe. Précision : minimum 10 paris réglés.</p>
        <div class="row"><button class="btn ghost" id="inv" type="button">Inviter</button><button class="btn ghost" type="button" data-close>Fermer</button></div></div>`);
      F.dlg.querySelectorAll("[data-p]").forEach((b) => b.addEventListener("click", () => draw(b.dataset.p)));
      q("#inv").addEventListener("click", () => invite(name, code));
    };
    try { await draw("season"); } catch (e) { alert(e.message); }
  }

  window.FlairGame = { render, _test: { stats, maxStake, seasonOf, legWins, normBet } };
})();
