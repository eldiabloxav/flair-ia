/* Flair IA — Concurrence IA : tes pronostics contre Flair, Claude, Gemini, Mistral, le modèle et le marché.
   Tes pronostics sont archivés durablement (serveur Netlify Blobs) avec une copie sur l'appareil. */
"use strict";
(function () {
  const F = window.Flair, CFG = window.FLAIR_CONFIG || {};
  const { esc, store } = F;
  const $ = (s, el = document) => el.querySelector(s);
  const ME = "Moi";
  const ORDER = [ME, "Flair", "Claude", "Gemini", "Mistral", "Modèle", "Marché"];
  const ICON = { [ME]: "🧑", Flair: "⭐", Claude: "🟠", Gemini: "🔵", Mistral: "🟣", "Modèle": "📊", "Marché": "💶" };
  const LAB = { H: "1", D: "N", A: "2" };
  const local = { get: () => store.get("mesPronos", {}), set: (v) => store.set("mesPronos", v) };
  let serverOk = null;
  const dLocal = { get: () => store.get("mesDefis", {}), set: (v) => store.set("mesDefis", v) };

  async function loadMine() {
    try {
      const r = await fetch("/api/pronos", { headers: { "x-flair-code": CFG.accessCodeHash || "" } });
      const j = await r.json();
      if (j.ok) { serverOk = true; const merged = { ...local.get(), ...j.pronos }; local.set(merged);
        const dm = { ...dLocal.get(), ...(j.defis || {}) }; dLocal.set(dm);
        for (const [id, d] of Object.entries(dm)) if (!(j.defis || {})[id]) saveDefi(d, true);
        // pronostics faits hors ligne : on les renvoie au serveur s'ils ne sont pas encore commencés
        for (const [id, p] of Object.entries(local.get())) if (!j.pronos[id] && new Date(p.date) > new Date()) save(Number(id), p.pick, p.score, p, true);
        return merged; }
    } catch { /* hors ligne */ }
    serverOk = false; return local.get();
  }
  async function save(id, pick, score, meta, silent) {
    const l = local.get(); l[id] = { ...(l[id] || {}), ...meta, pick, score: score || null, at: new Date().toISOString() }; local.set(l);
    try {
      const r = await fetch("/api/pronos", { method: "POST", headers: { "Content-Type": "application/json", "x-flair-code": CFG.accessCodeHash || "" }, body: JSON.stringify({ match_id: id, pick, score }) });
      const j = await r.json(); if (!j.ok) throw new Error(j.error); serverOk = true; if (!silent) F.toast("Pronostic enregistré et archivé");
    } catch (e) { serverOk = false; if (!silent) F.toast("Enregistré sur l'appareil (archive en ligne indisponible : " + e.message + ")"); }
  }

  async function saveDefi(d, silent, del) {
    const all = dLocal.get(); if (del) delete all[d.id]; else all[d.id] = d; dLocal.set(all);
    try { const r = await fetch("/api/pronos", { method: "POST", headers: { "Content-Type": "application/json", "x-flair-code": CFG.accessCodeHash || "" }, body: JSON.stringify({ type: "defi", defi: d, supprimer: !!del }) });
      const j = await r.json(); if (!j.ok) throw new Error(j.error); if (j.defi) { all[d.id] = j.defi; dLocal.set(all); } }
    catch (e) { if (!silent) F.toast("Défi gardé sur l'appareil (archive en ligne indisponible)"); }
  }

  /* ---------- Défis : Intuition contre IA ---------- */
  const RIVALS = [["Flair", "⭐", "Le cerveau statistique"], ["Claude", "🟠", "L'analyste froid"], ["Gemini", "🔵", "Le lecteur d'actu"], ["Mistral", "🟣", "Le Frenchie"], ["Toutes", "🤖", "Les 3 IA en équipe"]];
  const TAUNT = {
    Flair: ["J'ai 4 saisons de stats dans le moteur. Et toi ?", "Une probabilité n'est pas une promesse… mais presque.", "Mon Elo dit oui. Ton cœur dit quoi ?"],
    Claude: ["J'ai lu les compos, la météo et la forme. Bonne chance.", "Ton instinct contre mes 12 critères : j'ai hâte.", "Je reste prudent. Toi, tu fonces ?"],
    Gemini: ["J'ai lu toute la presse ce matin. Tu as lu quoi, toi ?", "Les journalistes sont de mon côté.", "J'ai vu passer une rumeur… je ne dis rien."],
    Mistral: ["Cocorico, je joue à domicile !", "Moi aussi j'ai du flair, pas seulement l'appli.", "Allez, on se fait un petit duel à la française."],
    Toutes: ["Trois IA contre un humain : ça te fait peur ?", "On a voté. Toi, tu es tout seul.", "L'union fait la force, l'intuition fait le reste."],
  };
  const tauntOf = (name, seed) => { const l = TAUNT[name] || TAUNT.Flair; return l[Math.abs(seed) % l.length]; };
  const rivalIcon = (n) => (RIVALS.find((r) => r[0] === n) || ["", "🤖"])[1];
  function rivalPick(r, name) {
    if (name === "Toutes") {
      const votes = ["Claude", "Gemini", "Mistral"].map((n) => r.pronos[n]?.pick).filter(Boolean);
      if (!votes.length) return r.pronos.Flair ? { pick: r.pronos.Flair.pick, remplace: true } : null;
      const c = {}; votes.forEach((v) => { c[v] = (c[v] || 0) + 1; });
      const best = Object.entries(c).sort((a, b) => b[1] - a[1] || (a[0] === r.pronos.Flair?.pick ? -1 : 1))[0][0];
      return { pick: best, votes: votes.length };
    }
    if (r.pronos[name]) return { pick: r.pronos[name].pick, p: r.pronos[name].p };
    return r.pronos.Flair ? { pick: r.pronos.Flair.pick, remplace: true } : null;
  }
  /** Score « provisoire » : résultat final, sinon score en direct. */
  function scoreNow(r) {
    if (r.fini && r.score) return { score: r.score, res: r.resultat, final: true };
    const L = window.FlairLive?.get(r.id);
    if (L && (L.state === "live" || L.state === "fini") && L.home != null) { const sc = `${L.home}-${L.away}`; return { score: sc, res: outcome(sc), final: L.state === "fini", live: L.state === "live", minute: L.elapsed }; }
    return null;
  }
  function defiScore(d, byId) {
    let me = 0, ai = 0, done = 0, live = 0, exact = 0;
    const lines = d.matchs.map((id) => {
      const r = byId.get(id); if (!r) return null;
      const sn = scoreNow(r), mine = r.pronos[ME], rv = rivalPick(r, d.adversaire);
      let pm = null, pa = null;
      if (sn) {
        if (sn.final) done++; else if (sn.live) live++;
        const mult = d.joker === id ? 2 : 1;
        pm = mine ? ((mine.pick === sn.res ? 3 : 0) + (mine.score && mine.score === sn.score ? 2 : 0)) * mult : 0;
        if (mine && mine.score && mine.score === sn.score && sn.final) exact++;
        pa = rv ? (rv.pick === sn.res ? 3 : 0) + ((d.adversaire === "Flair" || rv.remplace) && r.score_flair && r.score_flair === sn.score ? 2 : 0) : 0;
        me += pm; ai += pa;
      }
      return { r, sn, mine, rv, pm, pa };
    }).filter(Boolean);
    const fini = lines.length && done === lines.length;
    return { me, ai, lines, done, live, fini, exact, total: lines.length, verdict: !fini ? null : me > ai ? "gagné" : me < ai ? "perdu" : "nul" };
  }
  function record(defis, byId) {
    const rec = {}; let serie = 0, best = 0; const sorted = Object.values(defis).sort((a, b) => a.cree.localeCompare(b.cree));
    for (const d of sorted) { const s2 = defiScore(d, byId); if (!s2.verdict) continue;
      const x = (rec[d.adversaire] ||= { g: 0, n: 0, p: 0 }); x[s2.verdict === "gagné" ? "g" : s2.verdict === "nul" ? "n" : "p"]++;
      serie = s2.verdict === "gagné" ? serie + 1 : 0; best = Math.max(best, serie); }
    const tot = Object.values(rec).reduce((a, x) => ({ g: a.g + x.g, n: a.n + x.n, p: a.p + x.p }), { g: 0, n: 0, p: 0 });
    const badges = [];
    if (tot.g >= 1) badges.push(["🥇", "Première victoire contre une IA"]);
    if (tot.g >= 5) badges.push(["🤖💥", "Tueur d'IA : 5 défis gagnés"]);
    if (best >= 3) badges.push(["🔥", `Série de ${best} victoires`]);
    if (Object.values(defis).some((d) => defiScore(d, byId).exact)) badges.push(["🎯", "Devin : un score exact trouvé"]);
    if (rec.Toutes?.g) badges.push(["🦸", "Plus fort que les 3 IA réunies"]);
    return { rec, tot, serie, best, badges };
  }
  let builder = null;   // { format, step, ids:Set, adversaire }
  function defisHtml(rows, defis, byId) {
    const now = Date.now();
    const up = rows.filter((r) => !r.fini && new Date(r.date).getTime() > now && r.card && r.card.probs).sort((a, b) => a.date.localeCompare(b.date));
    const open = store.get("defiOpen", null);
    if (open && defis[open]) return defiPage(defis[open], byId);
    const rc = record(defis, byId);
    let html = `<div class="vsbanner"><span class="vs-me">🧠<b>Intuition</b><small>toi</small></span><span class="vs-x">VS</span><span class="vs-ai">🤖<b>IA</b><small>Flair, Claude, Gemini, Mistral</small></span></div>
      <div class="big3 rec"><div><span class="lab">Victoires</span><b class="pos">${rc.tot.g}</b></div><div><span class="lab">Nuls</span><b>${rc.tot.n}</b></div><div><span class="lab">Défaites</span><b class="neg">${rc.tot.p}</b></div></div>
      ${rc.badges.length ? `<div class="badges2">${rc.badges.map(([i, t]) => `<span class="bdg" title="${esc(t)}">${i} ${esc(t)}</span>`).join("")}</div>` : ""}`;
    // Constructeur de défi
    const b = builder;
    html += `<div class="card newdefi"><h2>⚔️ Lancer un défi</h2>
      <div class="fmt">${[["match", "⚽", "Un match"], ["journee", "📅", "Une journée"], ["jour", "🔥", "Tout un jour"], ["selection", "🎯", "Ma sélection"]].map(([k, i, l]) => `<button type="button" data-fmt="${k}" class="${b?.format === k ? "on" : ""}"><span>${i}</span>${l}</button>`).join("")}</div>`;
    if (b) {
      if (b.format === "match" || b.format === "selection") {
        html += `<p class="small muted">${b.format === "match" ? "Choisis le match." : "Coche de 2 à 10 matchs."}</p><div class="pickl">${up.slice(0, 60).map((r) => `<label class="pk"><input type="${b.format === "match" ? "radio" : "checkbox"}" name="pk" data-pk="${r.id}" ${b.ids.has(r.id) ? "checked" : ""}>
          <span><b>${esc(r.home)} - ${esc(r.away)}</b><br><span class="small muted">${esc(r.comp || "")} · ${F.fmtDate(r.date)}</span></span></label>`).join("") || '<p class="empty">Aucun match à venir.</p>'}</div>`;
      } else if (b.format === "journee") {
        const g = {}; up.forEach((r) => { const k = `${r.comp}|${F.dayKey(r.date)}`; (g[k] ||= []).push(r.id); });
        html += `<p class="small muted">Choisis une journée de championnat.</p><div class="pickl">${Object.entries(g).map(([k, ids]) => { const [c, dk] = k.split("|");
          return `<label class="pk"><input type="radio" name="pk" data-grp="${ids.join(",")}" data-nom="${esc(c)} · ${esc(F.dayLabel(dk))}" ${ids.every((i) => b.ids.has(i)) && b.ids.size === ids.length ? "checked" : ""}><span><b>${esc(c)}</b><br><span class="small muted">${esc(F.dayLabel(dk))} · ${ids.length} match(s)</span></span></label>`; }).join("")}</div>`;
      } else {
        const g = {}; up.forEach((r) => (g[F.dayKey(r.date)] ||= []).push(r.id));
        html += `<p class="small muted">Tous les matchs d'un jour, toutes compétitions.</p><div class="pickl">${Object.entries(g).map(([dk, ids]) => `<label class="pk"><input type="radio" name="pk" data-grp="${ids.slice(0, 40).join(",")}" data-nom="Tout ${esc(F.dayLabel(dk).toLowerCase())}" ${ids.slice(0, 40).every((i) => b.ids.has(i)) && b.ids.size === Math.min(40, ids.length) ? "checked" : ""}>
          <span><b>${esc(F.dayLabel(dk))}</b><br><span class="small muted">${ids.length} match(s)</span></span></label>`).join("")}</div>`;
      }
      html += `<h3>Ton adversaire</h3><div class="rivals">${RIVALS.map(([n, i, t]) => `<button type="button" data-riv="${n}" class="${b.adversaire === n ? "on" : ""}"><span class="ri">${i}</span><b>${n === "Toutes" ? "Les 3 IA" : n}</b><small>${t}</small></button>`).join("")}</div>
        ${b.adversaire ? `<p class="taunt">${rivalIcon(b.adversaire)} « ${esc(tauntOf(b.adversaire, b.ids.size))} »</p>` : ""}
        <button class="btn wide big" type="button" id="goDefi" ${b.ids.size && b.adversaire && (b.format !== "selection" || (b.ids.size >= 2 && b.ids.size <= 10)) ? "" : "disabled"}>⚔️ Lancer le défi (${b.ids.size} match${b.ids.size > 1 ? "s" : ""})</button>`;
    } else html += `<p class="small muted">Choisis un format : un seul match, une journée de championnat, tous les matchs d'un jour, ou ta propre sélection.</p>`;
    html += `</div>`;
    // Liste des défis
    const list = Object.values(defis).sort((a, b2) => b2.cree.localeCompare(a.cree));
    html += `<h2 class="gh">Mes défis</h2>${list.length ? list.map((d) => { const s2 = defiScore(d, byId);
      return `<button type="button" class="defic ${s2.verdict || (s2.live ? "live" : "")}" data-open="${esc(d.id)}"><span class="dc-l"><b>${esc(d.nom)}</b><span class="small muted">🧠 Toi vs ${rivalIcon(d.adversaire)} ${d.adversaire === "Toutes" ? "les 3 IA" : esc(d.adversaire)} · ${s2.total} match(s)</span></span>
        <span class="dc-s"><b>${s2.me} - ${s2.ai}</b><small>${s2.verdict ? (s2.verdict === "gagné" ? "🏆 Gagné" : s2.verdict === "perdu" ? "😤 Perdu" : "🤝 Nul") : s2.live ? "● en direct" : `${s2.done}/${s2.total} joués`}</small></span></button>`; }).join("") : '<p class="small muted">Aucun défi pour l\'instant. Lance le premier !</p>'}`;
    if (Object.keys(rc.rec).length) html += `<div class="card"><h2>Bilan par adversaire</h2>${Object.entries(rc.rec).map(([n, x]) => `<div class="tbar"><span>${rivalIcon(n)} ${n === "Toutes" ? "Les 3 IA" : esc(n)}</span><span class="tb"><i style="width:${Math.round(100 * x.g / Math.max(1, x.g + x.n + x.p))}%"></i></span><b>${x.g}-${x.n}-${x.p}</b></div>`).join("")}<p class="small muted">Victoires - nuls - défaites. Série en cours : ${rc.serie} · record : ${rc.best}.</p></div>`;
    return html;
  }
  function defiPage(d, byId) {
    const s2 = defiScore(d, byId);
    const opp = d.adversaire === "Toutes" ? "Les 3 IA" : d.adversaire;
    const lead = s2.me > s2.ai ? "Tu mènes !" : s2.me < s2.ai ? `${opp} mène…` : "Égalité parfaite";
    const banner = s2.verdict ? (s2.verdict === "gagné" ? `<div class="win">🏆 Victoire de l'intuition ! ${s2.me} - ${s2.ai}<div class="confetti">${"🎉✨⚽🏆🎊".repeat(4).split("").map((c, i) => `<i style="left:${(i * 37) % 100}%;animation-delay:${(i % 7) * 0.15}s">${c}</i>`).join("")}</div></div>`
      : s2.verdict === "perdu" ? `<div class="lose">🤖 ${esc(opp)} gagne ${s2.ai} - ${s2.me}. Revanche ?</div>` : `<div class="draw">🤝 Match nul ${s2.me} - ${s2.ai}</div>`) : "";
    return `<p><button class="btn ghost small" type="button" id="backDefis">← Mes défis</button></p>
      <div class="vsbanner big"><span class="vs-me">🧠<b>Toi</b><em>${s2.me}</em></span><span class="vs-x">VS<small>${s2.live ? "● direct" : s2.fini ? "terminé" : `${s2.done}/${s2.total}`}</small></span><span class="vs-ai">${rivalIcon(d.adversaire)}<b>${esc(opp)}</b><em>${s2.ai}</em></span></div>
      ${banner || `<p class="center lead2">${lead}</p>`}
      <p class="taunt">${rivalIcon(d.adversaire)} « ${esc(tauntOf(d.adversaire, s2.me - s2.ai + s2.done))} »</p>
      <h2 class="gh">${esc(d.nom)}</h2>
      ${s2.lines.map(({ r, sn, mine, rv, pm, pa }) => { const started = new Date(r.date).getTime() <= Date.now();
        return `<div class="duelm${d.joker === r.id ? " joker" : ""}"><div class="dm-h"><span class="small muted">${esc(r.comp || "")} · ${F.fmtDate(r.date)}</span>${sn ? `<b class="${sn.live ? "livec" : ""}">${sn.live ? "● " + (sn.minute ?? "") + "' " : ""}${esc(sn.score)}</b>` : `<button type="button" class="jk${d.joker === r.id ? " on" : ""}" data-joker="${r.id}" ${started ? "disabled" : ""} title="Joker : tes points comptent double">🃏 ${d.joker === r.id ? "Joker" : "×2"}</button>`}</div>
          <div class="dm-t1"><b>${esc(r.home)} - ${esc(r.away)}</b></div>
          ${!started ? `<div class="dm-p">${["H", "D", "A"].map((k) => `<button type="button" class="ob${mine?.pick === k ? " on" : ""}" data-dp="${r.id}|${k}"><small>${LAB[k]}</small>${k === "H" ? "Dom." : k === "D" ? "Nul" : "Ext."}</button>`).join("")}
            <input class="dm-s" type="text" inputmode="numeric" placeholder="score ?" maxlength="5" value="${esc(mine?.score || "")}" data-ds="${r.id}" aria-label="Score exact (bonus)"></div>` : ""}
          <div class="dm-ai"><span class="cpk${pm != null ? (pm > 0 ? " ok" : " ko") : ""}">🧠 ${mine ? LAB[mine.pick] + (mine.score ? ` <small>${esc(mine.score)}</small>` : "") : "—"}${pm != null ? ` <small>+${pm}</small>` : ""}</span>
            <span class="cpk${pa != null ? (pa > 0 ? " ok" : " ko") : ""}">${rivalIcon(d.adversaire)} ${mine || started ? (rv ? LAB[rv.pick] + (rv.remplace ? " <small>(Flair)</small>" : "") : "—") : "🤫 caché"}${pa != null ? ` <small>+${pa}</small>` : ""}</span></div></div>`; }).join("")}
      <p class="small muted">Barème : 3 points par bon résultat, +2 pour le score exact (toi, et Flair avec son score le plus probable), joker 🃏 = tes points ×2 sur un match. Le pronostic de l'IA se dévoile quand tu as fait le tien. Si une IA n'a pas encore donné son avis (elle joue la veille à 18 h), Flair joue à sa place.</p>
      <p class="center"><button class="btn ghost small" type="button" id="delDefi">Supprimer ce défi</button></p>`;
  }

  const outcome = (score) => { const [h, a] = String(score).split("-").map(Number); return h > a ? "H" : h === a ? "D" : "A"; };
  /** Tous les matchs connus (archive du robot + liste des matchs), avec le résultat et les pronostics de chacun. */
  function merge(conc, cards, mine) {
    const by = new Map();
    for (const r of conc?.matchs || []) by.set(r.id, { ...r, pronos: { ...r.pronos } });
    for (const c of cards) {
      const r = by.get(c.id) || { id: c.id, date: c.utc_date, comp: c.competition, comp_id: c.competition_id, home: c.home, away: c.away, pronos: {} };
      r.home_crest = c.home_crest; r.away_crest = c.away_crest; r.card = c;
      if (c.status === "terminé" && c.fthg != null) { r.fini = true; r.score = `${c.fthg}-${c.ftag}`; r.resultat = outcome(r.score); }
      if (!r.pronos.Flair && c.probs && c.status !== "terminé") { const k = Object.keys(c.probs).reduce((a, b) => (c.probs[a] > c.probs[b] ? a : b)); r.pronos.Flair = { pick: k, p: c.probs[k], probs: c.probs }; }
      if (!r.score_flair && c.likely_score) r.score_flair = c.likely_score;
      by.set(c.id, r);
    }
    for (const [id, p] of Object.entries(mine)) {
      const r = by.get(Number(id)) || { id: Number(id), date: p.date, comp: p.comp, home: (p.match || "").split(" - ")[0], away: (p.match || "").split(" - ")[1], pronos: {} };
      r.pronos[ME] = { pick: p.pick, score: p.score, at: p.at };
      by.set(Number(id), r);
    }
    return [...by.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }
  function points(r, name) {
    const pr = r.pronos[name]; if (!pr || !r.fini) return null;
    let pts = pr.pick === r.resultat ? 1 : 0;
    const sc = name === ME ? pr.score : name === "Flair" ? r.score_flair : null;
    if (sc && sc === r.score) pts += 2;
    return { ok: pr.pick === r.resultat, exact: !!(sc && sc === r.score), pts };
  }
  function table(rows, only) {
    const t = {};
    for (const r of rows) {
      if (!r.fini) continue;
      if (only && !r.pronos[ME]) continue;
      for (const name of Object.keys(r.pronos)) {
        const p = points(r, name); if (!p) continue;
        const x = (t[name] ||= { n: 0, ok: 0, exact: 0, pts: 0, serie: 0, best: 0 });
        x.n++; x.ok += p.ok; x.exact += p.exact; x.pts += p.pts;
      }
    }
    // séries de bons pronostics (du plus ancien au plus récent)
    for (const name of Object.keys(t)) {
      let cur = 0, best = 0;
      for (const r of [...rows].reverse()) { if (only && !r.pronos[ME]) continue; const p = points(r, name); if (!p) continue; cur = p.ok ? cur + 1 : 0; best = Math.max(best, cur); }
      t[name].serie = cur; t[name].best = best;
    }
    return Object.entries(t).sort((a, b) => b[1].pts - a[1].pts || b[1].ok / b[1].n - a[1].ok / a[1].n);
  }
  const pc = (a, b) => (b ? Math.round((100 * a) / b) + " %" : "—");
  function classementHtml(rows, only) {
    const t = table(rows, only);
    if (!t.length) return '<div class="empty">Pas encore de match terminé avec des pronostics.</div>';
    return `<div class="scroll"><table class="std lb2"><thead><tr><th>#</th><th class="tl">Concurrent</th><th>Pts</th><th>Justes</th><th>%</th><th>Score exact</th><th>Série</th></tr></thead><tbody>
      ${t.map(([n, x], i) => `<tr class="${n === ME ? "me" : ""}"><td class="rk">${i === 0 ? "🥇" : i === 1 ? "🥈" : i === 2 ? "🥉" : i + 1}</td><td class="tl"><b>${ICON[n] || "🤖"} ${esc(n)}</b></td>
        <td><b>${x.pts}</b></td><td>${x.ok}/${x.n}</td><td>${pc(x.ok, x.n)}</td><td>${x.exact}</td><td>${x.serie}${x.best > x.serie ? ` <span class="small muted">(max ${x.best})</span>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
  }
  function chip(r, name) {
    const pr = r.pronos[name]; if (!pr) return `<span class="cpk none">${ICON[name] || "🤖"} —</span>`;
    const p = points(r, name);
    return `<span class="cpk${p ? (p.ok ? " ok" : " ko") : ""}" title="${esc(name)}">${ICON[name] || "🤖"} ${LAB[pr.pick]}${pr.p ? ` <small>${Math.round(pr.p * 100)}%</small>` : ""}${name === ME && pr.score ? ` <small>${esc(pr.score)}</small>` : ""}${p && p.exact ? " 🎯" : ""}</span>`;
  }

  async function render() {
    const main = F.main;
    const [conc, data, mine] = await Promise.all([F.api("concurrence.json", { fresh: true }).catch(() => null), F.api("matches.json", { fresh: true }), loadMine()]);
    const rows = merge(conc, data.matches || [], mine);
    const now = Date.now();
    const seg = store.get("duelSeg", "defis");
    const byId = new Map(rows.map((r) => [r.id, r]));
    const defis = dLocal.get();
    const upcoming = rows.filter((r) => !r.fini && new Date(r.date).getTime() > now && r.card && r.card.probs).sort((a, b) => a.date.localeCompare(b.date));
    const done = rows.filter((r) => r.fini && Object.keys(r.pronos).length);
    const names = ORDER.filter((n) => rows.some((r) => r.pronos[n])).concat([...new Set(rows.flatMap((r) => Object.keys(r.pronos)))].filter((n) => !ORDER.includes(n)));
    const segs = [["defis", "⚔️ Défis"], ["prono", "✍️ Pronostiquer"], ["resultats", "📋 Résultats"], ["classement", "🏆 Classement"], ["archives", "🗄️ Archives"]];
    let body = "";
    if (seg === "defis") body = defisHtml(rows, defis, byId);
    else if (seg === "prono") {
      const reveal = store.get("duelReveal", false);
      const nMine = upcoming.filter((r) => r.pronos[ME]).length;
      body = `<p class="small muted">Fais ton pronostic <b>avant</b> de regarder celui des IA. Il est fermé au coup d'envoi, puis comparé à tous les autres. ${nMine}/${upcoming.length} match(s) pronostiqué(s).</p>
        <label class="check"><input type="checkbox" id="reveal" ${reveal ? "checked" : ""}> Montrer les pronostics des IA (après avoir fait le mien)</label>
        ${upcoming.length ? upcoming.map((r) => { const mineP = r.pronos[ME];
          return `<div class="duelm"><div class="dm-h"><span class="small muted">${esc(r.comp || "")} · ${F.fmtDate(r.date)}</span><a class="small" href="#/match/${r.id}">Fiche ›</a></div>
            <div class="dm-t"><span>${F.crest(r.home_crest)} ${esc(r.home)}</span><span>${F.crest(r.away_crest)} ${esc(r.away)}</span></div>
            <div class="dm-p">${["H", "D", "A"].map((k) => `<button type="button" class="ob${mineP?.pick === k ? " on" : ""}" data-dp="${r.id}|${k}" aria-pressed="${mineP?.pick === k}"><small>${LAB[k]}</small>${k === "H" ? "Dom." : k === "D" ? "Nul" : "Ext."}</button>`).join("")}
              <input class="dm-s" type="text" inputmode="numeric" placeholder="score ?" maxlength="5" value="${esc(mineP?.score || "")}" data-ds="${r.id}" aria-label="Score exact (bonus)"></div>
            ${reveal && mineP ? `<div class="dm-ai">${names.filter((n) => n !== ME).map((n) => chip(r, n)).join("")}${r.score_flair ? `<span class="cpk">⭐ score ${esc(r.score_flair)}</span>` : ""}</div>`
              : reveal ? '<p class="small muted">Fais ton pronostic pour voir celui des IA.</p>' : ""}</div>`; }).join("") : '<div class="empty">Aucun match à pronostiquer pour le moment.</div>'}
        <p class="small muted">Barème : 1 point pour le bon résultat (1/N/2), +2 points pour le score exact (bonus, facultatif). Les IA donnent leur avis la veille à 18 h puis après les compos : leur version notée est la dernière avant le coup d'envoi.</p>`;
    } else if (seg === "resultats") {
      body = done.length ? done.slice(0, 120).map((r) => `<div class="duelm done"><div class="dm-h"><span class="small muted">${esc(r.comp || "")} · ${F.fmtDate(r.date)}</span><b>${esc(r.score)}</b></div>
          <div class="dm-t1"><b>${esc(r.home)} - ${esc(r.away)}</b></div><div class="dm-ai">${names.map((n) => chip(r, n)).join("")}</div></div>`).join("")
        : '<div class="empty">Pas encore de match terminé.</div>';
    } else if (seg === "classement") {
      const only = store.get("duelOnly", true);
      body = `<div class="filters"><button class="chip" type="button" data-only="1" aria-pressed="${only}">Sur mes matchs (comparaison juste)</button><button class="chip" type="button" data-only="0" aria-pressed="${!only}">Tous les matchs</button></div>
        ${classementHtml(rows, only)}
        <p class="small muted">« Sur mes matchs » : seuls les matchs que tu as pronostiqués comptent, pour tout le monde. Score exact : seuls toi et Flair (score le plus probable) en donnez un.</p>`;
    } else {
      const months = [...new Set(done.map((r) => String(r.date).slice(0, 7)))];
      const comps = [...new Set(done.map((r) => r.comp))];
      const stat = (filter) => { const rs = done.filter(filter); return names.map((n) => { const ps = rs.map((r) => points(r, n)).filter(Boolean); const ok = ps.filter((p) => p.ok).length;
        return `<td>${ps.length ? `${pc(ok, ps.length)}<br><small class="muted">${ok}/${ps.length}</small>` : "—"}</td>`; }).join(""); };
      body = `<div class="card"><h2>Par mois</h2><div class="scroll"><table class="std"><thead><tr><th class="tl">Mois</th>${names.map((n) => `<th>${ICON[n] || "🤖"}<br><small>${esc(n)}</small></th>`).join("")}</tr></thead><tbody>
          ${months.map((mo) => `<tr><td class="tl">${new Date(mo + "-15").toLocaleDateString("fr-FR", { month: "long", year: "numeric" })}</td>${stat((r) => String(r.date).startsWith(mo))}</tr>`).join("") || `<tr><td colspan="${names.length + 1}">—</td></tr>`}</tbody></table></div></div>
        <div class="card"><h2>Par compétition</h2><div class="scroll"><table class="std"><thead><tr><th class="tl">Compétition</th>${names.map((n) => `<th>${ICON[n] || "🤖"}</th>`).join("")}</tr></thead><tbody>
          ${comps.map((c) => `<tr><td class="tl">${esc(c)}</td>${stat((r) => r.comp === c)}</tr>`).join("") || `<tr><td colspan="${names.length + 1}">—</td></tr>`}</tbody></table></div></div>
        <div class="card"><h2>Archive complète</h2><p class="small">${rows.filter((r) => Object.keys(r.pronos).length).length} matchs archivés, ${Object.keys(mine).length} pronostic(s) à toi. Les pronostics des IA viennent des versions figées (jamais modifiées) ; les tiens sont gardés en ligne ${serverOk ? "✅" : "⚠️ (pour l'instant seulement sur cet appareil)"}.</p>
          <button class="btn ghost" type="button" id="csv">⬇️ Télécharger toute l'archive (tableur CSV)</button></div>`;
    }
    main.innerHTML = `${F.jeuTabs ? F.jeuTabs("duel") : ""}<div class="seg" role="tablist">${segs.map(([k, l]) => `<button role="tab" type="button" data-dseg="${k}" aria-selected="${k === seg}" class="${k === seg ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="duelhead"><span>${seg === "defis" ? "⚔️ IA contre Intuition" : "🏆 Concurrence IA"}</span><span class="small">${serverOk ? "🟢 archive en ligne" : "🟠 archive sur l'appareil"}</span></div>${body}`;
    main.querySelectorAll("[data-dseg]").forEach((b) => b.addEventListener("click", () => { store.set("duelSeg", b.dataset.dseg); render(); }));
    main.querySelectorAll("[data-only]").forEach((b) => b.addEventListener("click", () => { store.set("duelOnly", b.dataset.only === "1"); render(); }));
    main.querySelectorAll("[data-fmt]").forEach((b) => b.addEventListener("click", () => { builder = { format: b.dataset.fmt, ids: new Set(), adversaire: builder?.adversaire || null, nom: "" }; render(); }));
    main.querySelectorAll("[data-pk]").forEach((c) => c.addEventListener("change", () => { const id = Number(c.dataset.pk);
      if (builder.format === "match") builder.ids = new Set([id]); else if (c.checked) builder.ids.add(id); else builder.ids.delete(id); render(); }));
    main.querySelectorAll("[data-grp]").forEach((c) => c.addEventListener("change", () => { builder.ids = new Set(c.dataset.grp.split(",").map(Number)); builder.nom = c.dataset.nom; render(); }));
    main.querySelectorAll("[data-riv]").forEach((b) => b.addEventListener("click", () => { builder.adversaire = b.dataset.riv; render(); }));
    $("#goDefi")?.addEventListener("click", async () => {
      const ids = [...builder.ids]; const first = rows.find((r) => r.id === ids[0]);
      const nom = builder.nom || (builder.format === "match" && first ? `${first.home} - ${first.away}` : `Ma sélection (${ids.length} matchs)`);
      const d = { id: "d" + Date.now(), nom, format: builder.format, adversaire: builder.adversaire, matchs: ids, joker: null, cree: new Date().toISOString() };
      builder = null; await saveDefi(d); store.set("defiOpen", d.id); F.toast("Défi lancé ! Fais tes pronostics"); render();
    });
    main.querySelectorAll("[data-open]").forEach((b) => b.addEventListener("click", () => { store.set("defiOpen", b.dataset.open); render(); }));
    $("#backDefis")?.addEventListener("click", () => { store.set("defiOpen", null); render(); });
    $("#delDefi")?.addEventListener("click", async () => { const d = defis[store.get("defiOpen")]; if (d && confirm(`Supprimer le défi « ${d.nom} » ?`)) { await saveDefi(d, false, true); store.set("defiOpen", null); render(); } });
    main.querySelectorAll("[data-joker]").forEach((b) => b.addEventListener("click", async () => { const d = defis[store.get("defiOpen")]; if (!d) return;
      const id = Number(b.dataset.joker); const r = rows.find((x) => x.id === id);
      await saveDefi({ ...d, joker: d.joker === id ? null : id, jokerKo: r?.date || null }); F.toast(d.joker === id ? "Joker retiré" : "🃏 Joker posé : tes points comptent double"); render(); }));
    $("#reveal")?.addEventListener("change", (e) => { store.set("duelReveal", e.target.checked); render(); });
    main.querySelectorAll("[data-dp]").forEach((b) => b.addEventListener("click", async () => {
      const [id, k] = b.dataset.dp.split("|"); const r = rows.find((x) => x.id === Number(id));
      const sc = main.querySelector(`[data-ds="${id}"]`)?.value.trim();
      await save(Number(id), k, /^\d{1,2}-\d{1,2}$/.test(sc || "") ? sc : null, { match: `${r.home} - ${r.away}`, date: r.date, comp: r.comp }); render();
    }));
    main.querySelectorAll("[data-ds]").forEach((inp) => inp.addEventListener("change", async () => {
      const id = Number(inp.dataset.ds), cur = local.get()[id], v = inp.value.trim();
      if (!cur) { F.toast("Choisis d'abord 1, N ou 2"); return; }
      if (v && !/^\d{1,2}-\d{1,2}$/.test(v)) { F.toast("Score au format 2-1"); return; }
      if (v && outcome(v) !== cur.pick) { F.toast("Le score ne correspond pas à ton 1/N/2"); return; }
      await save(id, cur.pick, v || null, cur);
    }));
    $("#csv")?.addEventListener("click", () => {
      const head = ["date", "competition", "match", "score", "resultat", ...names.flatMap((n) => [`${n}_prono`, `${n}_juste`]), "mon_score", "score_flair"];
      const lines = rows.filter((r) => Object.keys(r.pronos).length).map((r) => [r.date, r.comp, `${r.home} - ${r.away}`, r.score || "", r.resultat ? LAB[r.resultat] : "",
        ...names.flatMap((n) => { const p = r.pronos[n]; const q = points(r, n); return [p ? LAB[p.pick] : "", q ? (q.ok ? 1 : 0) : ""]; }), r.pronos[ME]?.score || "", r.score_flair || ""]);
      const csv = [head, ...lines].map((l) => l.map((x) => `"${String(x ?? "").replace(/"/g, '""')}"`).join(";")).join("\n");
      const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
      a.download = `flair-concurrence-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    });
  }
  window.FlairDuel = { render };
})();
