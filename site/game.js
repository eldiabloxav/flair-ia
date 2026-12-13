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
  async function settleSolo(g, cards) {
    const byId = new Map(cards.map((c) => [c.id, c]));
    let changed = false;
    for (const b of g.bets.filter((x) => x.status === "en cours")) {
      let m = byId.get(b.match_id);
      if (!m) { try { const d = await F.api(`match/${b.match_id}.json`); m = { status: d.match.status, fthg: d.official_data.apres_match?.score ? +d.official_data.apres_match.score.split("-")[0] : null, ftag: d.official_data.apres_match?.score ? +d.official_data.apres_match.score.split("-")[1] : null }; } catch { continue; } }
      if (m.status === "annulé" || m.status === "reporté") { b.status = "remboursé"; b.payout = b.stake; g.balance += b.stake; changed = true; }
      else if (m.status === "terminé" && m.fthg != null) {
        const out = OUT(m); const win = out === b.sel;
        b.status = win ? "gagné" : "perdu"; b.payout = win ? Math.round(b.stake * b.odds) : 0; g.balance += b.payout;
        b.ai_win = out === b.ai_pick; b.settled_at = new Date().toISOString(); changed = true;
      }
    }
    if (changed) { awardTrophies(g); saveSolo(g); }
    return changed;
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
    const s = stats(st.bets.map((b) => ({ ...b, sel: b.sel || b.selection })));
    const paused = st.pauseUntil && new Date(st.pauseUntil) > new Date();
    const open = cards.filter((c) => new Date(c.utc_date) > new Date() && c.game_odds);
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
      <h2>Parier (virtuel) sur un match</h2>
      ${paused ? "" : open.length ? open.slice(0, 15).map((c) => `<a class="card" href="#/jeu/parier/${c.id}"><div class="meta"><span>${esc(c.competition)}</span><span>${F.fmtDate(c.utc_date)}</span></div>
        ${F.teamsLine(c)}<div class="row small"><span class="badge">1 @ ${c.game_odds.H}</span><span class="badge">N @ ${c.game_odds.D}</span><span class="badge">2 @ ${c.game_odds.A}</span></div></a>`).join("") : '<p class="empty">Aucun match ouvert pour l\'instant.</p>'}
      ${pending.length ? `<h2>Paris en cours</h2>${betsTable(pending)}` : ""}
      ${st.bets.length > pending.length ? `<details class="sec"><summary>Historique</summary><div class="in">${betsTable(st.bets.filter((b) => b.status !== "en cours").slice(-30).reverse())}</div></details>` : ""}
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
    main.querySelectorAll("[data-group]").forEach((b) => b.addEventListener("click", () => leaderboard(b.dataset.group, b.dataset.name, b.dataset.code)));
  }
  function betsTable(list) {
    return `<div class="scroll"><table><thead><tr><th>Match</th><th>Choix</th><th class="num">Mise</th><th class="num">Cote</th><th>État</th></tr></thead><tbody>
      ${list.map((b) => `<tr><td>${esc(b.label)}<br><span class="small muted">cote figée le ${F.fmtDate(b.odds_at || b.placed_at)}</span></td><td>${F.LAB[b.sel || b.selection]}</td>
        <td class="num">${b.stake}</td><td class="num">${b.odds}</td><td>${esc(b.status)}${b.payout ? ` (+${b.payout})` : ""}</td></tr>`).join("")}</tbody></table></div>`;
  }

  async function betFlow(c) {
    const main = F.main;
    if (!c || !c.game_odds || new Date(c.utc_date) <= new Date()) { main.innerHTML = `<div class="empty">Ce match n'est plus ouvert aux paris virtuels.<br><a href="#/jeu">Retour au jeu</a></div>`; return; }
    const st = ONLINE ? await sb.rpc("my_state").then((m) => ({ balance: m.balance, pauseUntil: m.pause_until, bets: m.bets || [], dailyLimit: m.daily_limit || 10 })) : loadSolo();
    if (st.pauseUntil && new Date(st.pauseUntil) > new Date()) { main.innerHTML = `<div class="empty">Pause active : les paris reprendront le ${F.fmtDate(st.pauseUntil)}.<br><a href="#/jeu">Retour</a></div>`; return; }
    const today = st.bets.filter((b) => (b.placed_at || "").slice(0, 10) === new Date().toISOString().slice(0, 10)).length;
    const mx = maxStake(st.balance);
    let sel = null;
    main.innerHTML = `<p><a href="#/jeu" class="small">← Jeu</a></p><h1>Pari virtuel</h1>
      <div class="card">${F.teamsLine(c)}${F.bar(c.probs)}<p class="small muted">Pronostic Flair : ${F.LAB[c.pick]} · confiance ${esc(c.confidence)}. ${F.lossPhrase(Math.max(...Object.values(c.probs)))}</p></div>
      <div class="card"><h2>Ton choix</h2><div class="picks">${["H", "D", "A"].map((k) => `<button type="button" data-sel="${k}" aria-pressed="false"><b>${F.LAB[k]}</b><br><span class="small">${k === "H" ? esc(c.home) : k === "D" ? "Nul" : esc(c.away)}</span><br>@ ${c.game_odds[k]}</button>`).join("")}</div>
        <label>Mise (crédits virtuels) <input type="number" id="stake" min="${MIN}" max="${mx}" step="10" value="${Math.min(50, mx)}"></label>
        <p class="small muted">Entre ${MIN} et ${mx} crédits (${MAXPCT} % de ton solde). Cote virtuelle figée au moment du pari (calculée le ${F.fmtDate(c.game_odds.at)} depuis le ${esc(c.game_odds.from)}). Match annulé = remboursé.</p>
        <p id="gain" class="small"></p>
        <button class="btn" id="go" type="button" disabled>Valider le pari virtuel</button>
        ${today >= (st.dailyLimit || 10) ? `<div class="note">Tu as atteint ta limite de ${st.dailyLimit || 10} paris aujourd'hui.</div>` : ""}</div>`;
    const upd = () => {
      const v = Number(q("#stake").value);
      const ok = sel && v >= MIN && v <= mx && today < (st.dailyLimit || 10);
      q("#go").disabled = !ok;
      q("#gain").textContent = sel ? `Si c'est juste : ${Math.round(v * c.game_odds[sel])} crédits virtuels rendus.` : "";
    };
    main.querySelectorAll("[data-sel]").forEach((b) => b.addEventListener("click", () => { sel = b.dataset.sel; main.querySelectorAll("[data-sel]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); upd(); }));
    q("#stake").addEventListener("input", upd);
    q("#go").addEventListener("click", async () => {
      const stake = Math.floor(Number(q("#stake").value));
      if (ONLINE) {
        try { await sb.rpc("place_bet", { p_match_id: c.id, p_selection: sel, p_stake: stake }); } catch (e) { alert(e.message); return; }
      } else {
        const g = loadSolo();
        if (stake < MIN || stake > maxStake(g.balance)) { alert("Mise hors limites."); return; }
        g.balance -= stake;
        g.bets.push({ id: Date.now(), match_id: c.id, label: `${c.home} - ${c.away}`, sel, stake, odds: c.game_odds[sel], odds_at: c.game_odds.at,
                      placed_at: new Date().toISOString(), status: "en cours", ai_pick: c.pick, ai_odds: c.game_odds[c.pick] });
        saveSolo(g);
      }
      location.hash = "#/jeu";
    });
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

  window.FlairGame = { render, _test: { stats, maxStake, seasonOf } };
})();
